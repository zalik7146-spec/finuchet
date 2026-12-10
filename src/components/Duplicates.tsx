import { useEffect, useState } from 'react';
import type { Expense } from '../types';
import { formatDate, formatRub } from '../lib/format';

/** Список подозрительных пар над реестром: открыть, удалить одну из записей или отметить «Не дубль». */
export function Duplicates({
  pairs,
  forceOpen,
  onView,
  onDelete,
  onDismiss,
}: {
  pairs: Array<[Expense, Expense]>;
  forceOpen?: number;
  onView: (id: string) => void;
  onDelete?: (e: Expense) => void;
  onDismiss: (a: Expense, b: Expense) => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  if (!pairs.length) return null;

  const line = (e: Expense) => (
    <div className="min-w-0 rounded-lg border border-line p-3 text-sm">
      <p className="wrap-anywhere font-semibold">{e.vendor || 'Без контрагента'}</p>
      <p className="num wrap-anywhere mt-1 text-slate-600">
        {formatDate(e.date)}{e.documentNumber && ` · № ${e.documentNumber}`}
      </p>
      <p className="num mt-1 font-semibold">{formatRub(e.amount)}</p>
      <p className="mt-1 text-slate-600">Добавлен {new Date(e.createdAt).toLocaleDateString('ru-RU')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" onClick={() => onView(e.id)}>
          Открыть
        </button>
        {onDelete && <button className="link min-h-10 px-2" onClick={() => onDelete(e)}>В архив</button>}
      </div>
    </div>
  );

  return (
    <section className="card overflow-hidden">
      <button
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="text-sm">
          <span className="font-bold text-warn">Возможные дубли: {pairs.length}</span>
          <span className="text-slate-500"> · одинаковый номер документа или одинаковые контрагент, сумма и дата</span>
        </span>
        <span className="link shrink-0">{open ? 'Свернуть' : 'Проверить'}</span>
      </button>
      {open && (
        <ul>
          {pairs.map(([a, b]) => (
            <li key={`${a.id}|${b.id}`} className="border-t border-line px-4 py-3">
              <div className="grid gap-2 sm:grid-cols-2">
                {line(a)}
                {line(b)}
              </div>
              <div className="pt-1">
                <button className="link min-h-10" onClick={() => onDismiss(a, b)}>
                  Не дубль — больше не показывать
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
