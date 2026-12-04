import type { Expense, ExpenseLine } from '../types';

export const reconciliationLabel = {
  exact: 'Строки сходятся с итогом',
  empty: 'Нет детализации',
  short: 'Строки меньше суммы документа',
  over: 'Строки превышают сумму документа',
} as const;

export const unreconciledPriceReason = 'Сверьте сумму строк с итогом документа';

export function documentReconciliation(amount: number, lineAmounts: readonly number[]) {
  const amountCents = Math.round(amount * 100);
  const lineCents = lineAmounts.reduce((sum, value) => sum + Math.round(value * 100), 0);
  const differenceCents = amountCents - lineCents;
  const status = !lineAmounts.length ? 'empty' : differenceCents > 0 ? 'short' : differenceCents < 0 ? 'over' : 'exact';
  return { status, amountCents, lineCents, differenceCents } as const;
}

export function reconcileDocuments(expenses: Expense[], lines: ExpenseLine[]) {
  const totals = new Map<string, number[]>();
  for (const line of lines) {
    const amounts = totals.get(line.expenseId) ?? [];
    amounts.push(line.lineTotal);
    totals.set(line.expenseId, amounts);
  }
  return new Map(expenses.map((expense) => [expense.id, documentReconciliation(expense.amount, totals.get(expense.id) ?? [])]));
}
