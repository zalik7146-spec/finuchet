import type { Expense, ExpenseLine, UtilitySettlement } from '../types';
import { MAX_AMOUNT_CENTS, toCents } from './money';
import { validVatRate, vatCents as taxOn } from './priceTerms';
import { isUtility } from './priceExclusions';

export const reconciliationLabel = {
  exact: 'Строки сходятся с итогом',
  settlement: 'Остаток к оплате сходится',
  empty: 'Нет детализации',
  short: 'Строки меньше суммы документа',
  over: 'Строки превышают сумму документа',
} as const;

export const unreconciledPriceReason = 'Сверьте сумму строк с итогом документа';

export function reconciliationIssue(status?: keyof typeof reconciliationLabel) {
  if (status === 'exact') return null;
  if (status === 'settlement') return 'Коммунальный счёт · только в расходах';
  return unreconciledPriceReason;
}

type Detail = Pick<ExpenseLine, 'docUnit' | 'rawName' | 'meta'> & { notGoods?: boolean };

/** Сальдо может быть отрицательным. Все компоненты должны быть известны из документа.
 * Проверяем обе суммы при каждом расчёте, в том числе после правки черновика. */
function checkedSettlement(line: Detail, net: number, due: number): UtilitySettlement | undefined {
  const part = line.meta?.settlement;
  if (!part || !(line.notGoods ?? line.meta?.service) || line.meta?.vat !== 'net' || !isUtility(line)) return;
  const { openingCents, paidCents, chargedCents, vatCents, payableCents } = part;
  if (![net, openingCents, paidCents, chargedCents, vatCents, payableCents].every(
    value => Number.isSafeInteger(value) && Math.abs(value) <= MAX_AMOUNT_CENTS,
  )) return;
  if (net <= 0 || due <= 0 || paidCents < 0 || vatCents < 0 || net + vatCents !== chargedCents) return;
  const rate = line.meta.vatRate;
  if (rate !== undefined && (!validVatRate(rate) || taxOn(net, rate) !== vatCents)) return;
  if (chargedCents + openingCents - paidCents !== payableCents || payableCents !== due) return;
  return part;
}

export function documentReconciliation(amount: number, lineAmounts: readonly number[], lines: readonly Detail[] = []) {
  const amountCents = toCents(amount);
  const lineCents = lineAmounts.reduce((sum, value) => sum + toCents(value), 0);
  const settlement = lines.length === 1 && lineAmounts.length === 1
    ? checkedSettlement(lines[0], lineCents, amountCents) : undefined;
  const differenceCents = settlement ? 0 : amountCents - lineCents;
  const status = settlement ? 'settlement' : !lineAmounts.length ? 'empty' :
    differenceCents > 0 ? 'short' : differenceCents < 0 ? 'over' : 'exact';
  return { status, amountCents, lineCents, differenceCents, settlement } as const;
}

export function reconcileDocuments(expenses: Expense[], lines: ExpenseLine[]) {
  const groups = new Map<string, ExpenseLine[]>();
  for (const line of lines) {
    const group = groups.get(line.expenseId) ?? [];
    group.push(line);
    groups.set(line.expenseId, group);
  }
  return new Map(expenses.map(expense => {
    const group = groups.get(expense.id) ?? [];
    return [expense.id, documentReconciliation(expense.amount, group.map(line => line.lineTotal), group)] as const;
  }));
}
