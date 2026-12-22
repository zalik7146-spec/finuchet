import { useId, useState, type ReactNode } from 'react';
import { BASE_UNITS, type BaseUnit, type DraftLine, type PriceTerms, type Product } from '../types';
import { emptyLine } from '../lib/extract';
import { lineUnitPrice, parseFactor, parseQuantity, parseVatRate, quantityToInput } from '../lib/draftLines';
import { assignDraftProduct, draftIssue, editMainQuantity, fillMissingVat, includedAfterReading, inclusiveVatDraft, needsRate, needsVat, quantityPatch, sameQuantity, vatAdjustment } from '../lib/draftEditing';
import { documentReconciliation } from '../lib/reconciliation';
import { DocumentReconciliation } from './DocumentReconciliation';
import { formatRub, parseAmount, unitPriceText } from '../lib/format';
import { unitName, variableWeight, weightSignature } from '../lib/packaging';
import { quantitySignature } from '../lib/unitCodes';
import { VAT_LABEL, vatLabel } from '../lib/priceTerms';
import { categoryByName, categoryOptions } from '../lib/itemCategories';

const key = (s: string) => s.trim().toLowerCase();
const field = 'field';
const numberField = 'field num text-right';

function visitField(id: string) {
  const element = document.getElementById(id);
  const details = element?.closest('details');
  if (details) details.open = true;
  element?.focus({preventScroll:true});
  element?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

export function LinesEditor({
  lines, focusLineId, focusVat, products, amount, suggest, showErrors, onChange, renderHint, countPriceRises, caution, refresh,
}: {
  lines: DraftLine[];
  focusLineId?: string;
  focusVat?: boolean;
  products: Product[];
  amount: number;
  suggest: (line: DraftLine) => string | undefined;
  showErrors: boolean;
  onChange: (lines: DraftLine[]) => void;
  renderHint?: (line: DraftLine, product: Product | null) => ReactNode;
  countPriceRises?: (lines: DraftLine[]) => number;
  caution: (line: DraftLine) => string | undefined;
  refresh: () => void;
}) {
  const listId = useId();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkVat, setBulkVat] = useState<PriceTerms['vat'] | ''>('');
  const [bulkRate, setBulkRate] = useState('');
  const [vatUndo,setVatUndo] = useState<{before:DraftLine[];after:DraftLine[];tax:number}>();
  // Keep the current row mounted while the user is still typing the second digit of a tax rate.
  const [reviewKeys, setReviewKeys] = useState<Set<string>>();
  const [editingRate, setEditingRate] = useState<{key:string; inline:boolean}>();
  const byId = new Map(products.map(p => [p.id, p]));
  const byName = new Map(products.map(p => [key(p.name), p]));
  const patch = (k: string, data: Partial<DraftLine>) => onChange(lines.map(l => {
    if (l.key !== k) return l;
    const updated = {...l, ...data};
    if (updated.rawName !== l.rawName) {
      // Не оставляем за новым текстом автоматически выбранную старую позицию.
      if (l.productId) {
        updated.candidate = byId.get(l.productId)?.name;
        updated.productId = null;
        updated.catalogIssue = 'Изменено название. Сверьте товар';
        updated.baseQuantity = '';
        updated.factorInput = undefined;
      }
      if (updated.newProduct?.name === l.rawName.trim()) updated.newProduct = {...updated.newProduct, name:updated.rawName.trim()};
      updated.meta = {...updated.meta, confirmed:false, priceName:undefined, factor:undefined};
      if (updated.meta.categorySource !== 'manual') {
        updated.meta.category = categoryByName(updated);
        updated.meta.categorySource = updated.meta.category ? 'rule' : undefined;
      }
    }
    return updated;
  }));
  const amounts = lines.map(l => parseAmount(l.lineTotal));
  const reconciliation = amounts.every(Number.isFinite) ? documentReconciliation(amount, amounts, lines) : null;
  const canCompare = amount > 0 && reconciliation?.status === 'exact';
  const adjustment = reconciliation?.status==='short' ? vatAdjustment(lines,amount) : undefined;
  const inclusive = canCompare ? inclusiveVatDraft(lines) : undefined;
  const undo = vatUndo?.after===lines ? vatUndo : undefined;
  const added = canCompare ? undo?.tax ?? includedAfterReading(lines) : 0;
  const prepared = lines.map((l,i) => {
    const product = byId.get(l.productId ?? '');
    const problem = draftIssue(l, product);
    const warning = !problem && caution(l);
    const issue = problem ?? (warning ? {field:'docQuantity',text:warning,invalid:false} : undefined);
    return { l, i, product, issue, attention: !!issue || (!reconciliation?.settlement && needsVat(l)) };
  });
  const rises = canCompare ? (countPriceRises?.(prepared.filter(r => !r.issue).map(r => r.l)) ?? 0) : 0;
  const pending = prepared.filter(r => r.attention);
  const missingVat = reconciliation?.settlement ? 0 : lines.filter(needsVat).length;
  const newCount = lines.filter(l => !l.notGoods && l.newProduct?.name.trim()).length;
  const bulkValid = (!!bulkVat || !!bulkRate.trim()) && (!bulkRate.trim() || parseVatRate(bulkRate) !== null);
  const bulkChanges = lines.map(l => fillMissingVat(l, bulkVat, bulkRate));
  const changedCount = bulkChanges.filter((l, i) => lines[i].meta?.vat !== l.meta?.vat || lines[i].meta?.vatRate !== l.meta?.vatRate).length;
  const onlyIssues = !showErrors && !!reviewKeys && prepared.some(r => reviewKeys.has(r.l.key));

  return (
    <div className="invoice-lines mt-5">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <h3 className="font-bold text-base">Позиции · {lines.length}</h3>
        {newCount > 0 && <span className="text-accent">Новых товаров · {newCount}</span>}
        {rises > 0 && <span className="font-semibold text-warn">Подорожали · {rises}</span>}
        {(onlyIssues || pending.length > 0) && !showErrors && <button type="button" className="btn price-filter" aria-pressed={onlyIssues}
          onClick={() => setReviewKeys(onlyIssues ? undefined : new Set(pending.map(r => r.l.key)))}>{onlyIssues ? 'Показать все' : 'Проверить · ' + pending.length}</button>}
        {missingVat > 1 && <button type="button" className="link ml-auto" aria-expanded={bulkOpen}
          onClick={() => setBulkOpen(!bulkOpen)}>{bulkOpen ? 'Свернуть' : 'Заполнить пропуски НДС'}</button>}
      </div>
      {bulkOpen && missingVat > 1 && <div className="mb-3 rounded-lg border border-line bg-slate-50 p-3 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <label>НДС в сумме строки
            <select className={field} value={bulkVat} onChange={e => {
              const vat = e.target.value as PriceTerms['vat'] | '';
              setBulkVat(vat);
              if (vat === 'none') setBulkRate('');
            }}>
              <option value="">Не менять</option>
              {Object.entries(VAT_LABEL).map(([v,n]) => <option key={v} value={v}>{n}</option>)}
            </select>
          </label>
          {bulkVat !== 'none' && <label>Ставка НДС, %
            <input className="field num max-w-36" value={bulkRate} inputMode="decimal" onChange={e => setBulkRate(e.target.value)} />
          </label>}
          <button type="button" className="btn" disabled={!bulkValid || !changedCount}
            onClick={() => { onChange(bulkChanges); setBulkOpen(false); setBulkRate(''); setBulkVat(''); }}>Заполнить · {changedCount}</button>
        </div>
        <p className="mt-1 text-slate-600">Указанные ставки сохранятся.</p>
      </div>}
      {amount > 0 && reconciliation && <DocumentReconciliation result={reconciliation} />}
      {adjustment && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm">
        <span>Разница равна НДС {adjustment.rate.toLocaleString('ru-RU')}%. Сверьте, начислен ли он сверху.</span>
        <button type="button" className="btn" onClick={()=>{
          setVatUndo({before:lines,after:adjustment.updated,tax:adjustment.tax});
          onChange(adjustment.updated);
        }}>Учесть НДС в строках · {formatRub(adjustment.tax)}</button>
      </div>}
      {inclusive && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm">
        <span>Строки уже сходятся с итогом. В счёте написано «В том числе НДС {inclusive.rate.toLocaleString('ru-RU')}%»?</span>
        <button type="button" className="btn" onClick={()=>{
          setVatUndo({before:lines,after:inclusive.updated,tax:0});
          onChange(inclusive.updated);
        }}>НДС уже включён</button>
      </div>}
      {(added>0 || undo) && <p className="mb-2 flex flex-wrap items-center gap-x-3 rounded-md bg-blue-50 px-3 py-2 text-sm">
        <span>{added>0 ? 'К строкам добавлен НДС · '+formatRub(added) : 'НДС отмечен как включённый. Суммы не менялись.'}</span>
        {undo && <button type="button" className="link" onClick={()=>{onChange(undo.before);setVatUndo(undefined);}}>
          {undo.tax ? 'Вернуть исходные суммы' : 'Отменить отметку'}
        </button>}
      </p>}
      {lines.length > 0 && <>
        <div className="invoice-columns invoice-head" aria-hidden="true">
          <span>В документе</span><span>Товар в справочнике</span><span>Количество</span><span>Сумма, ₽</span><span>Цена за ед.</span><span />
        </div>
        {prepared.filter(r => !onlyIssues || r.attention || reviewKeys?.has(r.l.key)).map(({l, i, product, issue, attention}) => {
          const unit = product?.unit || l.newProduct?.unit || '';
          const candidate = !product && !l.notGoods && !l.newProduct ? suggest(l) : undefined;
          const price = !l.notGoods && unit && !issue ? lineUnitPrice(l) : null;
          const hint = canCompare && !issue ? renderHint?.(l, product ?? null) : null;
          const focus = !!focusLineId && l.savedId === focusLineId;
          const vat = l.meta?.vat;
          const byWeight = variableWeight(l.rawName,l.docUnit,unit);
          const rate = l.vatRateInput ?? quantityToInput(l.meta?.vatRate ?? null);
          const factor = l.factorInput ?? quantityToInput(l.meta?.factor ?? null);
          const category = l.meta?.category ?? categoryByName(l);
          const recognized = l.meta?.recognized;
          const state = (name:string) => issue?.field === name ? issue.invalid && showErrors ? 'bad' : 'warn' : undefined;
          const updateRate = (v:string) => patch(l.key,{vatRateInput:v,meta:{...l.meta,vatRate:parseVatRate(v) ?? undefined}});
          const inlineRate = !reconciliation?.settlement && vat !== 'none' && (editingRate?.key === l.key ? editingRate.inline :
            needsRate(l) || (l.vatRateInput !== undefined && recognized?.priceTerms?.vatRate === undefined));
          const rateControl = <label className="vat-field">Ставка НДС, %
            <input className={numberField} inputMode="decimal" id={l.key+'-vatRate'} value={rate}
              data-dialog-initial-focus={focus && focusVat && needsRate(l) ? '' : undefined}
              onFocus={() => setEditingRate({key:l.key,inline:inlineRate})} onBlur={() => setEditingRate(undefined)}
              data-state={state('vatRate') ?? (!reconciliation?.settlement && needsRate(l) ? 'warn' : undefined)} placeholder="Введите %" onChange={e => updateRate(e.target.value)} />
          </label>;
          return (
            <section key={l.key} className="invoice-entry" aria-label={'Позиция ' + (i+1)} data-attention={attention || undefined}>
              <div className="invoice-columns">
                <label><span>В документе</span>
                  <input className={field} value={l.rawName} maxLength={300} title={l.rawName} id={l.key+'-rawName'} aria-label="Позиция в документе"
                    data-state={state('rawName')} onBlur={refresh} onChange={e => patch(l.key, {rawName:e.target.value})} />
                </label>
                {l.notGoods ? <div className="text-sm text-slate-600">Услуга или платёж</div> :
                  <label><span>Товар в справочнике</span>
                    <input className={field} list={listId} placeholder="Найти или ввести новый" id={l.key+'-product'} maxLength={120}
                      aria-label="Товар из справочника" data-state={state('product')} value={product?.name ?? l.newProduct?.name ?? ''}
                      title={product?.name ?? l.newProduct?.name}
                      onChange={e => patch(l.key, assignDraftProduct(l,e.target.value,byName.get(key(e.target.value))))} />
                  </label>}
                {l.notGoods ? <div className="invoice-skip" /> :
                  <label><span>{byWeight ? 'Вес партии, кг' : sameQuantity(l,unit) ? 'Кол-во по документу' : 'Количество'}</span>
                    <div className="flex items-center gap-1">
                      <input className={numberField} inputMode="decimal" id={l.key+'-baseQuantity'} aria-label="Количество в единицах товара"
                        data-state={state('baseQuantity')} value={l.baseQuantity}
                        onChange={e => patch(l.key, editMainQuantity(l,unit,e.target.value))} />
                      <span className="shrink-0 text-sm">{unit}</span>
                    </div>
                  </label>}
                <label><span>Сумма, ₽</span>
                  <input className={numberField} inputMode="decimal" id={l.key+'-lineTotal'} aria-label="Сумма позиции по документу" value={l.lineTotal}
                    data-state={state('lineTotal')} onChange={e => patch(l.key, {lineTotal:e.target.value})} />
                </label>
                <div className="invoice-unit-price num font-semibold">
                  {price !== null && unit ? unitPriceText(price) + ' ₽/' + unit : '—'}
                </div>
                <button type="button" className="invoice-delete" aria-label="Удалить позицию" title="Удалить позицию"
                  onClick={() => onChange(lines.filter(row => row.key !== l.key))}>×</button>
              </div>
              <div className="invoice-facts">
                <span>№ {i+1}</span>
                {l.docQuantity && (!sameQuantity(l,unit) || parseQuantity(l.baseQuantity) !== parseQuantity(l.docQuantity)) &&
                  <button type="button" onClick={() => visitField(l.key+'-docQuantity')}>В документе {l.docQuantity} {l.docUnit}</button>}
                {recognized && recognized.docQuantity !== null && recognized.docQuantity !== parseQuantity(l.docQuantity) &&
                  <span>Распознано {quantityToInput(recognized.docQuantity)} {recognized.docUnit}</span>}
                <button type="button" title="Изменить категорию" onClick={() => visitField(l.key+'-category')}>{category || 'Выбрать категорию'}</button>
                {product && <span className="text-ok">Из справочника</span>}
                {!!l.newProduct?.name.trim() && !l.notGoods && <label className="inline-flex items-center gap-2 font-semibold text-accent">Новый товар
                  <select className="rounded border border-line bg-white px-1" value={unit} id={l.key+'-newUnit'} aria-label="Единица нового товара"
                    onChange={e => {
                      const next = e.target.value as BaseUnit | '';
                      patch(l.key, {...quantityPatch(l,next,l.docUnit,l.docQuantity,true), newProduct:{name:l.newProduct!.name,unit:next}});
                    }}>
                    <option value="">Единица</option>{BASE_UNITS.map(u => <option key={u}>{u}</option>)}
                  </select>
                </label>}
                {candidate && byName.has(key(candidate)) &&
                  <button type="button" className="link text-left" onClick={() => patch(l.key,assignDraftProduct(l,candidate,byName.get(key(candidate))))}>Выбрать «{candidate}»</button>}
                {reconciliation?.settlement && needsRate(l) &&
                  <button type="button" className="link" onClick={() => visitField(l.key+'-vatRate')}>Указать ставку НДС</button>}
                {!needsVat(l) && <button type="button" className={adjustment ? 'text-warn' : undefined} onClick={() => visitField(l.key+'-vat')}>
                  {adjustment ? `Сверить НДС ${rate}%` : vatLabel(l.meta)}
                </button>}
              </div>
              {issue && <div className="invoice-issue">
                <button type="button" className={issue.invalid && showErrors ? 'text-bad' : 'text-warn'} onClick={() => visitField(l.key+'-'+issue.field)}>{issue.text}</button>
                {byWeight && issue.field === 'baseQuantity' && !issue.invalid && parseQuantity(l.docQuantity) && parseQuantity(l.baseQuantity) &&
                  <button type="button" className="link" onClick={()=>patch(l.key,{factorInput:undefined,meta:{...l.meta,factor:undefined,
                    weightCheck:weightSignature(l.rawName,l.docUnit,parseQuantity(l.docQuantity),parseQuantity(l.baseQuantity)),
                  }})}>Вес партии сверен</button>}
                {l.meta?.reviewPrice && !issue.invalid && <button type="button" className="link" onClick={() => patch(l.key,{meta:{
                  ...l.meta,reviewPrice:undefined,
                  quantityCheck:quantitySignature({docUnit:l.docUnit,docQuantity:parseQuantity(l.docQuantity),lineTotal:parseAmount(l.lineTotal)}),
                }})}>Цена и количество сверены</button>}
              </div>}
              {(inlineRate || !vat) && <div className="invoice-tax">
                {inlineRate && rateControl}
                {!vat && !inlineRate && <span className="text-warn">НДС {rate}% · уточните, включён ли в сумму</span>}
                {inlineRate && !vat && <button type="button" className="btn" onClick={() => patch(l.key,{vatRateInput:'',meta:{...l.meta,vat:'none',vatRate:undefined}})}>Без НДС</button>}
                {!vat && <button type="button" className="link" onClick={() => visitField(l.key+'-vat')}>Уточнить НДС</button>}
              </div>}
              {hint && <div className="mb-1 text-sm">{hint}</div>}
              <details className="invoice-settings" open={focus || undefined}>
                <summary data-dialog-initial-focus={focus && !focusVat ? '' : undefined}>Параметры позиции</summary>
                {recognized && <p className="mt-1 mb-2 text-sm text-slate-600 wrap-anywhere">
                  В исходной строке {recognized.rawName} · {recognized.docQuantity ?? '—'} {recognized.docUnit}
                  {recognized.unitPrice !== undefined && <> × {unitPriceText(recognized.unitPrice)} ₽</>} · {formatRub(recognized.lineTotal)}
                  {recognized.priceTerms && <> · {vatLabel(recognized.priceTerms)}</>}
                </p>}
                <div className="invoice-params">
                  <label>НДС в сумме строки
                    <select className={field} id={l.key+'-vat'} value={vat ?? ''} data-state={!vat ? 'warn' : undefined}
                      data-dialog-initial-focus={focus && focusVat && !needsRate(l) ? '' : undefined}
                      onChange={e => {
                        const next = e.target.value as PriceTerms['vat'] | '';
                        patch(l.key, {...(next === 'none' ? {vatRateInput:''} : {}), meta:{...l.meta,vat:next || undefined,vatRate:next === 'none' ? undefined : l.meta?.vatRate}});
                      }}>
                      <option value="">Не указано</option>
                      {Object.entries(VAT_LABEL).map(([v,n]) => <option key={v} value={v}>{n}</option>)}
                    </select>
                  </label>
                  {vat !== 'none' && !inlineRate && rateControl}
                  <label>Товарная категория
                    <input className={field} id={l.key+'-category'} list={listId+'-categories'} maxLength={80}
                      value={l.meta?.category ?? category ?? ''} placeholder="Выберите или впишите"
                      onChange={e => patch(l.key,{meta:{...l.meta,category:e.target.value,categorySource:'manual'}})} />
                  </label>
                  {!l.notGoods && <>
                    <label>Количество в накладной
                      <input className={field} id={l.key+'-docQuantity'} data-state={state('docQuantity')} inputMode="decimal" value={l.docQuantity}
                        onChange={e => patch(l.key, quantityPatch(l, unit, l.docUnit, e.target.value))} />
                    </label>
                    <label>Единица в накладной
                      <input className={field} id={l.key+'-docUnit'} data-state={state('docUnit')} value={l.docUnit} maxLength={20}
                        onChange={e => patch(l.key,quantityPatch(l,unit,e.target.value,l.docQuantity))} />
                    </label>
                    {!byWeight && <label>Коэффициент {unit && l.docUnit && '(' + unit + '/' + l.docUnit + ')'}
                      <input className={field} id={l.key+'-factor'} data-state={state('factor')} inputMode="decimal" placeholder="Например, 50" value={factor}
                        onChange={e => {
                          const raw = e.target.value;
                          const value = parseFactor(raw) ?? undefined;
                          const qty = parseQuantity(l.docQuantity);
                          const baseQuantity = value && qty ? quantityToInput(Math.round(qty * value * 1000) / 1000) : unitName(l.docUnit) === unit ? l.docQuantity : '';
                          patch(l.key,{factorInput:raw,baseQuantity,meta:{...l.meta,factor:value}});
                        }} />
                    </label>}
                    <label>Артикул поставщика
                        <input className={field} value={l.meta?.sku ?? ''} maxLength={80} onBlur={refresh} onChange={e => patch(l.key,{meta:{...l.meta,sku:e.target.value}})} />
                    </label>
                    {product && l.meta?.confirmed && <label>Название для истории цен
                      <input className={field} placeholder="Из проверенного оригинала" maxLength={300} value={l.meta.priceName ?? ''}
                        onChange={e => patch(l.key,{meta:{...l.meta,priceName:e.target.value || undefined}})} />
                    </label>}
                    {product && <label className="flex items-center gap-2">
                      <input type="checkbox" className="accent-accent size-4" checked={!!l.meta?.confirmed}
                        onChange={e => patch(l.key,{catalogContext:undefined,meta:{...l.meta,confirmed:e.target.checked}})} />
                      Товар проверен
                    </label>}
                  </>}
                  <button type="button" className="link justify-self-start" onClick={() => patch(l.key,{
                    notGoods:!l.notGoods, productId:null, newProduct:undefined, catalogIssue:undefined, candidate:undefined, catalogContext:undefined,
                    factorInput:undefined, baseQuantity:'', meta:{...l.meta,service:!l.notGoods,confirmed:false,factor:undefined,priceName:undefined},
                  })}>{l.notGoods ? 'Привязать к товару' : 'Это услуга или платёж'}</button>
                </div>
              </details>
            </section>
          );
        })}
        <datalist id={listId}>
          {products.map(p => <option key={p.id} value={p.name}>{p.aliases.slice(0,3).join(' · ')}</option>)}
        </datalist>
        <datalist id={listId+'-categories'}>{categoryOptions.map(c => <option key={c} value={c} />)}</datalist>
      </>}
      <button type="button" className="link mt-2 min-h-10" onClick={() => {setReviewKeys(undefined);onChange([...lines,emptyLine()]);}}>+ Добавить позицию</button>
    </div>
  );
}
