import { useMemo, useState } from 'react';
import type { Expense, ExpenseLine, Product } from '../types';
import { awaitingReceipt, round2 } from '../lib/filters';
import { formatDate, formatRub } from '../lib/format';
import { ExpenseView } from './ExpenseView';

const LONG_WAIT_DAYS = 14;

const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

/** Раздел «Закупки»: что оплачено или заказано, но ещё не пришло. */
export function Purchases({
  expenses,
  lines,
  products,
  today,
  onReceived,
}: {
  expenses: Expense[];
  lines: ExpenseLine[];
  products: Product[];
  today?: string;
  onReceived: (e: Expense) => void;
}) {
  const waiting = useMemo(() => awaitingReceipt(expenses, today), [expenses, today]);
  const total = round2(waiting.reduce((s, w) => s + w.expense.amount, 0));
  const [viewing, setViewing] = useState<Expense | null>(null);

  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-base font-bold">Ожидают получения</h2>
        <span className="num text-xs text-slate-600">
          {waiting.length} {plural(waiting.length, 'покупка', 'покупки', 'покупок')} · {formatRub(total)}
        </span>
      </header>

      {waiting.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-slate-600">
          Нет покупок, ожидающих получения.
        </div>
      ) : (
        <ul>
          {waiting.map(({ expense: e, waitingDays }) => (
            <li key={e.id} className="receipt-row border-b border-line text-sm last:border-b-0">
              <div className="min-w-0">
                <button className="link max-w-full wrap-anywhere text-left font-semibold" onClick={() => setViewing(e)}>{e.vendor || 'Без контрагента'}</button>
                <p className="wrap-anywhere text-[13px] text-slate-600">{formatDate(e.date)}{e.description && ` · ${e.description}`}</p>
              </div>
              <span className="font-semibold tabular-nums">{formatRub(e.amount)}</span>
              <span
                className={`text-[13px] ${waitingDays > LONG_WAIT_DAYS ? 'font-semibold text-warn' : 'text-slate-600'}`}
              >
                ждём {waitingDays} {plural(waitingDays, 'день', 'дня', 'дней')}
              </span>
              <button className="btn justify-self-end" onClick={() => onReceived(e)}>
                Отметить полученным
              </button>
            </li>
          ))}
        </ul>
      )}
      {viewing && <ExpenseView lines={lines} products={products} expense={viewing} onClose={() => setViewing(null)} />}
    </section>
  );
}
