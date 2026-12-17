import { useState } from 'react';
import { PageNotice } from './PageNotice';
import type { Expense } from '../types';
import { documentReviewReasons, type DocumentReviewReason, type documentsForReview } from '../lib/documentReview';
import { formatDate, formatRub, formatSignedRub } from '../lib/format';

export function DocumentReviewQueue({
  items,
  loading,
  today,
  onView,
  onEdit,
  onCompareDuplicates,
  onAutoLink,
  autoLinking = false,
}: {
  items: ReturnType<typeof documentsForReview>;
  loading: boolean;
  today: string;
  onView: (id: string) => void;
  onCompareDuplicates: () => void;
  onEdit: (expense: Expense, lineId?: string) => void;
  onAutoLink?: () => void;
  autoLinking?: boolean;
}) {
  const [selection, setReason] = useState<DocumentReviewReason | 'all'>('all');
  const reason = selection !== 'all' && items.some(item=>item.reasons.includes(selection)) ? selection : 'all';
  const visible = reason === 'all' ? items : items.filter((item) => item.reasons.includes(reason));
  const hasUnlinked = items.some((item) => item.reasons.includes('product'));

  return (
    <section className="card min-w-0" aria-labelledby="document-review-title" aria-busy={loading}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
        <h2 id="document-review-title" className="text-base font-bold">Сверка накладных</h2>
        <div className="flex flex-wrap items-center gap-3">
          {hasUnlinked && onAutoLink && (
            <button type="button" className="btn !h-8 !px-3 !text-xs" disabled={autoLinking} onClick={onAutoLink}>
              {autoLinking ? 'Привязываем…' : 'Автопривязать по справочнику'}
            </button>
          )}
          <p className="text-sm text-slate-600">За всё время по {formatDate(today)}</p>
        </div>
      </header>
      {loading ? <div className="skeleton m-4 h-20" /> : (
        <>
          <div className="section-switch mx-4 mb-3 grid grid-cols-2 flex-wrap sm:inline-flex" role="group" aria-label="Причина проверки">
            <button type="button" className="section-option" aria-pressed={reason === 'all'} onClick={() => setReason('all')}>
              Все · {items.length}
            </button>
            {documentReviewReasons.filter(([id])=>items.some(item=>item.reasons.includes(id))).map(([id, label]) => (
              <button key={id} type="button" className="section-option" aria-pressed={reason === id} onClick={() => setReason(id)}>
                {label}<span className="whitespace-nowrap"> · {items.filter((item) => item.reasons.includes(id)).length}</span>
              </button>
            ))}
          </div>
          {visible.length ? (
            <ul className="divide-y divide-line border-t border-line">
              {visible.map(({ expense, reasons, result, overlap, unlinkedLines, quantityLine, quantityUnit, quantityReason, quantityCount }) => (
                <li key={expense.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="min-w-0">
                    <p className="wrap-anywhere font-semibold">{expense.vendor || 'Без контрагента'}</p>
                    <p className="num wrap-anywhere mt-0.5 text-sm text-slate-600">
                      {formatDate(expense.date)}{expense.documentNumber && ` · № ${expense.documentNumber}`} · {formatRub(expense.amount)}
                    </p>
                    {!overlap && <div className="mt-2 flex flex-wrap gap-1">
                      {documentReviewReasons.filter(([id]) => reasons.includes(id)).map(([id, label]) => (
                        <span key={id} className="price-status" data-tone="up">
                          {label}{id === 'product' && ` · ${unlinkedLines.length}`}
                        </span>
                      ))}
                    </div>}
                    <PageNotice overlap={overlap} onView={onView} />
                    {reasons.includes('vat') && <p className="mt-1 text-sm text-slate-600">
                      Строки отмечены «до НДС», но уже дают итог счёта. Сверьте налог под таблицей.
                    </p>}
                    {quantityLine && <p className="mt-1 text-sm text-warn">
                      {quantityLine.rawName} · {quantityReason}
                      <br />В документе {quantityLine.docQuantity ?? '—'} {quantityLine.docUnit}
                      {quantityUnit && quantityLine.baseQuantity != null && (quantityLine.docUnit !== quantityUnit || quantityLine.docQuantity !== quantityLine.baseQuantity)
                        && <> · Для сравнения {quantityLine.baseQuantity} {quantityUnit}</>}
                      {quantityCount > 1 && <> · Ещё строк для сверки {quantityCount - 1}</>}
                    </p>}
                    {reasons.includes('duplicate') && <p className="mt-1 text-sm text-slate-600">До сверки накладная не участвует в сравнении цен.</p>}
                    {reasons.includes('duplicate') && <button className="link min-h-10" onClick={onCompareDuplicates}>Открыть дубли в реестре</button>}
                    {result && reasons.includes('totals') && (
                      <p className="num mt-1 text-sm text-slate-600">
                        Сумма строк {formatRub(result.lineCents / 100)} · разница {formatSignedRub(result.differenceCents / 100)}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className="btn" type="button" onClick={() => onView(expense.id)}>Просмотр</button>
                    <button className="btn btn-primary" type="button" onClick={() => onEdit(expense,
                      reason === 'product' || reasons[0] === 'product' ? unlinkedLines[0]?.id : quantityLine?.id)}>
                      Исправить
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="border-t border-line p-4 text-sm text-slate-600" role="status">
            {reason === 'all' ? 'Нет документов, требующих проверки.' : 'Документов с этой причиной нет.'}
          </p>}
        </>
      )}
    </section>
  );
}
