import { useCallback, useEffect, useState } from 'react';
import type { DataStore, Expense, LedgerAuditEntry } from '../types';
import { formatDate, formatRub } from '../lib/format';
import { describeError } from '../lib/supabase';

const operationLabels: Record<string, string> = {
  insert: 'Добавлено', update: 'Изменено', delete: 'Удалено', archive: 'В архиве', restore: 'Восстановлено',
};
const entityLabels: Record<string, string> = {
  expenses: 'Документ', expense_items: 'Позиция', members: 'Участник', products: 'Товар', categories: 'Направление',
};

export function LedgerArchive({ store, cloud }: { store: DataStore; cloud: boolean }) {
  const [page, setPage] = useState(0);
  const [records, setRecords] = useState<Expense[] | null>(null);
  const [audit, setAudit] = useState<LedgerAuditEntry[]>([]);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setRecords(null);
    setError('');
    void Promise.all([store.listArchivedExpenses(page), store.listLedgerAudit()]).then(([documents, entries]) => {
      if (!active) return;
      setRecords(documents);
      setAudit(entries);
    }).catch((failure) => {
      if (active) setError(describeError(failure));
    });
    return () => { active = false; };
  }, [store, page, revision]);

  const restore = useCallback(async (expense: Expense) => {
    setRestoring(expense.id);
    setError('');
    try {
      await store.setExpenseArchived(expense.id, false);
      setRevision((n) => n + 1);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setRestoring('');
    }
  }, [store]);

  return <>
    <section className="card space-y-3 p-4">
      <h2 className="text-base font-bold">Документы в архиве</h2>
      {error && <p role="alert" className="text-sm text-bad">{error} <button className="link" onClick={() => setRevision((n) => n + 1)}>Повторить</button></p>}
      {records === null && !error && <p role="status" className="text-sm text-slate-600">Загрузка архива…</p>}
      {records?.length === 0 && <p className="text-sm text-slate-600">{page ? 'На этой странице нет документов.' : 'Архив пуст.'}</p>}
      {!!records?.length && <ul className="divide-y divide-line">
        {records.map((expense) => <li key={expense.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
          <div className="min-w-0 wrap-anywhere">
            <p className="font-semibold">{expense.vendor}{expense.documentNumber && ` · № ${expense.documentNumber}`}</p>
            <p className="text-slate-600">{formatDate(expense.date)} · {formatRub(expense.amount)}</p>
          </div>
          <button className="btn" disabled={!!restoring} onClick={() => void restore(expense)}>
            {restoring === expense.id ? 'Восстановление…' : 'Восстановить'}
          </button>
        </li>)}
      </ul>}
      {(page > 0 || records?.length === 25) && <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={!page} onClick={() => setPage((p) => p - 1)}>Назад</button>
        <button className="btn" disabled={records?.length !== 25} onClick={() => setPage((p) => p + 1)}>Далее</button>
      </div>}
    </section>
    {cloud && <details className="card space-y-3 p-4">
      <summary className="cursor-pointer font-semibold">Последние 30 изменений реестра</summary>
      {audit.length === 0 ? <p className="text-sm text-slate-600">Записей пока нет.</p> : <ul className="divide-y divide-line">
        {audit.map((entry) => <li key={entry.id} className="py-2 text-sm">
          <details>
            <summary className="cursor-pointer">
              {operationLabels[entry.operation] ?? entry.operation} · {entityLabels[entry.entity] ?? entry.entity} ·{' '}
              {new Date(entry.at).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })}
              {entry.actor_email ? ` · ${entry.actor_email}` : ''}
            </summary>
            <p className="mt-1 break-all text-slate-600">Запись {entry.row_key}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><p>До</p><pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(entry.before_data, null, 2)}</pre></div>
              <div><p>После</p><pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(entry.after_data, null, 2)}</pre></div>
            </div>
          </details>
        </li>)}
      </ul>}
    </details>}
  </>;
}
