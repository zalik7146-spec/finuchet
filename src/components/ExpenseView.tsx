import { useState, type ReactNode } from 'react';
import { firstPageHash } from '../lib/invoicePages';
import { downloadOriginal, downloadPage, reattachOriginal } from '../lib/originals';
import { invoicePriceWarning, type invoicePriceWarnings } from '../lib/documentReview';
import { comparisonIssue, conflictingProductIds } from '../lib/modelIdentity';
import { describeError } from '../lib/supabase';
import type { Expense, ExpenseLine, Product } from '../types';
import { CONFIDENCE_LABEL, SOURCE_LABEL, displayFileName, formatDate, formatRub, unitRub } from '../lib/format';
import { Modal } from './ui';
import { documentReconciliation, reconciliationIssue } from '../lib/reconciliation';
import { DocumentReconciliation } from './DocumentReconciliation';
import { vatLabel } from '../lib/priceTerms';
import { PageNotice } from './PageNotice';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,32%)_minmax(0,1fr)] gap-3 border-b border-line px-4 py-2.5 text-sm wrap-anywhere last:border-b-0 sm:px-5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Карточка расхода только для просмотра. Открывается поверх других окон, не трогая их состояние. */
export function ExpenseView({
  expense: e,
  canReadArchive = false,
  highlightIds,
  onClose,
  onEdit,
  extra,
  lines,
  products,
  priceWarnings = new Map(),
  conflicts: scopeConflicts,
}: {
  expense: Expense;
  canReadArchive?: boolean;
  highlightIds?: readonly string[];
  onClose: () => void;
  onEdit?: (expense: Expense) => void;
  extra?: ReactNode;
  lines: ExpenseLine[];
  products: Product[];
  priceWarnings?: ReturnType<typeof invoicePriceWarnings>;
  conflicts?: Set<string>;
}) {
  const [pageError, setPageError] = useState('');
  const [error, setError] = useState('');
  const conflicts = scopeConflicts ?? conflictingProductIds(lines, products);
  const documentLines = lines.filter((line) => line.expenseId === e.id);
  const highlighted = documentLines.filter(line => highlightIds?.includes(line.id));
  const reconciliation = documentReconciliation(e.amount, documentLines.map((line) => line.lineTotal), documentLines);
  const firstPage = firstPageHash(e.sourceHash, documentLines);
  const getPage = (hash: string, page: number) => {
    setPageError('');
    downloadPage(hash, page).catch(err => setPageError('Стр. ' + page + ' · ' + describeError(err)));
  };
  return (
    <Modal title={e.vendor || 'Расход'} subtitle={highlighted.length
      ? [e.documentNumber && '№ ' + e.documentNumber, formatDate(e.date), formatRub(e.amount)].filter(Boolean).join(' · ')
      : `Добавлен ${new Date(e.createdAt).toLocaleString('ru-RU')}`} onClose={onClose} width="max-w-xl">
      {(e.sourceHash || onEdit) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-2.5">
          {onEdit && (
            <button type="button" className="btn" onClick={() => onEdit(e)}>
              Изменить
            </button>
          )}
          {firstPage && e.sourceHash ? <>
            {canReadArchive ? (
              <button type="button" className="btn" onClick={() => getPage(firstPage, 1)}>Скачать стр. 1</button>
            ) : <span className="text-sm text-slate-600">Стр. 1 в архиве у владельца</span>}
            <button type="button" className="btn" onClick={() => getPage(e.sourceHash!, 2)}>Скачать стр. 2</button>
          </> : e.sourceHash && (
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
      {pageError && <p className="px-5 py-2 text-sm" role="alert">{pageError}</p>}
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
        {highlighted.length > 0 && <Row label="Добавлен">{new Date(e.createdAt).toLocaleString('ru-RU')}</Row>}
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
              const marked = highlighted.includes(l);
              const firstMatch = highlighted[0] === l;
              const p = products.find((x) => x.id === l.productId);
              const base = p && l.baseQuantity !== null && l.baseQuantity > 0 ? { quantity: l.baseQuantity, unit: p.unit } : null;
              const sameQuantity = base && base.quantity === l.docQuantity && base.unit === l.docUnit;
              const issue = reconciliationIssue(reconciliation.status) || invoicePriceWarning(priceWarnings, e.id, l.id) || comparisonIssue(l, p, conflicts, e);
              return (
                <li key={l.id} className="document-line rounded-lg border border-line p-3"
                  data-highlighted={marked || undefined} tabIndex={firstMatch ? 0 : undefined}
                  data-dialog-initial-focus={firstMatch || undefined}>
                  {marked && <div className="mb-1 text-sm font-bold text-accent">
                    {highlighted.length === 1 ? 'Выбранная позиция' : `Строка сравнения · ${highlighted.indexOf(l) + 1} из ${highlighted.length}`}
                  </div>}
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <div className="min-w-0 flex-[1_1_10rem] text-base font-semibold wrap-anywhere">{firstPage && <span className="font-normal text-slate-600">Стр. {l.meta?.sourcePage?.index} · </span>}{l.rawName}</div>
                    <div className="text-base font-semibold wrap-anywhere tabular-nums">{formatRub(l.lineTotal)}{reconciliation.settlement && ' без НДС'}</div>
                  </div>
                  {l.meta?.recognized && l.meta.recognized.rawName !== l.rawName && (
                    <div className="mt-0.5 text-xs text-slate-500 wrap-anywhere">Распознано: {l.meta.recognized.rawName}</div>
                  )}
                  {l.meta?.priceName && l.meta.priceName !== l.rawName && (
                    <div className="mt-1 text-sm text-slate-600 wrap-anywhere">Для истории цен · {l.meta.priceName}</div>
                  )}
                  <div className="mt-1 text-sm wrap-anywhere text-slate-600">
                    {l.meta?.category || 'Без товарной категории'}
                    {p ? p.name !== l.rawName && p.name !== l.meta?.priceName && <> · {p.name}</>
                      : l.meta?.service ? ' · Услуга' : ' · Без привязки к справочнику'}
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm tabular-nums wrap-anywhere">
                    {(l.docQuantity !== null || l.docUnit) && !sameQuantity && (
                      <span>В счёте {l.docQuantity?.toLocaleString('ru-RU') ?? '—'} {l.docUnit}</span>
                    )}
                    {base && <>
                      <span>{!sameQuantity && l.docQuantity !== null && '→ '}{base.quantity.toLocaleString('ru-RU')} {base.unit}</span>
                      {!issue && <strong>{unitRub(l.lineTotal / base.quantity)}/{base.unit}</strong>}
                    </>}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px]">
                    <span className="price-status" data-tone={reconciliation.settlement ? undefined : issue ? 'up' : 'down'}>
                      {issue || 'Участвует в ценах'}
                    </span>
                    {!reconciliation.settlement && (l.meta?.vat || l.meta?.vatRate !== undefined) && (
                      <span className="text-slate-600">{vatLabel(l.meta)}</span>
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
