import { Fragment, useId, useState, type ReactNode } from 'react';
import { BASE_UNITS, type BaseUnit, type DraftLine, type PriceTerms, type Product } from '../types';
import { emptyLine } from '../lib/extract';
import { lineUnitPrice, lineWarning, packingWarning, parseFactor, parseQuantity, parseVatRate, quantityToInput, validateLine } from '../lib/draftLines';
import { documentReconciliation } from '../lib/reconciliation';
import { DocumentReconciliation } from './DocumentReconciliation';
import { formatRub, parseAmount } from '../lib/format';
import { FREIGHT_LABEL, freightLabel, priceTermsIssues, VAT_LABEL, validVatRate, vatLabel } from '../lib/priceTerms';

const key = (s: string) => s.trim().toLowerCase();

const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

/** Таблица позиций документа на экране проверки: привязка к справочнику, количество, сумма, цена за единицу. */
export function LinesEditor({
  lines,
  focusLineId,
  products,
  amount,
  suggest,
  showErrors,
  onChange,
  renderHint,
  countPriceRises,
}: {
  lines: DraftLine[];
  focusLineId?: string;
  products: Product[];
  /** Итог документа — для проверки, что позиции сходятся. */
  amount: number;
  suggest: (line: DraftLine) => string | undefined;
  showErrors: boolean;
  onChange: (lines: DraftLine[]) => void;
  /** Подсказка под строкой (сравнение цен). */
  renderHint?: (line: DraftLine, product: Product | null) => ReactNode;
  /** Сколько позиций дороже прошлой закупки. */
  countPriceRises?: (lines: DraftLine[]) => number;
}) {
  const listId = useId();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkVat, setBulkVat] = useState<PriceTerms['vat'] | ''>('');
  const [bulkVatRate, setBulkVatRate] = useState('');
  const [bulkFreight, setBulkFreight] = useState<PriceTerms['freight'] | ''>('');
  const [bulkFinalTotal, setBulkFinalTotal] = useState(false);
  const byId = new Map(products.map((p) => [p.id, p]));
  const byName = new Map(products.map((p) => [key(p.name), p]));

  const patch = (k: string, p: Partial<DraftLine>) => onChange(lines.map((l) => {
    if (l.key !== k) return l;
    const updated = { ...l, ...p };
    if (updated.productId !== l.productId || updated.rawName !== l.rawName) {
      updated.meta = { ...updated.meta, priceName: undefined };
    }
    return updated;
  }));
  const remove = (k: string) => onChange(lines.filter((l) => l.key !== k));

  const applyBulkTerms = () => {
    const parsedRate = bulkVat === 'none' ? undefined : parseVatRate(bulkVatRate);
    onChange(lines.map((l) => {
      if (l.notGoods) return l;
      const nextVat = bulkVat || l.meta?.vat;
      const nextRate = nextVat === 'none' ? undefined : (bulkVatRate.trim() !== '' ? (parsedRate ?? l.meta?.vatRate) : l.meta?.vatRate);
      return {
        ...l,
        ...(bulkVatRate.trim() !== '' && nextVat !== 'none' ? { vatRateInput: bulkVatRate } : nextVat === 'none' ? { vatRateInput: '' } : {}),
        meta: {
          ...l.meta,
          vat: nextVat,
          vatRate: nextRate,
          freight: bulkFreight || l.meta?.freight,
          finalTotal: bulkFinalTotal || l.meta?.finalTotal,
        },
      };
    }));
    setBulkOpen(false);
  };

  /** Ввод в поле «Товар»: точное совпадение — товар из справочника, иначе новый товар с этим названием. */
  const setProductText = (l: DraftLine, text: string) => {
    const found = byName.get(key(text));
    if (found) patch(l.key, { meta: { ...l.meta, confirmed: true }, productId: found.id, newProduct: undefined, notGoods: false });
    else patch(l.key, { productId: null, notGoods: false, newProduct: { name: text, unit: l.newProduct?.unit ?? 'кг' } });
  };

  const lineAmounts = lines.map((line) => parseAmount(line.lineTotal));
  const reconciliation = lineAmounts.every(Number.isFinite) ? documentReconciliation(amount, lineAmounts) : null;
  const newCount = lines.filter((l) => !l.notGoods && !l.productId && l.newProduct?.name.trim()).length;
  const issues = lines.flatMap((line, i) => {
    const invalid = validateLine(line);
    const missing = lineWarning(line);
    const packing = packingWarning(line, byId.get(line.productId ?? '')?.unit ?? line.newProduct?.unit);
    const messages = [];
    if (invalid) {
      const field = invalid.includes('НДС')
        ? 'vatRate'
        : invalid.includes('коэффициент')
          ? 'factor'
          : line.rawName.trim()
            ? 'lineTotal'
            : 'rawName';
      messages.push({ field, text: invalid });
    }
    if (missing) messages.push({ field: line.productId || line.newProduct?.name.trim() ? 'baseQuantity' : 'product', text: missing });
    if (packing) messages.push({ field: 'baseQuantity', text: packing });
    return messages.map((issue) => ({ ...issue, target: `${line.key}-${issue.field}`, number: i + 1, name: line.rawName }));
  });
  const canCompare = amount > 0 && reconciliation?.status === 'exact';
  const rises = canCompare ? (countPriceRises?.(lines) ?? 0) : 0;

  return (
    <div className="mt-5">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px]">
        <span className="font-semibold text-ink">Позиции</span>
        {lines.length > 0 ? (
          <span className="text-slate-500">
            {lines.length} {plural(lines.length, 'позиция', 'позиции', 'позиций')}
            {newCount > 0 && (
              <>
                {' · '}
                <span className="text-accent">
                  {newCount} {plural(newCount, 'новый товар', 'новых товара', 'новых товаров')}
                </span>
              </>
            )}
            {rises > 0 && (
              <>
                {' · '}
                <span className="font-semibold text-warn">{rises} дороже прошлой закупки</span>
              </>
            )}
          </span>
        ) : (
          <span className="text-slate-400">нет — расход сохранится без позиций</span>
        )}
        {lines.filter((l) => !l.notGoods).length > 1 && (
          <button type="button" className="link ml-auto !text-xs" aria-expanded={bulkOpen} onClick={() => setBulkOpen((v) => !v)}>
            {bulkOpen ? 'Скрыть массовые условия' : 'Условия для всех строк'}
          </button>
        )}
      </div>

      {bulkOpen && lines.filter((l) => !l.notGoods).length > 1 && (
        <div className="mb-3 rounded-lg border border-line bg-slate-50/80 p-3 text-xs">
          <p className="font-semibold text-ink">Применить ко всем товарным строкам документа</p>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <label>
              НДС в сумме строки
              <select
                className="field mt-1 !h-8"
                value={bulkVat}
                onChange={(e) => {
                  const v = (e.target.value || '') as PriceTerms['vat'] | '';
                  setBulkVat(v);
                  if (v === 'none') setBulkVatRate('');
                }}
              >
                <option value="">Не менять</option>
                {Object.entries(VAT_LABEL).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>
            {bulkVat !== 'none' && (
              <label>
                Ставка НДС, %
                <input
                  className="field num mt-1 !h-8 max-w-28"
                  inputMode="decimal"
                  placeholder="Напр. 20"
                  value={bulkVatRate}
                  onChange={(e) => setBulkVatRate(e.target.value)}
                />
              </label>
            )}
            <label>
              Доставка
              <select className="field mt-1 !h-8" value={bulkFreight} onChange={(e) => setBulkFreight((e.target.value || '') as PriceTerms['freight'] | '')}>
                <option value="">Не менять</option>
                {Object.entries(FREIGHT_LABEL).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>
            <label className="flex min-h-8 cursor-pointer items-center gap-1.5">
              <input type="checkbox" className="accent-accent" checked={bulkFinalTotal} onChange={(e) => setBulkFinalTotal(e.target.checked)} />
              Итог проверен со скидками
            </label>
            <button
              type="button"
              className="btn !h-8 !px-3 !text-xs"
              disabled={!bulkVat && !bulkVatRate.trim() && !bulkFreight && !bulkFinalTotal}
              onClick={applyBulkTerms}
            >
              Применить к товарам
            </button>
          </div>
        </div>
      )}

      {amount > 0 && reconciliation && <DocumentReconciliation result={reconciliation} />}
      {issues.length > 0 && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px]">
          <h3 className="font-semibold text-warn">Проверьте позиции</h3>
          <ul className="mt-1 space-y-1">
            {issues.map((issue) => (
              <li key={issue.target}>
                <button
                  className="text-left text-slate-700 hover:underline"
                  onClick={() => {
                    const field = document.getElementById(issue.target);
                    const details = field?.closest('details');
                    if (details) details.open = true;
                    field?.focus();
                    field?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                  }}
                >
                  <strong>Строка {issue.number}</strong>
                  {issue.name && ` · ${issue.name}`} — {issue.text}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {lines.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full min-w-[860px] table-fixed text-sm">
            <colgroup>
              <col />
              <col className="w-[30%]" />
              <col className="w-36" />
              <col className="w-36" />
              <col className="w-32" />
              <col className="w-10" />
            </colgroup>
            <thead>
              <tr className="border-b border-line bg-slate-50 text-left text-xs text-slate-500">
                <th className="px-3 py-1.5 font-semibold">Позиция в документе</th>
                <th className="px-3 py-1.5 font-semibold">Товар из справочника</th>
                <th className="px-3 py-1.5 text-right font-semibold">Кол-во</th>
                <th className="px-3 py-1.5 text-right font-semibold">Сумма строки</th>
                <th className="px-3 py-1.5 text-right font-semibold">Цена/ед.</th>
                <th />
              </tr>
            </thead>
            {lines.map((l) => {
              const candidate = !l.productId && !l.notGoods ? suggest(l) : undefined;
              const product = l.productId ? (byId.get(l.productId) ?? null) : null;
              const unit: BaseUnit | null = product?.unit ?? l.newProduct?.unit ?? null;
              const missingTerms = priceTermsIssues(l.meta);
              const focusTerms = !!focusLineId && l.savedId === focusLineId;
              const price = l.notGoods ? null : lineUnitPrice(l);
              const error = showErrors ? validateLine(l) : null;
              const warning = lineWarning(l);
              const hint = canCompare ? renderHint?.(l, product) : undefined;
              const docInfo = l.docQuantity || l.docUnit ? `в документе: ${l.docQuantity} ${l.docUnit}`.trim() : '';
              const vatRateText = l.vatRateInput ?? (l.meta?.vat === 'none' || l.meta?.vatRate === undefined ? '' : String(l.meta.vatRate).replace('.', ','));
              const factorText = l.factorInput ?? (l.meta?.factor === undefined ? '' : String(l.meta.factor).replace('.', ','));
              const vatSummary = l.meta?.vat === 'none' ? 'Без НДС' : validVatRate(l.meta?.vatRate)
                ? `НДС ${l.meta!.vatRate!.toLocaleString('ru-RU')}%`
                : 'НДС не указан';
              return (
                <tbody key={l.key} className="border-b border-line last:border-b-0 hover:bg-slate-50/50">
                  <tr>
                    <td className="px-3 pt-2">
                      <input
                        className="field !h-8"
                        value={l.rawName}
                        maxLength={300}
                        title={l.rawName}
                        id={`${l.key}-rawName`}
                        aria-label="Позиция в документе"
                        data-state={error ? 'bad' : undefined}
                        onChange={(e) => patch(l.key, { rawName: e.target.value })}
                      />
                    </td>
                    <td className="px-3 pt-2">
                      {l.notGoods ? (
                        <div className="flex h-8 items-center text-[13px] text-slate-400">не товар · не участвует в ценах</div>
                      ) : (
                        <input
                          className="field !h-8"
                          list={listId}
                          placeholder="Найти или ввести новый"
                          id={`${l.key}-product`}
                          aria-label="Товар из справочника"
                          data-state={warning && !product && !l.newProduct?.name.trim() ? 'warn' : undefined}
                          value={product?.name ?? l.newProduct?.name ?? ''}
                          onChange={(e) => setProductText(l, e.target.value)}
                        />
                      )}
                      {candidate && byName.has(key(candidate)) && (
                        <button className="link mt-1 text-left text-xs" onClick={() => setProductText(l, candidate)}>
                          Выбрать из справочника: {candidate}
                        </button>
                      )}
                    </td>
                    <td className="px-3 pt-2">
                      {l.notGoods ? (
                        <div className="flex h-8 items-center justify-end text-xs text-slate-400">—</div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <input
                            className="field num !h-8 text-right"
                            inputMode="decimal"
                            id={`${l.key}-baseQuantity`}
                            aria-label="Количество в единицах товара"
                            data-state={warning && (product || l.newProduct) ? 'warn' : undefined}
                            value={l.baseQuantity}
                            onChange={(e) => patch(l.key, { baseQuantity: e.target.value })}
                          />
                          <span className="w-5 shrink-0 text-xs text-slate-500">{unit ?? ''}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 pt-2">
                      <input
                        className="field num !h-8 text-right"
                        inputMode="decimal"
                        id={`${l.key}-lineTotal`}
                        aria-label="Сумма позиции по документу"
                        value={l.lineTotal}
                        onChange={(e) => patch(l.key, {
                          lineTotal: e.target.value,
                          meta: parseAmount(e.target.value) === parseAmount(l.lineTotal) ? l.meta : { ...l.meta, finalTotal: undefined },
                        })}
                      />
                    </td>
                    <td className="num px-3 pt-2 text-right text-[13px] whitespace-nowrap">
                      <span className="leading-8">
                        {price !== null && unit ? `${formatRub(price)}/${unit}` : <span className="text-slate-400">—</span>}
                      </span>
                    </td>
                    <td className="pt-2 pr-2 text-center">
                      <button
                        className="h-8 w-8 rounded text-base leading-8 text-slate-400 hover:bg-red-50 hover:text-bad"
                        aria-label="Удалить позицию"
                        title="Удалить позицию"
                        onClick={() => remove(l.key)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                  <tr className="text-xs">
                    <td className="truncate px-3 pt-1 pb-2 text-slate-400">
                      {error ? (
                        <span className="text-bad">{error}</span>
                      ) : warning ? (
                        <span className="text-warn">{warning}</span>
                      ) : (
                        <span className="num">{docInfo}</span>
                      )}
                    </td>
                    <td className="px-3 pt-1 pb-2" colSpan={4}>
                      <span className="flex flex-wrap items-center gap-x-2 text-slate-500">
                        {l.notGoods ? (
                          <button className="link !text-xs" onClick={() => patch(l.key, { notGoods: false })}>
                            Привязать к товару
                          </button>
                        ) : (
                          <>
                            {product ? (
                              <>
                                <span>из справочника · {product.unit}</span>
                                {!l.meta?.confirmed && (
                                  <>
                                    <span className="text-slate-300">·</span>
                                    <button
                                      type="button"
                                      className="link !text-xs"
                                      onClick={() => patch(l.key, { meta: { ...l.meta, confirmed: true } })}
                                    >
                                      подтвердить модель
                                    </button>
                                  </>
                                )}
                              </>
                            ) : l.newProduct?.name.trim() ? (
                              <span className="flex items-center gap-1.5">
                                <span className="font-semibold text-accent">новый товар</span> · ед.
                                <select
                                  className="rounded border border-line bg-white px-1 text-xs"
                                  value={l.newProduct.unit}
                                  aria-label="Единица нового товара"
                                  onChange={(e) => patch(l.key, { newProduct: { name: l.newProduct!.name, unit: e.target.value as BaseUnit } })}
                                >
                                  {BASE_UNITS.map((u) => (
                                    <option key={u}>{u}</option>
                                  ))}
                                </select>
                              </span>
                            ) : null}
                            {(product || l.newProduct?.name.trim()) && <span className="text-slate-300">·</span>}
                            <button
                              className="link !text-xs !font-normal !text-slate-500 hover:!text-accent"
                              onClick={() => patch(l.key, { notGoods: true, productId: null, newProduct: undefined })}
                            >
                              не товар
                            </button>
                          </>
                        )}
                      </span>
                    </td>
                    <td />
                  </tr>
                  <tr>
                    <td colSpan={6} className="px-3 pb-2.5 text-xs">
                      <details open={focusTerms || undefined}>
                        <summary className="cursor-pointer font-medium text-slate-700" data-dialog-initial-focus={focusTerms ? '' : undefined}>
                          {vatSummary}
                          {!l.notGoods && (
                            <>
                              {' · '}
                              {missingTerms.length
                                ? <span className="text-warn">уточнить {missingTerms.join(', ')}</span>
                                : <span className="text-ok">условия подтверждены</span>}
                            </>
                          )}
                        </summary>
                        {l.meta?.recognized?.priceTerms && (
                          <p className="mt-2 text-slate-600">
                            Из распознавания, проверьте по источнику. {[
                              l.meta.recognized.priceTerms.vat && vatLabel(l.meta.recognized.priceTerms),
                              l.meta.recognized.priceTerms.freight && freightLabel(l.meta.recognized.priceTerms),
                              l.meta.recognized.priceTerms.discount === 'applied' && 'указана скидка',
                              l.meta.recognized.priceTerms.discount === 'none' && 'указано отсутствие скидки',
                            ].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        <div className="my-2 flex flex-wrap items-end gap-3">
                          <label>
                            НДС в сумме строки
                            <select
                              className="field mt-1 !h-8"
                              value={l.meta?.vat ?? ''}
                              onChange={(e) => {
                                const vat = (e.target.value || undefined) as PriceTerms['vat'];
                                patch(l.key, {
                                  ...(vat === 'none' ? { vatRateInput: '' } : {}),
                                  meta: {
                                    ...l.meta,
                                    vat,
                                    vatRate: vat === 'none' ? undefined : l.meta?.vatRate,
                                  },
                                });
                              }}
                            >
                              <option value="">Уточнить</option>
                              {Object.entries(VAT_LABEL).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                            </select>
                          </label>
                          {l.meta?.vat !== 'none' && (
                            <label>
                              Ставка НДС, %
                              <input
                                className="field num mt-1 !h-8 max-w-28"
                                inputMode="decimal"
                                id={`${l.key}-vatRate`}
                                value={vatRateText}
                                placeholder="Введите %"
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = parseVatRate(raw);
                                  patch(l.key, {
                                    vatRateInput: raw,
                                    meta: { ...l.meta, vatRate: raw.trim() === '' ? undefined : (parsed ?? undefined) },
                                  });
                                }}
                              />
                            </label>
                          )}
                          {!l.notGoods && (
                            <>
                              <label>
                                Количество в накладной
                                <input
                                  className="field num mt-1 !h-8"
                                  inputMode="decimal"
                                  value={l.docQuantity}
                                  onChange={(e) => {
                                    const nextDoc = e.target.value;
                                    const docQty = parseQuantity(nextDoc);
                                    const activeFactor = l.meta?.factor;
                                    const recomputed = docQty !== null && activeFactor && activeFactor > 0
                                      ? quantityToInput(Math.round(docQty * activeFactor * 1000) / 1000)
                                      : l.baseQuantity;
                                    patch(l.key, { docQuantity: nextDoc, baseQuantity: recomputed });
                                  }}
                                />
                              </label>
                              <label>
                                Единица в накладной
                                <input className="field mt-1 !h-8" value={l.docUnit} maxLength={30} onChange={(e) => patch(l.key, { docUnit: e.target.value })} />
                              </label>
                              <label>
                                Базовых ед. в ед. поставщика
                                <input
                                  className="field num mt-1 !h-8 max-w-36"
                                  inputMode="decimal"
                                  id={`${l.key}-factor`}
                                  placeholder="Напр. 0,5 или 50"
                                  value={factorText}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const parsed = parseFactor(raw);
                                    const docQty = parseQuantity(l.docQuantity);
                                    const recomputed = parsed !== null && docQty !== null
                                      ? quantityToInput(Math.round(docQty * parsed * 1000) / 1000)
                                      : l.baseQuantity;
                                    patch(l.key, {
                                      factorInput: raw,
                                      baseQuantity: recomputed,
                                      meta: { ...l.meta, factor: raw.trim() === '' ? undefined : (parsed ?? undefined) },
                                    });
                                  }}
                                />
                              </label>
                              <label>
                                Доставка
                                <select
                                  className="field mt-1 !h-8"
                                  value={l.meta?.freight ?? ''}
                                  onChange={(e) => patch(l.key, { meta: { ...l.meta, freight: (e.target.value || undefined) as PriceTerms['freight'] } })}
                                >
                                  <option value="">Уточнить</option>
                                  {Object.entries(FREIGHT_LABEL).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                                </select>
                              </label>
                              {(['sku', 'category'] as const).map((k) => (
                                <label key={k}>
                                  {k === 'sku' ? 'Артикул поставщика' : 'Товарная категория'}
                                  <input
                                    className="field mt-1 !h-8"
                                    value={l.meta?.[k] ?? ''}
                                    onChange={(e) => patch(l.key, { meta: { ...l.meta, [k]: e.target.value } })}
                                  />
                                </label>
                              ))}
                              {product && l.meta?.confirmed && (
                                <label>
                                  Название для истории цен
                                  <input
                                    className="field mt-1 !h-8"
                                    placeholder="Из проверенного оригинала"
                                    maxLength={300}
                                    value={l.meta.priceName ?? ''}
                                    onChange={(e) => patch(l.key, { meta: { ...l.meta, priceName: e.target.value || undefined } })}
                                  />
                                </label>
                              )}
                              {product && (
                                <label className="flex min-h-8 cursor-pointer items-center gap-1.5">
                                  <input
                                    type="checkbox"
                                    className="accent-accent"
                                    checked={!!l.meta?.confirmed}
                                    onChange={(e) => patch(l.key, { meta: { ...l.meta, confirmed: e.target.checked } })}
                                  />
                                  Модель проверена
                                </label>
                              )}
                              <label className="flex min-h-8 cursor-pointer items-center gap-1.5">
                                <input
                                  type="checkbox"
                                  className="accent-accent"
                                  checked={!!l.meta?.finalTotal}
                                  onChange={(e) => patch(l.key, { meta: { ...l.meta, finalTotal: e.target.checked } })}
                                />
                                Итог строки проверен с учётом скидок
                              </label>
                            </>
                          )}
                        </div>
                      </details>
                    </td>
                  </tr>
                  {hint && (
                    <tr>
                      <td colSpan={6} className="px-3 pb-2.5">
                        {hint}
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </table>
          <datalist id={listId}>
            {products.map((p) => (
              <option key={p.id} value={p.name}>
                {p.aliases.slice(0, 3).join(' · ')}
              </option>
            ))}
          </datalist>
        </div>
      )}

      <button className="link mt-2 !text-[13px]" onClick={() => onChange([...lines, emptyLine()])}>
        + Добавить позицию
      </button>
    </div>
  );
}
