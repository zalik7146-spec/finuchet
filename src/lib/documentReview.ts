import type { Expense, ExpenseLine } from '../types';
import type { reconcileDocuments } from './reconciliation';

export const documentReviewReasons = [
  ['totals', 'Расхождение итогов'],
  ['lines', 'Нет позиций покупки'],
  ['product', 'Привязать товар'],
] as const;

export type DocumentReviewReason = (typeof documentReviewReasons)[number][0];

const priority = (reason: DocumentReviewReason) => documentReviewReasons.findIndex(([id]) => id === reason);

export function documentsForReview(
  expenses: Expense[],
  lines: ExpenseLine[],
  reconciliations: ReturnType<typeof reconcileDocuments>,
) {
  const unlinked = new Map<string, ExpenseLine[]>();
  for (const line of lines) {
    if (line.productId || line.meta?.service) continue;
    const items = unlinked.get(line.expenseId) ?? [];
    items.push(line);
    unlinked.set(line.expenseId, items);
  }

  return expenses.flatMap((expense) => {
    const reasons: DocumentReviewReason[] = [];
    const result = reconciliations.get(expense.id);
    const unlinkedLines = unlinked.get(expense.id)?.sort((a, b) => a.position - b.position) ?? [];
    if (result?.status === 'short' || result?.status === 'over') reasons.push('totals');
    if (result?.status === 'empty' && expense.isPurchase) reasons.push('lines');
    if (unlinkedLines.length) reasons.push('product');
    return reasons.length ? [{ expense, reasons, result, unlinkedLines }] : [];
  }).sort((a, b) => priority(a.reasons[0]) - priority(b.reasons[0]) ||
    b.expense.date.localeCompare(a.expense.date) || b.expense.createdAt - a.expense.createdAt);
}
