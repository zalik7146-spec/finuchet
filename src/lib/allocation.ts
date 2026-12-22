import { reconcileDocuments } from './reconciliation';
import { categoryByName, uncategorized } from './itemCategories';
import type { Expense, ExpenseLine } from '../types';

export function allocateDocuments(expenses: Expense[], lines: ExpenseLine[]) {
  const docs = new Map(expenses.map((e) => [e.id, e]));
  const remaining = new Map(expenses.map((e) => [e.id, Math.round(e.amount * 100)]));
  const settlements = lines.some(line => line.meta?.settlement) ? reconcileDocuments(expenses, lines) : undefined;
  const rows: Array<{ expense: Expense; name: string; category: string; cents: number }> = [];
  for (const l of lines) {
    const expense = docs.get(l.expenseId);
    if (!expense) continue;
    const settlement = settlements?.get(expense.id)?.settlement;
    const cents = settlement?.payableCents ?? Math.round(l.lineTotal * 100);
    remaining.set(expense.id, remaining.get(expense.id)! - cents);
    rows.push({ expense, name: settlement ? l.rawName + ' · к оплате' : l.rawName, category: l.meta?.category?.trim() || categoryByName(l) || uncategorized, cents });
  }
  for (const [id, cents] of remaining) {
    const label = cents < 0 ? 'Строки превышают сумму документа' : 'Остаток без детализации';
    if (cents) rows.push({ expense: docs.get(id)!, name: label, category: label, cents });
  }
  return rows;
}

export function groupAllocations(rows: ReturnType<typeof allocateDocuments>) {
  const byCategory = new Map<string, { cents: number; rows: typeof rows }>();
  for (const row of rows) {
    const group = byCategory.get(row.category) ?? { cents: 0, rows: [] };
    group.cents += row.cents;
    group.rows.push(row);
    byCategory.set(row.category, group);
  }
  return [...byCategory].sort((a, b) => b[1].cents - a[1].cents || a[0].localeCompare(b[0], 'ru'));
}
