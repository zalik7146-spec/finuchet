import type { Expense, ExpenseLine, Product } from '../types';
import { invoicePriceWarning, type invoicePriceWarnings } from './documentReview';
import type { invoicePriceReport } from './invoicePrices';
import { comparisonIssue, conflictingProductIds } from './modelIdentity';
import type { PriceImpact } from './prices';
import { reconcileDocuments, unreconciledPriceReason } from './reconciliation';

type EstimateCoverage = Pick<ReturnType<typeof invoicePriceReport>, 'impacts' | 'eligibleIds' | 'exclusions'>;

export function priceCoverage(
  expenses: Expense[],
  lines: ExpenseLine[],
  products: Product[],
  estimate: EstimateCoverage,
  confirmed: PriceImpact[],
  reconciliations = reconcileDocuments(expenses, lines),
  conflicts = conflictingProductIds(lines, products),
  warnings: ReturnType<typeof invoicePriceWarnings> = new Map(),
) {
  const documents = new Map(expenses.map((expense) => [expense.id, expense]));
  const catalog = new Map(products.map((product) => [product.id, product]));
  const estimated = new Set(estimate.impacts.map(({ current }) => current.lineId));
  const compared = new Set(confirmed.flatMap(({ current }) => current.lineIds ?? [current.lineId]));
  return lines.flatMap((line) => {
    const document = documents.get(line.expenseId);
    if (!document) return [];
    const product = catalog.get(line.productId ?? '');
    const reconciliation = reconciliations.get(document.id)?.status !== 'exact' ? unreconciledPriceReason : null;
    const hold = invoicePriceWarning(warnings, document.id, line.id);
    const estimateIssue = reconciliation || hold || (estimate.eligibleIds.has(line.id) ? null : estimate.exclusions.get(line.id) ?? 'Строка не допущена к оценке');
    const confirmedIssue = reconciliation || hold || comparisonIssue(line, product, conflicts, document);
    return [{
      document, line, product, estimateIssue, confirmedIssue,
      estimateCompared: estimated.has(line.id),
      confirmedCompared: compared.has(line.id),
    }];
  });
}

export type PriceCoverageRow = ReturnType<typeof priceCoverage>[number];

export function coverageStatus(issue: string | null, compared: boolean) {
  return issue || (compared ? 'Сопоставлено' : 'Нет более ранней строки с теми же условиями');
}
