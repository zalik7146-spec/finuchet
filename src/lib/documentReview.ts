import type { Expense, ExpenseLine, Product } from '../types';
import type { reconcileDocuments } from './reconciliation';
import { validVatRate } from './priceTerms';

import { priceExclusion } from './priceExclusions';
import { corroboratedQuantity, legacyUnitWarning } from './unitCodes';
import { inconsistentPackLineIds, linePriceIssue, outlierPriceLineIds, priceIdentityResolver } from './modelIdentity';
import { unitName } from './packaging';
import { toCents } from './money';
import { pageOverlaps, type PageOverlap } from './pageOverlap';

export const equalTotalWarning = 'При той же сумме у поставщика количество отличается в 1,5 раза или больше. Сверьте количество по оригиналу';

/** Одинаковая сумма не доказывает ошибку. До сверки убираем из аналитики только неподтверждённый скан. */
function equalTotalIssues(lines: ExpenseLine[], products: Product[], expenses: Expense[]) {
  const byId = new Map(expenses.map(doc => [doc.id,doc]));
  const resolve = priceIdentityResolver(lines,products,expenses);
  type Point = { line: ExpenseLine; quantity: number; trusted: boolean; scanned: boolean };
  const groups = new Map<string,Point[]>();
  const flagged = new Set<string>();
  for (const line of lines) {
    const doc = byId.get(line.expenseId);
    if (!doc || line.lineTotal <= 0 || !line.docQuantity || !line.baseQuantity) continue;
    const {key, product, vendorId, unit} = resolve(line,doc);
    if (!vendorId || !product || linePriceIssue(line,product) || unitName(line.docUnit) !== unit) continue;
    const scanned = doc.sourceType === 'image' || doc.sourceType === 'pdf';
    const identity = JSON.stringify([key,vendorId,doc.currency,toCents(line.lineTotal)]);
    const values = groups.get(identity) ?? [];
    values.push({line,quantity:line.docQuantity,scanned,trusted:corroboratedQuantity(line)});
    groups.set(identity,values);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const entry of group) {
      if (!entry.scanned || entry.trusted) continue;
      const conflict = group.some(other => other.line.expenseId !== entry.line.expenseId &&
        (other.trusted || other.scanned || other.line.meta?.confirmed) &&
        Math.max(entry.quantity,other.quantity) >= 1.5 * Math.min(entry.quantity,other.quantity));
      if (conflict) flagged.add(entry.line.id);
    }
  }
  return flagged;
}

export function invoicePriceWarnings(lines: ExpenseLine[], products: Product[], pairs: Array<[Expense, Expense]>, expenses: Expense[] = []) {
  const catalog = new Map(products.map(product => [product.id, product]));
  const docs = new Map(expenses.map(doc => [doc.id, doc]));
  const warnings = new Map<string, { duplicate?: boolean; quantity?: ExpenseLine; unit?: string; reasons?: Map<string, string>; overlap?:PageOverlap }>();
  for (const pair of pairs) {
    for (const doc of pair) warnings.set(doc.id, { duplicate: true });
  }
  const goods = lines.filter(l => !l.meta?.service && !priceExclusion(l, docs.get(l.expenseId)));
  const history = goods.filter(l => !warnings.has(l.expenseId));
  const packIssues = inconsistentPackLineIds(history, products);
  const ready = history.filter(line => !packIssues.has(line.id) && !legacyUnitWarning(line,docs.get(line.expenseId)?.sourceType));
  const totalIssues = equalTotalIssues(ready,products,expenses);
  const outlierIssues = outlierPriceLineIds(ready.filter(line=>!totalIssues.has(line.id)), products, expenses);
  for (const line of goods) {
    const product = catalog.get(line.productId ?? '');
    const issue = linePriceIssue(line, product) || legacyUnitWarning(line, docs.get(line.expenseId)?.sourceType)
      || (packIssues.has(line.id) && 'Разный пересчёт одной фасовки')
      || (totalIssues.has(line.id) && equalTotalWarning)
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
  for (const [id,overlap] of pageOverlaps(lines,expenses)) {
    const warning = warnings.get(id);
    if (warning?.quantity) warning.overlap = overlap;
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
  ['pages', 'Сверить страницы'],
  ['totals', 'Расхождение итогов'],
  ['vat', 'Сверить НДС'],
  ['quantity', 'Цена и количество'],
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
  const netRates = new Map<string, number | null>();
  for (const line of lines) {
    const rate = line.meta?.vatRate;
    const prior = netRates.get(line.expenseId);
    netRates.set(line.expenseId, line.meta?.vat==='net' && validVatRate(rate) && rate>0 &&
      (prior===undefined || prior===rate) ? rate : null);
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
    if (result?.status === 'exact' && netRates.get(expense.id) && ['image','pdf','excel'].includes(expense.sourceType)) reasons.push('vat');
    const warning = warnings.get(expense.id);
    if (warning?.overlap) reasons.unshift('pages');
    if (warning?.quantity) reasons.push('quantity');
    if (warning?.duplicate) reasons.push('duplicate');
    if (result?.status === 'empty' && expense.isPurchase) reasons.push('lines');
    if (unlinkedLines.length) reasons.push('product');
    return reasons.length ? [{ expense, reasons, result, unlinkedLines, overlap:warning?.overlap, quantityLine: warning?.quantity, quantityUnit: warning?.unit,
      quantityReason: warning?.quantity && warning.reasons?.get(warning.quantity.id), quantityCount: warning?.reasons?.size ?? 0 }] : [];
  }).sort((a, b) => priority(a.reasons[0]) - priority(b.reasons[0]) ||
    b.expense.date.localeCompare(a.expense.date) || b.expense.createdAt - a.expense.createdAt);
}
