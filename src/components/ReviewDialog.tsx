import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Category, Draft, DraftLine, Expense, ExpenseLine, Product } from '../types';
import { splitExpense, type SplitPlan } from '../lib/splitExpense';
import { matchingModel } from '../lib/modelIdentity';
import { firstPageHash } from '../lib/invoicePages';
import { readOriginal } from '../lib/originals';
import { SourcePreview } from './SourcePreview';
import { PageNotice } from './PageNotice';
import type { PageOverlap } from '../lib/pageOverlap';
import { SourceReviewPanel } from './SourceReviewPanel';
import { validateLine } from '../lib/draftLines';
import { documentReconciliation } from '../lib/reconciliation';
import { LinesEditor } from './LinesEditor';
import { findMatchesFor, isDuplicate, type DupFields } from '../lib/duplicates';
import { emptyDraft } from '../lib/extract';
import { CONFIDENCE_LABEL, SOURCE_LABEL, displayFileName, formatDate, formatRub, isValidIsoDate, parseAmount } from '../lib/format';
import { ExpenseView } from './ExpenseView';
import { Label, Modal } from './ui';

/** Поля черновика для поиска дублей; null, пока сумма или дата не заполнены. */
function dupFields(d: Draft): DupFields | null {
  const amount = parseAmount(d.amount);
  if (!(amount > 0) || !isValidIsoDate(d.date)) return null;
  return { vendor: d.vendor, vendorInn: d.vendorInn, amount, date: d.date, documentNumber: d.documentNumber, importKey: d.importKey ?? d.key, sourceHash: d.sourceHash };
}

type Errors = Partial<Record<'vendor' | 'vendorInn' | 'date' | 'amount' | 'categoryId', string>>;

function validate(d: Draft, categories: Category[]): Errors {
  const e: Errors = {};
  if (d.vendorInn && !/^(?:\d{10}|\d{12})$/.test(d.vendorInn)) e.vendorInn = 'ИНН должен содержать 10 или 12 цифр';
  if (!d.vendor.trim()) e.vendor = 'Укажите контрагента';
  if (!isValidIsoDate(d.date)) e.date = 'Некорректная дата';
  const a = parseAmount(d.amount);
  if (!(a > 0)) e.amount = 'Сумма больше нуля, до копеек';
  if (!categories.some((c) => c.id === d.categoryId)) e.categoryId = 'Выберите направление';
  return e;
}

export function ReviewSkeleton({ onClose, source }: { onClose: () => void; source: string }) {
  return (
    <Modal title="Распознавание документа" subtitle={source} onClose={onClose}>
      <div className="space-y-3 px-4 py-4 sm:px-5" aria-busy="true" aria-label="Идёт распознавание">
        <p className="text-sm font-semibold text-slate-600">Читаем документ</p>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">
          {['sm:col-span-3', 'sm:col-span-3', 'sm:col-span-2', 'sm:col-span-2', 'sm:col-span-2', 'col-span-2 sm:col-span-6'].map((span, i) => (
            <div key={i} className={span}>
              <div className="skeleton mb-2 h-3 w-24" />
              <div className="skeleton h-9 w-full" />
            </div>
          ))}
        </div>
        <div className="skeleton mt-5 h-3 w-64" />
      </div>
    </Modal>
  );
}

export function ReviewDialog({
  canReadArchive = false,
  mode,
  initial,
  sourceFile,
  overlap,
  focusLineId,
  focusVat,
  categories,
  products,
  renderLineHint,
  lineCaution,
  refreshLines,
  countPriceRises,
  expenses,
  savedLines,
  onToggleReceived,
  onSave,
  onClose,
}: {
  canReadArchive?: boolean;
  mode: 'new' | 'edit';
  initial: Draft[];
  sourceFile?: File;
  overlap?: PageOverlap;
  focusLineId?: string;
  focusVat?: boolean;
  categories: Category[];
  products: Product[];
  /** Подсказка под позицией (сравнение цен). */
  renderLineHint?: (draft: Draft, line: DraftLine, product: Product | null) => ReactNode;
  lineCaution: (draft: Draft, line: DraftLine) => string | undefined;
  refreshLines: (draft: Draft) => DraftLine[];
  /** Сколько позиций дороже прошлой закупки — для сводки над таблицей. */
  countPriceRises?: (draft: Draft, lines: DraftLine[]) => number;
  /** Сохранённые расходы — для предупреждения о дублях. */
  expenses: Expense[];
  savedLines: ExpenseLine[];
  /** Отметка «Получено» у сохранённого расхода (режим редактирования). */
  onToggleReceived?: (id: string, received: boolean) => Promise<boolean> | void;
  onSave: (drafts: Draft[]) => Promise<string | undefined>;
  onClose: () => void;
}) {
  // Просмотр загружает оригинал только на устройство. Повторная сверка запускается отдельно.
  const [original, setOriginal] = useState<File>();
  const [loadingOriginal,setLoadingOriginal] = useState(false);
  const [originalError,setOriginalError] = useState('');
  const preview = sourceFile ?? original;
  const pageOne = mode === 'edit' && initial.length === 1
    ? firstPageHash(initial[0].sourceHash, initial[0].savedLines ?? []) : undefined;
  const [shownPage, setShownPage] = useState<number>();
  const showOriginal = async (draft: Draft, page?: 1 | 2) => {
    if (!draft.sourceHash || loadingOriginal) return;
    setLoadingOriginal(true);
    setOriginalError('');
    try {
      const key = page === 1 ? canReadArchive && pageOne : draft.sourceHash;
      if (!key) return;
      setOriginal(await readOriginal(key, page ? 'Страница ' + page : draft.sourceFileName));
      setShownPage(page);
      requestAnimationFrame(()=>document.querySelector('dialog[open] [aria-label="Оригинал документа"]')?.scrollIntoView({block:'start'}));
    } catch (error) {
      setOriginalError(error instanceof Error ? error.message : 'Оригинал недоступен.');
    } finally {setLoadingOriginal(false);}
  };
  const [drafts, setDrafts] = useState<Draft[]>(initial);
  const [reviewTotals,setReviewTotals] = useState<Draft[]>();
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const savingRef = useRef(false);
  const [splitPlans, setSplitPlans] = useState<Record<string, SplitPlan>>({});
  const [viewing, setViewing] = useState<Expense | null>(null);
  const receiptSyncId = useRef<string | null>(null);

  useEffect(() => {
    const syncId = receiptSyncId.current;
    if (!syncId) return;
    const updated = expenses.find((x) => x.id === syncId);
    if (!updated?.version) return;
    setDrafts((ds) =>
      ds.map((d) => (d.id === syncId && d.expectedVersion !== updated.version ? { ...d, expectedVersion: updated.version } : d)),
    );
    receiptSyncId.current = null;
  }, [expenses]);

  const patch = (key: string, p: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...p } : d)));
  const refresh = (key: string) => {
    if (mode === 'new') setDrafts(docs => docs.map(d => d.key === key ? { ...d, lines: refreshLines(d) } : d));
  };
  const remove = (key: string) => setDrafts((ds) => ds.filter((d) => d.key !== key));
  const add = () => setDrafts((ds) => [...ds, emptyDraft(categories[0]?.id ?? '')]);

  const setSplitPlan = (key: string, plan?: SplitPlan) => {
    setSplitPlans((current) => {
      const updated = { ...current };
      if (plan) updated[key] = plan;
      else delete updated[key];
      return updated;
    });
  };

  const splits = drafts.map((draft) => {
    const plan = splitPlans[draft.key];
    return plan && categories.some((category) => category.id === plan.categoryId) ? splitExpense(draft, plan) : null;
  });
  const errors = drafts.map((d) => validate(d, categories));
  const hasErrors = errors.some((e) => Object.keys(e).length > 0) || drafts.some((d) => d.lines.some((l) => validateLine(l) !== null));

  /** Позиции изменились: «Покупка товара» следует за наличием товаров, пока пользователь не трогал галочку сам. */
  const setLines = (d: Draft, lines: DraftLine[]) =>
    patch(d.key, d.purchaseTouched ? { lines, linesDirty: true } : { lines, linesDirty: true, isPurchase: lines.some((l) => !l.notGoods) });
  const total = drafts.reduce((s, d) => s + (parseAmount(d.amount) || 0), 0);
  const attention = drafts.filter((d) => d.sourceType !== 'manual' && d.aiConfidence !== 'high').length;

  const differences = drafts.flatMap((d,index)=>{
    const result = documentReconciliation(parseAmount(d.amount),d.lines.map(l=>parseAmount(l.lineTotal)), d.lines);
    return result.status === 'short' || result.status === 'over' ? [{d,index,result}] : [];
  });
  const save = async (approved?:Draft[]) => {
    if (savingRef.current) return;
    setSaveError(undefined);
    setShowErrors(true);
    if (hasErrors || !drafts.length || drafts.some((draft, i) => splitPlans[draft.key] && !splits[i])) {
      requestAnimationFrame(() => {
        const field = document.querySelector<HTMLElement>('dialog[open] [data-state="bad"]');
        const details = field?.closest('details');
        if (details) details.open = true;
        field?.focus({preventScroll:true});
        field?.scrollIntoView({block:'center'});
      });
      return;
    }
    if (differences.length && approved !== drafts) {
      setReviewTotals(drafts);
      return;
    }
    setReviewTotals(undefined);
    savingRef.current = true;
    setSaving(true);
    try {
      const error = await onSave(drafts.flatMap((draft, i) => splits[i] ?? [draft]));
      if (error) setSaveError(error);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const title = mode === 'edit' ? 'Расход' : 'Проверка перед сохранением';
  const subtitle = mode === 'new' && attention > 0 ? `Документов для сверки · ${attention}` : undefined;

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      onClose={() => { if (!savingRef.current) onClose(); }}
      width={preview ? 'max-w-[1640px]' : 'max-w-[1280px]'}
      footer={
        <>
          {saveError && <p className="w-full text-sm font-semibold text-bad" role="alert">{saveError}</p>}
          <span className="review-total mr-auto text-sm text-slate-600">
            Итого <span className="num font-semibold text-ink">{formatRub(total)}</span>
            {drafts.length > 1 && ` · ${drafts.length} поз.`}
          </span>
          <button className="btn" onClick={onClose} disabled={saving}>
            Отмена
          </button>
          <button className="review-confirm btn btn-primary" onClick={()=>void save()} disabled={saving || !drafts.length}>
            {saving ? 'Сохранение…' : mode === 'edit' ? 'Сохранить изменения' : 'Подтвердить и сохранить'}
          </button>
        </>
      }
    >
      <div className={preview ? 'lg:grid lg:grid-cols-[minmax(260px,1fr)_minmax(0,2.15fr)]' : ''}>
        {preview && <SourcePreview key={shownPage} file={preview} onHide={original ? ()=>setOriginal(undefined) : undefined} />}
        <div className="min-w-0">
          {drafts.length === 0 && (
            <div className="px-5 py-10 text-center">
              <p className="text-sm font-semibold">Расходы не найдены</p>
              <p className="mt-1 text-sm text-slate-600">В документе не найдены суммы к оплате. Добавьте позицию вручную.</p>
            </div>
          )}

          {drafts.map((d, i) => {
            const err = showErrors ? errors[i] : {};
            const splitPlan = splitPlans[d.key];
            const splitResult = splits[i];
            const unsure = d.sourceType !== 'manual' && d.aiConfidence !== 'high';
            const fields = dupFields(d);
            const savedMatches = fields ? findMatchesFor(fields, expenses, d.id) : [];
            const batchMatch = fields
              ? drafts.findIndex(
                  (other, j) =>
                    j < i &&
                    (() => {
                      const o = dupFields(other);
                      return !!o && isDuplicate(fields, o);
                    })(),
                )
              : -1;
            const state = (bad?: string, warnable = false) => (bad ? 'bad' : warnable && unsure ? 'warn' : undefined);
            return (
              <section key={d.key} className="invoice-form border-b border-line px-3 py-4 last:border-b-0 sm:px-5">
                <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-2.5 text-sm text-slate-600">
                  {drafts.length > 1 && (
                    <span className="font-semibold text-ink">
                      Расход {i + 1} из {drafts.length}
                    </span>
                  )}
                  <span className="min-w-0 truncate">
                    {SOURCE_LABEL[d.sourceType]}
                    {d.fromCells && <span className="font-semibold text-ok"> · Строки из ячеек Excel</span>}
                    {displayFileName(d.sourceFileName) && ` · ${displayFileName(d.sourceFileName)}`}
                    {d.sourceType !== 'manual' && (
                      <>
                        {' · уверенность распознавания: '}
                        <span
                          className={
                            d.aiConfidence === 'high'
                              ? 'font-semibold text-ok'
                              : d.aiConfidence === 'medium'
                                ? 'font-semibold text-warn'
                                : 'font-semibold text-bad'
                          }
                        >
                          {CONFIDENCE_LABEL[d.aiConfidence]}
                        </span>
                      </>
                    )}
                  </span>
                  {mode === 'edit' && d.sourceHash && (pageOne ?
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      {([1, 2] as const).map(page => page === 1 && !canReadArchive ? null :
                        <button key={page} className="btn" type="button" aria-pressed={!!original && shownPage === page}
                          disabled={loadingOriginal} onClick={() => void showOriginal(d, page)}>Стр. {page}</button>)}
                    </div>
                    : !preview && <button className="link ml-auto" disabled={loadingOriginal} onClick={()=>void showOriginal(d)}>
                      {loadingOriginal ? 'Открываем…' : 'Показать оригинал'}
                    </button>)}
                  {originalError && <p className="w-full text-warn" role="alert">{originalError}</p>}
                  {overlap && d.amount === initial[i]?.amount && <PageNotice overlap={overlap} />}
                  {mode === 'new' && (
                    <span className="ml-auto flex gap-4">
                      {d.lines.length > 1 && categories.length > 1 && !splitPlan && (
                        <button className="link" onClick={() => setSplitPlan(d.key, { categoryId: '', lineKeys: [] })}>
                          Распределить по строкам
                        </button>
                      )}
                      <button className="link link-danger" onClick={() => remove(d.key)}>
                        Удалить расход
                      </button>
                    </span>
                  )}
                </div>

                {mode === 'edit' && original && !pageOne && initial.length === 1 && !!d.lines.length &&
                  <SourceReviewPanel file={original} categories={categories} products={products} saving={saving}
                    initial={initial[0]} draft={d} onApply={lines=>setLines(d,lines)} />}
                {(savedMatches.length > 0 || batchMatch >= 0) && (
                  <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px]" role="note">
                    {savedMatches.map((m) => (
                      <div key={m.id} className="flex flex-wrap items-baseline gap-x-3">
                        <span className="font-semibold text-warn">Похоже, это уже есть:</span>
                        <span className="min-w-0 text-slate-700">
                          {m.vendor} · <span className="num">{formatRub(m.amount)}</span> · <span className="num">{formatDate(m.date)}</span>
                          {m.documentNumber && (
                            <>
                              {' '}
                              · № <span className="num">{m.documentNumber}</span>
                            </>
                          )}
                        </span>
                        <button className="link" onClick={() => setViewing(m)}>
                          Открыть и сравнить
                        </button>
                      </div>
                    ))}
                    {batchMatch >= 0 && (
                      <div>
                        <span className="font-semibold text-warn">Совпадает с расходом {batchMatch + 1}</span>
                        <span className="text-slate-700"> в этом же документе — проверьте, не задвоился ли он.</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="invoice-header-fields">
                  <Label text="Контрагент" className="invoice-wide">
                    <input
                      className="field"
                      data-state={state(err.vendor)}
                      value={d.vendor}
                      maxLength={120}
                      onChange={(e) => patch(d.key, { vendor: e.target.value })}
                      onBlur={() => refresh(d.key)}
                    />
                    {err.vendor && <span className="mt-1 block text-xs text-bad">{err.vendor}</span>}
                  </Label>
                  <Label text="ИНН поставщика" className="invoice-wide">
                    <input
                      className="field num"
                      data-state={state(err.vendorInn)}
                      value={d.vendorInn ?? ''}
                      maxLength={12}
                      onChange={(e) => patch(d.key, { vendorInn: e.target.value.replace(/\s+/g, '') })}
                      onBlur={() => refresh(d.key)}
                    />
                    {err.vendorInn && <span className="mt-1 block text-xs text-bad">{err.vendorInn}</span>}
                  </Label>
                  <Label text="Направление" className="invoice-wide">
                    <select
                      className="field"
                      data-state={state(err.categoryId)}
                      value={d.categoryId}
                      onChange={(e) => patch(d.key, { categoryId: e.target.value })}
                    >
                      {!categories.some((c) => c.id === d.categoryId) && <option value="">— выберите —</option>}
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    {err.categoryId && <span className="mt-1 block text-xs text-bad">{err.categoryId}</span>}
                  </Label>
                  <Label text="Дата">
                    <input
                      type="date"
                      className="field num"
                      data-state={state(err.date, true)}
                      value={d.date}
                      onChange={(e) => patch(d.key, { date: e.target.value })}
                    />
                    {err.date && <span className="mt-1 block text-xs text-bad">{err.date}</span>}
                  </Label>
                  <Label text="№ документа">
                    <input
                      className="field num"
                      value={d.documentNumber}
                      maxLength={60}
                      onChange={(e) => patch(d.key, { documentNumber: e.target.value })}
                    />
                  </Label>
                  <Label text="Сумма, ₽" className="invoice-wide">
                    <input
                      className="field num text-right font-semibold"
                      inputMode="decimal"
                      placeholder="0,00"
                      data-state={state(err.amount, true)}
                      id={`${d.key}-amount`}
                      value={d.amount}
                      onChange={(e) => patch(d.key, { amount: e.target.value })}
                    />
                    {err.amount && <span className="mt-1 block text-xs text-bad">{err.amount}</span>}
                  </Label>
                  <Label text="Назначение" className="invoice-description">
                    <input className="field" maxLength={500} value={d.description} onChange={(e) => patch(d.key, { description: e.target.value })} />
                  </Label>
                </div>

                <LinesEditor
                  focusLineId={focusLineId}
                  focusVat={focusVat}
                  suggest={(line) => line.candidate || (mode === 'edit' ? matchingModel(line, d.vendor, d.vendorInn, products, savedLines, expenses)?.name : undefined)}
                  lines={d.lines}
                  refresh={() => refresh(d.key)}
                  caution={line => lineCaution(d,line)}
                  products={products}
                  amount={parseAmount(d.amount) || 0}
                  showErrors={showErrors}
                  onChange={(lines) => setLines(d, lines)}
                  renderHint={renderLineHint ? (line, product) => renderLineHint(d, line, product) : undefined}
                  countPriceRises={countPriceRises ? (lines) => countPriceRises(d, lines) : undefined}
                />

                {splitPlan && (
                  <fieldset className="mt-4 space-y-2 rounded-md border border-line p-3 text-sm">
                    <legend className="font-semibold">Распределение строк</legend>
                    <Label text="Второе направление">
                      <select className="field" value={splitPlan.categoryId} onChange={(e) => setSplitPlan(d.key, { ...splitPlan, categoryId: e.target.value })}>
                        <option value="">Выберите направление</option>
                        {categories.filter((category) => category.id !== d.categoryId).map((category) => (
                          <option key={category.id} value={category.id}>{category.name}</option>
                        ))}
                      </select>
                    </Label>
                    <p>Отметьте строки для второго направления. Остальные останутся в основном.</p>
                    {d.lines.map((line) => (
                      <label key={line.key} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={splitPlan.lineKeys.includes(line.key)}
                          onChange={(e) => setSplitPlan(d.key, {
                            ...splitPlan,
                            lineKeys: e.target.checked ? [...splitPlan.lineKeys, line.key] : splitPlan.lineKeys.filter((key) => key !== line.key),
                          })}
                        />
                        {line.rawName || 'Строка без названия'} · {line.lineTotal || '—'} ₽
                      </label>
                    ))}
                    {splitResult ? (
                      <p className="num">Основное направление {formatRub(parseAmount(splitResult[0].amount))} · второе {formatRub(parseAmount(splitResult[1].amount))}</p>
                    ) : (
                      <p className={showErrors ? 'text-bad' : 'text-slate-600'}>
                        Сверьте итог документа, выберите второе направление и оставьте положительную сумму в каждой части.
                      </p>
                    )}
                    <button className="link" onClick={() => setSplitPlan(d.key)}>Отменить распределение</button>
                  </fieldset>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                  <label className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-5 accent-accent"
                      checked={d.isPurchase}
                      onChange={(e) => patch(d.key, { isPurchase: e.target.checked, purchaseTouched: true })}
                    />
                    Покупка товара
                  </label>
                  {(() => {
                    const saved = d.id ? expenses.find((x) => x.id === d.id) : undefined;
                    if (!saved?.isPurchase || !onToggleReceived)
                      return d.isPurchase ? <span className="text-[13px] text-slate-500">после сохранения — «Ожидает получения»</span> : null;
                    return saved.receivedAt ? (
                      <span className="text-[13px]">
                        <span className="font-semibold text-ok">Получено</span>{' '}
                        <span className="num text-slate-600">{new Date(saved.receivedAt).toLocaleDateString('ru-RU')}</span>
                        {saved.receivedByEmail && <span className="text-slate-500"> · {saved.receivedByEmail}</span>}{' '}
                        <button
                          className="link ml-2"
                          onClick={() => {
                            receiptSyncId.current = saved.id;
                            void Promise.resolve(onToggleReceived(saved.id, false)).then((ok) => {
                              if (ok === false) receiptSyncId.current = null;
                            });
                          }}
                        >
                          Снять отметку
                        </button>
                      </span>
                    ) : (
                      <span className="text-[13px]">
                        <span className="font-semibold text-warn">Ожидает получения</span>{' '}
                        <button
                          className="link ml-2"
                          onClick={() => {
                            receiptSyncId.current = saved.id;
                            void Promise.resolve(onToggleReceived(saved.id, true)).then((ok) => {
                              if (ok === false) receiptSyncId.current = null;
                            });
                          }}
                        >
                          Отметить «Получено»
                        </button>
                      </span>
                    );
                  })()}
                </div>
              </section>
            );
          })}

          {mode === 'new' && (
            <div className="border-t border-line px-5 py-3">
              <button className="link" onClick={add} disabled={!categories.length}>
                + Добавить расход вручную
              </button>
            </div>
          )}
        </div>
      </div>
      {reviewTotals && <Modal title="Суммы не сходятся" width="max-w-lg" onClose={()=>setReviewTotals(undefined)}
        footer={<>
          <button className="btn" onClick={()=>void save(reviewTotals)}>Сохранить для сверки</button>
          <button className="btn btn-primary" data-dialog-initial-focus onClick={()=>{
            setReviewTotals(undefined);
            const key=differences[0]?.d.key;
            requestAnimationFrame(()=>{
              const field=document.getElementById(key+'-amount');
              field?.focus({preventScroll:true});
              field?.scrollIntoView({block:'center'});
            });
          }}>Проверить суммы</button>
        </>}>
        <div className="space-y-3 p-4 text-sm">
          {differences.map(({d,index,result})=><div key={d.key}>
            <strong className="wrap-anywhere">{d.vendor} · {d.documentNumber ? '№ '+d.documentNumber : 'Документ '+(index+1)}</strong>
            <div className="tabular-nums">Итог {formatRub(result.amountCents/100)} · строки {formatRub(result.lineCents/100)}</div>
            <p className="font-semibold text-warn">Расхождение {formatRub(Math.abs(result.differenceCents)/100)}</p>
          </div>)}
          <p>В расходы попадёт итог документа. Цены из него появятся в сравнении после исправления сумм.</p>
        </div>
      </Modal>}
      {viewing && <ExpenseView canReadArchive={canReadArchive} lines={savedLines} products={products} expense={viewing} onClose={() => setViewing(null)} />}
    </Modal>
  );
}
