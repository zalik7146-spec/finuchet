import type { Expense, ExpenseLine, Product } from '../types';
import type { reconcileDocuments } from './reconciliation';

import { priceExclusion } from './priceExclusions';
import { legacyUnitWarning } from './unitCodes';
import { inconsistentPackLineIds, linePriceIssue, outlierPriceLineIds } from './modelIdentity';

export function invoicePriceWarnings(lines: ExpenseLine[], products: Product[], pairs: Array<[Expense, Expense]>, expenses: Expense[] = []) {
  const catalog = new Map(products.map(product => [product.id, product]));
  const docs = new Map(expenses.map(doc => [doc.id, doc]));
  const warnings = new Map<string, { duplicate?: boolean; quantity?: ExpenseLine; unit?: string; reasons?: Map<string, string> }>();
  for (const pair of pairs) {
    for (const doc of pair) warnings.set(doc.id, { duplicate: true });
  }
  const goods = lines.filter(l => !l.meta?.service && !priceExclusion(l, docs.get(l.expenseId)));
  const history = goods.filter(l => !warnings.has(l.expenseId));
  const packIssues = inconsistentPackLineIds(history, products);
  const outlierIssues = outlierPriceLineIds(history.filter(line => !packIssues.has(line.id)), products, expenses);
  for (const line of goods) {
    const product = catalog.get(line.productId ?? '');
    const issue = linePriceIssue(line, product) || legacyUnitWarning(line, docs.get(line.expenseId)?.sourceType)
      || (packIssues.has(line.id) && 'Разный пересчёт одной фасовки')
      || (outlierIssues.has(line.id) && 'Цена отличается в 10 раз или больше');
    if (!issue) continue;
    const warning = warnings.get(line.expenseId) ?? {};
    (warning.reasons ??= new Map()).set(line.id, issue);
    if (!warning.quantity || warning.quantity.position > line.position) {
      warning.quantity = line;
      warning.unit = product?.unit;
    }
    warnings.set(line.expenseId, warning);
  }
  return warnings;
}

export function invoicePriceWarning(warnings: ReturnType<typeof invoicePriceWarnings>, id: string, lineId?: string) {
  const warning = warnings.get(id);
  if (warning?.duplicate) return 'Проверьте возможный дубль';
  if (!warning?.quantity) return null;
  if (lineId && warning.reasons) return warning.reasons.get(lineId) ?? null;
  return 'Сверьте количество в документе';
}

export const documentReviewReasons = [
  ['totals', 'Расхождение итогов'],
  ['quantity', 'Проверить цену и количество'],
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
  const docs = new Map(expenses.map(doc => [doc.id, doc]));
  const unlinked = new Map<string, ExpenseLine[]>();
  for (const line of lines) {
    if (line.productId || line.meta?.service || priceExclusion(line, docs.get(line.expenseId))) continue;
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
    return reasons.length ? [{ expense, reasons, result, unlinkedLines, quantityLine: warning?.quantity, quantityUnit: warning?.unit,
      quantityReason: warning?.quantity && warning.reasons?.get(warning.quantity.id), quantityCount: warning?.reasons?.size ?? 0 }] : [];
  }).sort((a, b) => priority(a.reasons[0]) - priority(b.reasons[0]) ||
    b.expense.date.localeCompare(a.expense.date) || b.expense.createdAt - a.expense.createdAt);
}
