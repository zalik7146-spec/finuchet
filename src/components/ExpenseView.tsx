import { useState, type ReactNode } from 'react';
import { downloadOriginal, reattachOriginal } from '../lib/originals';
import { inconsistentQuantity, comparisonIssue, conflictingProductIds } from '../lib/modelIdentity';
import type { Expense, ExpenseLine, Product } from '../types';
import { CONFIDENCE_LABEL, SOURCE_LABEL, displayFileName, formatDate, formatRub } from '../lib/format';
import { Modal } from './ui';
import { documentReconciliation, unreconciledPriceReason } from '../lib/reconciliation';
import { DocumentReconciliation } from './DocumentReconciliation';
import { freightLabel, vatLabel } from '../lib/priceTerms';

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
  extra,
  lines,
  products,
}: {
  expense: Expense;
  onClose: () => void;
  extra?: ReactNode;
  lines: ExpenseLine[];
  products: Product[];
}) {
  const [error, setError] = useState('');
  const conflicts = conflictingProductIds(lines, products);
  const documentLines = lines.filter((line) => line.expenseId === e.id);
  const reconciliation = documentReconciliation(e.amount, documentLines.map((line) => line.lineTotal));
  return (
    <Modal title={e.vendor || 'Расход'} subtitle={`Добавлен ${new Date(e.createdAt).toLocaleString('ru-RU')}`} onClose={onClose} width="max-w-lg">
      {e.sourceHash && (
        <button className="link px-5 py-2" onClick={() => downloadOriginal(e.sourceHash!, e.sourceFileName).catch((err) => setError(String(err)))}>
          Скачать оригинал
        </button>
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
      <div className="px-5 py-3 text-sm">
        <h3 className="font-semibold">Позиции и распределение суммы</h3>
        <DocumentReconciliation result={reconciliation} />
        {documentLines.map((l) => {
            const p = products.find((x) => x.id === l.productId);
            return (
              <p key={l.id} className="border-b py-2">
                {l.meta?.recognized && l.meta.recognized.rawName !== l.rawName && (
                  <small>
                    Распознано: {l.meta.recognized.rawName}
                    <br />
                  </small>
                )}
                {l.rawName} · {l.docQuantity} {l.docUnit} · {formatRub(l.lineTotal)}
                {l.meta?.priceName && <small className="block">Для истории: {l.meta.priceName}</small>}
                <br />
                {l.meta?.category || 'Без категории'} · {p?.name || 'Уточнить товар'} · {l.baseQuantity} {p?.unit}
                {p && l.baseQuantity && !inconsistentQuantity(l, p) ? ' · ' + formatRub(l.lineTotal / l.baseQuantity) + '/' + p.unit : ''} ·{' '}
                {reconciliation.status !== 'exact' ? unreconciledPriceReason : (comparisonIssue(l, p, conflicts, e) || 'Сопоставима')} ·{' '}
                {vatLabel(l.meta)} · {freightLabel(l.meta)} ·{' '}
                {l.meta?.finalTotal ? 'итог после скидок проверен' : 'проверьте итог после скидок'}
              </p>
            );
          })}
      </div>
      {extra}
    </Modal>
  );
}
