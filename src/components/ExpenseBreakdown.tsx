import { useMemo, useState } from 'react';
import { documentsByBucket, sumAmounts, totalsByCategory } from '../lib/filters';
import { formatBucket, formatDate, formatRub } from '../lib/format';
import type { Category, Expense } from '../types';
import { IconChevronDown } from './icons';
import { Modal } from './ui';

export function ExpenseBreakdown({ expenses, categories, initial, granularity, onOpen, onClose }: {
  expenses: Expense[];
  categories: Category[];
  initial: string;
  granularity: 'day' | 'month';
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const groups = useMemo(() => documentsByBucket(expenses, granularity), [expenses, granularity]);
  const [key, setKey] = useState(initial);
  const documents = groups.get(key);
  const byDay = granularity === 'day';
  const date = byDay ? formatDate : formatBucket;
  const list = documents ?? expenses;
  const totals = documents ? totalsByCategory(documents, categories) : [];
  return <Modal key={key} title={documents ? 'Расходы · ' + date(key) : byDay ? 'Расходы по дням' : 'Расходы по месяцам'}
    subtitle={formatRub(sumAmounts(list)) + ' · Документов ' + list.length} onClose={onClose} width="max-w-xl">
    <div className="spend-list">
      {documents ? <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-1 text-sm">
          <button type="button" className="link min-h-11" onClick={() => setKey('')}>
            ← {byDay ? 'Все дни' : 'Все месяцы'}
          </button>
          {totals.length > 1 && <details className="min-w-0 flex-auto">
            <summary className="cursor-pointer py-3 text-right font-semibold text-accent">По направлениям</summary>
            {totals.map(c => <div key={c.id} className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="wrap-anywhere"><span className="mr-2 inline-block size-2 rounded-sm" style={{background:c.color}} />{c.name}</span>
              <strong>{formatRub(c.total)}</strong>
            </div>)}
          </details>}
        </div>
        {documents.map(doc =>
          <button key={doc.id} type="button" className="spend-row" onClick={() => onOpen(doc.id)}>
            <span className="min-w-0 wrap-anywhere">
              <strong>{doc.vendor || 'Без контрагента'}</strong>
              <small>{[doc.documentNumber && '№ ' + doc.documentNumber, !byDay && formatDate(doc.date), doc.categoryName].filter(Boolean).join(' · ')}</small>
            </span>
            <strong className="spend-amount">{formatRub(doc.amount)} <IconChevronDown className="-rotate-90" /></strong>
          </button>)}
      </> : [...groups].sort(([a],[b]) => b.localeCompare(a)).map(([id, docs]) =>
        <button key={id} type="button" className="spend-row" onClick={() => setKey(id)}>
          <span><strong>{date(id)}</strong><small>Документов · {docs.length}</small></span>
          <strong className="spend-amount">{formatRub(sumAmounts(docs))} <IconChevronDown className="-rotate-90" /></strong>
        </button>)}
    </div>
  </Modal>;
}
