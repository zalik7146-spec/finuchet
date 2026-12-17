import { useState, type ReactNode } from 'react';
import { downloadOriginal, reattachOriginal } from '../lib/originals';
import { invoicePriceWarning, type invoicePriceWarnings } from '../lib/documentReview';
import { comparisonIssue, conflictingProductIds } from '../lib/modelIdentity';
import { describeError } from '../lib/supabase';
import type { Expense, ExpenseLine, Product } from '../types';
import { CONFIDENCE_LABEL, SOURCE_LABEL, displayFileName, formatDate, formatRub } from '../lib/format';
import { Modal } from './ui';
import { documentReconciliation, unreconciledPriceReason } from '../lib/reconciliation';
import { DocumentReconciliation } from './DocumentReconciliation';
import { vatLabel } from '../lib/priceTerms';
import { PageNotice } from './PageNotice';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 border-b border-line px-5 py-2.5 text-sm last:border-b-0">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Карточка расхода только для просмотра. Открывается поверх других окон, не трогая их состояние. */
export function ExpenseView({
  expense: e,
  onClose,
  onEdit,
  extra,
  lines,
  products,
  priceWarnings = new Map(),
  conflicts: scopeConflicts,
}: {
  expense: Expense;
  onClose: () => void;
  onEdit?: (expense: Expense) => void;
  extra?: ReactNode;
  lines: ExpenseLine[];
  products: Product[];
  priceWarnings?: ReturnType<typeof invoicePriceWarnings>;
  conflicts?: Set<string>;
}) {
  const [error, setError] = useState('');
  const conflicts = scopeConflicts ?? conflictingProductIds(lines, products);
  const documentLines = lines.filter((line) => line.expenseId === e.id);
  const reconciliation = documentReconciliation(e.amount, documentLines.map((line) => line.lineTotal));
  return (
    <Modal title={e.vendor || 'Расход'} subtitle={`Добавлен ${new Date(e.createdAt).toLocaleString('ru-RU')}`} onClose={onClose} width="max-w-lg">
      {(e.sourceHash || onEdit) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-2.5">
          {onEdit && (
            <button type="button" className="btn" onClick={() => onEdit(e)}>
              Изменить
            </button>
          )}
          {e.sourceHash && (
            <button
              type="button"
              className="btn"
              onClick={() => downloadOriginal(e.sourceHash!, e.sourceFileName).catch((err) => setError(describeError(err)))}
            >
              Скачать оригинал
            </button>
          )}
        </div>
      )}
      {error && <div className="space-y-2 px-5 pb-3 text-sm">
        <p role="alert">{error}</p>
        {e.sourceHash && <label className="block">
          Прикрепить исходный файл заново
          <input type="file" className="block max-w-full" onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            try {
              await reattachOriginal(e.sourceHash!, file);
              setError('');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Не удалось сохранить исходный файл.');
            }
          }} />
        </label>}
      </div>}
      <dl>
        <Row label="ИНН поставщика">{e.vendorInn || 'Требует сверки'}</Row>
        <Row label="Сумма">
          <span className="num font-semibold">{formatRub(e.amount)}</span>
        </Row>
        <Row label="Дата документа">
          <span className="num">{formatDate(e.date)}</span>
        </Row>
        <Row label="№ документа">{e.documentNumber ? <span className="num">{e.documentNumber}</span> : '—'}</Row>
        <Row label="Направление">{e.categoryName}</Row>
        <Row label="Назначение">{e.description || '—'}</Row>
        <Row label="Источник">
          {SOURCE_LABEL[e.sourceType]}
          {displayFileName(e.sourceFileName) && ` · ${displayFileName(e.sourceFileName)}`}
          {e.sourceType !== 'manual' && ` · уверенность распознавания: ${CONFIDENCE_LABEL[e.aiConfidence]}`}
        </Row>
      </dl>
      <div className="border-t border-line px-5 py-4 text-sm">
        <h3 className="font-semibold">Позиции и распределение суммы</h3>
        <DocumentReconciliation result={reconciliation} />
        <PageNotice overlap={priceWarnings.get(e.id)?.overlap} />
        {documentLines.length === 0 ? (
          <p className="mt-2 text-slate-500">В документе нет отдельных позиций.</p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {documentLines.map((l) => {
              const p = products.find((x) => x.id === l.productId);
              const issue = reconciliation.status !== 'exact' ? unreconciledPriceReason : invoicePriceWarning(priceWarnings, e.id, l.id) || comparisonIssue(l, p, conflicts, e);
              return (
                <li key={l.id} className="rounded-lg border border-line p-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0 font-semibold wrap-anywhere">{l.rawName}</div>
                    <div className="num shrink-0 font-semibold">{formatRub(l.lineTotal)}</div>
                  </div>
                  {l.meta?.recognized && l.meta.recognized.rawName !== l.rawName && (
                    <div className="mt-0.5 text-xs text-slate-500 wrap-anywhere">Распознано: {l.meta.recognized.rawName}</div>
                  )}
                  {l.meta?.priceName && (
                    <div className="mt-0.5 text-xs text-slate-600 wrap-anywhere">Для истории цен: {l.meta.priceName}</div>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                    <span>{l.meta?.category || 'Без товарной категории'}</span>
                    <span>·</span>
                    <span className="font-medium text-ink">{p?.name || (l.meta?.service ? 'Услуга / не товар' : 'Товар не указан')}</span>
                    {(l.docQuantity !== null || l.docUnit) && (
                      <>
                        <span>·</span>
                        <span className="num">в счёте: {l.docQuantity ?? '—'} {l.docUnit}</span>
                      </>
                    )}
                    {p && l.baseQuantity !== null && l.baseQuantity > 0 && (
                      <>
                        <span>·</span>
                        <span className="num">
                          {l.baseQuantity} {p.unit}
                          {!issue ? ` (${formatRub(l.lineTotal / l.baseQuantity)}/${p.unit})` : ''}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="price-status" data-tone={issue ? 'up' : 'down'}>
                      {issue || 'Участвует в ценах'}
                    </span>
                    {(l.meta?.vat || l.meta?.vatRate !== undefined) && (
                      <span className="text-slate-500">{vatLabel(l.meta)}</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {extra}
    </Modal>
  );
}
