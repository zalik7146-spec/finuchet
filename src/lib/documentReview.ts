import type { Expense, ExpenseLine, Product } from '../types';
import type { reconcileDocuments } from './reconciliation';

import { inconsistentPackLineIds, inconsistentQuantity, outlierPriceLineIds } from './modelIdentity';

export function invoicePriceWarnings(lines: ExpenseLine[], products: Product[], pairs: Array<[Expense, Expense]>) {
  const catalog = new Map(products.map(product => [product.id, product]));
  const packIssues = inconsistentPackLineIds(lines, products);
  const outlierIssues = outlierPriceLineIds(lines, products);
  const warnings = new Map<string, { duplicate?: boolean; quantity?: ExpenseLine }>();
  for (const pair of pairs) {
    for (const doc of pair) warnings.set(doc.id, { duplicate: true });
  }
  for (const line of lines) {
    if (inconsistentQuantity(line, catalog.get(line.productId ?? '')) || packIssues.has(line.id) || outlierIssues.has(line.id)) {
      warnings.set(line.expenseId, { ...warnings.get(line.expenseId), quantity: line });
    }
  }
  return warnings;
}

export function invoicePriceWarning(warnings: ReturnType<typeof invoicePriceWarnings>, id: string) {
  const warning = warnings.get(id);
  if (warning?.quantity) return 'Сверьте количество в документе';
  return warning?.duplicate ? 'Проверьте возможный дубль' : null;
}

export const documentReviewReasons = [
  ['totals', 'Расхождение итогов'],
  ['quantity', 'Расходится количество'],
  ['duplicate', 'Возможный дубль'],
  ['lines', 'Нет позиций покупки'],
  ['product', 'Привязать товар'],
] as const;

export type DocumentReviewReason = (typeof documentReviewReasons)[number][0];

const priority = (reason: DocumentReviewReason) => documentReviewReasons.findIndex(([id]) => id === reason);

export function documentsForReview(
  expenses: Expense[],
  lines: ExpenseLine[],
  reconciliations: ReturnType<typeof reconcileDocuments>,
  warnings: ReturnType<typeof invoicePriceWarnings> = new Map(),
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
    const warning = warnings.get(expense.id);
    if (warning?.quantity) reasons.push('quantity');
    if (warning?.duplicate) reasons.push('duplicate');
    if (result?.status === 'empty' && expense.isPurchase) reasons.push('lines');
    if (unlinkedLines.length) reasons.push('product');
    return reasons.length ? [{ expense, reasons, result, unlinkedLines, quantityLine: warning?.quantity }] : [];
  }).sort((a, b) => priority(a.reasons[0]) - priority(b.reasons[0]) ||
    b.expense.date.localeCompare(a.expense.date) || b.expense.createdAt - a.expense.createdAt);
}
