import { useState } from 'react';
import { PageNotice } from './PageNotice';
import type { Expense } from '../types';
import { documentReviewReasons, needsAmountReview, type DocumentReviewReason, type documentsForReview } from '../lib/documentReview';
import { formatDate, formatRub } from '../lib/format';

type Entry = ReturnType<typeof documentsForReview>[number];
type Group = 'amounts' | 'prices';
const actions: Record<DocumentReviewReason, string> = {
  totals: 'Сверить итог', duplicate: 'Сравнить', pages: 'Сверить страницы', vat: 'Уточнить НДС',
  product: 'Выбрать товар', quantity: 'Сверить строку', lines: 'Добавить позиции',
};

function Reason({ item, onView }: {item: Entry; onView: (id: string) => void}) {
  const { reasons, result, overlap, unlinkedLines, quantityLine: line, quantityUnit: unit, quantityReason, quantityCount } = item;
  const [reason] = reasons;
  if (reason === 'pages') return <PageNotice overlap={overlap} onView={onView} />;
  if (reason === 'totals' && result) return <>
    Сумма строк {formatRub(result.lineCents / 100)}. {result.differenceCents > 0 ? 'Не хватает' : 'Лишняя сумма'} {formatRub(Math.abs(result.differenceCents) / 100)}.
  </>;
  if (reason === 'vat') return <>Строки обозначены «до НДС» и уже дают итог счёта. Проверьте, включён ли налог.</>;
  if (reason === 'duplicate') return <>Возможный повтор. До сверки документ исключён из сравнения цен.</>;
  if (reason === 'lines') return <>Сохранена только общая сумма. Для сравнения цен добавьте товары.</>;
  if (reason === 'product') return <>
    <strong>{unlinkedLines[0].rawName}</strong>{unlinkedLines.length > 1 && ' и ещё ' + (unlinkedLines.length - 1)}
    <div>{unlinkedLines[0].meta?.reviewProduct || 'Не найдено точного совпадения в справочнике'}</div>
  </>;
  if (!line) return null;
  const converted = unit && line.baseQuantity != null && (line.docUnit !== unit || line.docQuantity !== line.baseQuantity);
  return <>
    <strong>{line.rawName}</strong>
    <div className="tabular-nums">В счёте {line.docQuantity?.toLocaleString('ru-RU') ?? '—'} {line.docUnit}
      {converted && <> · Для цены {line.baseQuantity?.toLocaleString('ru-RU')} {unit}</>}
    </div>
    <div>{quantityReason}{quantityCount > 1 && ' · Ещё строк ' + (quantityCount - 1)}</div>
  </>;
}

export function DocumentReviewQueue({
  items, loading, today, onView, onEdit, onCompareDuplicates, onAutoLink, autoLinking = false,
}: {
  items: Entry[];
  loading: boolean;
  today: string;
  onView: (id: string, lineIds?: readonly string[]) => void;
  onCompareDuplicates: () => void;
  onEdit: (expense: Expense, lineId?: string) => void;
  onAutoLink?: (ids: ReadonlySet<string>) => void;
  autoLinking?: boolean;
}) {
  const [selection, select] = useState<Group>();
  const [filter, setFilter] = useState<DocumentReviewReason | 'all'>('all');
  const amounts = items.filter(needsAmountReview);
  const prices = items.filter(item => !needsAmountReview(item));
  const group = selection ?? (amounts.length || !prices.length ? 'amounts' : 'prices');
  const entries = group === 'amounts' ? amounts : prices;
  // Один документ в одной группе. После исправления основной причины будет видна следующая.
  const reasons = documentReviewReasons.filter(([id]) => entries.some(item => item.reasons[0] === id));
  const active = reasons.some(([id]) => id === filter) ? filter : 'all';
  const visible = active === 'all' ? entries : entries.filter(item => item.reasons[0] === active);
  const hasUnlinked = group === 'prices' && visible.some(item => item.reasons[0] === 'product');

  return (
    <section className="card min-w-0" aria-labelledby="document-review-title" aria-busy={loading}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4">
        <h2 id="document-review-title" className="text-lg font-bold">Сверка документов</h2>
        <span className="text-sm text-slate-600">За всё время по {formatDate(today)}</span>
      </header>
      {loading ? <div className="skeleton m-4 h-20" /> : <>
        <div className="flex flex-wrap items-center gap-2 p-4">
          <div className="section-switch grid w-full grid-cols-2 sm:inline-flex sm:w-auto" role="group" aria-label="Что сверить">
            {(['amounts', 'prices'] as const).map(key =>
              <button key={key} type="button" className="section-option" aria-pressed={group === key}
                onClick={() => { select(key); setFilter('all'); }}>
                {key === 'amounts' ? 'Суммы и НДС' : 'Товары и цены'} · {key === 'amounts' ? amounts.length : prices.length}
              </button>)}
          </div>
          {reasons.length > 1 && <select className="field max-w-full sm:!w-auto" aria-label="Причина сверки" value={active}
            onChange={event => setFilter(event.target.value as typeof filter)}>
            <option value="all">Все причины</option>
            {reasons.map(([id,label]) => <option key={id} value={id}>
              {label} · {entries.filter(item => item.reasons[0] === id).length}
            </option>)}
          </select>}
          {hasUnlinked && onAutoLink && (
            <button type="button" className="btn sm:ml-auto" disabled={autoLinking} onClick={() =>
              onAutoLink(new Set(visible.filter(item => item.reasons[0] === 'product').map(item => item.expense.id)))}>
              {autoLinking ? 'Ищем…' : 'Привязать точные совпадения'}
            </button>
          )}
        </div>
        <p role="status" className="px-4 pb-3 text-sm text-slate-600">
          {group === 'amounts'
            ? amounts.length ? 'Сверьте с оригиналом. Исправление может изменить расходы.' : 'Расхождений в суммах и возможных повторов не найдено.'
            : prices.length ? 'Расходы учтены. Эти данные нужны для сравнения цен.' : 'Нет товаров для уточнения.'}
        </p>
        <ul className="divide-y divide-line border-t border-line">
          {visible.map(item => {
            const {expense, unlinkedLines, quantityLine, reasons: [reason]} = item;
            const lineId = reason === 'product' ? unlinkedLines[0]?.id : reason === 'quantity' ? quantityLine?.id : undefined;
            return <li key={expense.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0 wrap-anywhere">
                <p className="font-semibold">{expense.vendor || 'Без контрагента'}</p>
                <p className="mt-0.5 text-sm text-slate-600 tabular-nums">
                  {formatDate(expense.date)}{expense.documentNumber && ' · № ' + expense.documentNumber} · {formatRub(expense.amount)}
                </p>
                <div className={'mt-1.5 text-sm ' + (group === 'amounts' ? 'text-warn' : 'text-slate-700')}>
                  <Reason item={item} onView={onView} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="btn" type="button" onClick={() => onView(expense.id, lineId ? [lineId] : undefined)}>Открыть</button>
                <button className="btn" type="button" onClick={() =>
                  reason === 'duplicate' ? onCompareDuplicates() : onEdit(expense, lineId)}>
                  {actions[reason]}
                </button>
              </div>
            </li>;
          })}
        </ul>
      </>}
    </section>
  );
}
