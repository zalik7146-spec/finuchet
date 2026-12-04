import type { Expense, ExpenseLine } from '../types';

export function allocateDocuments(expenses: Expense[], lines: ExpenseLine[]) {
  const docs = new Map(expenses.map((e) => [e.id, e]));
  const remaining = new Map(expenses.map((e) => [e.id, Math.round(e.amount * 100)]));
  const rows: Array<{ expense: Expense; name: string; category: string; cents: number }> = [];
  for (const l of lines) {
    const expense = docs.get(l.expenseId);
    if (!expense) continue;
    const cents = Math.round(l.lineTotal * 100);
    remaining.set(expense.id, remaining.get(expense.id)! - cents);
    rows.push({ expense, name: l.rawName, category: l.meta?.category?.trim() || 'Без товарной категории', cents });
  }
  for (const [id, cents] of remaining) {
    const label = cents < 0 ? 'Строки превышают сумму документа' : 'Остаток без детализации';
    if (cents) rows.push({ expense: docs.get(id)!, name: label, category: label, cents });
  }
  return rows;
}
