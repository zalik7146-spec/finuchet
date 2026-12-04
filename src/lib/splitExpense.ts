import type { Draft } from '../types';
import { amountToInput, parseAmount } from './format';
import { documentReconciliation } from './reconciliation';

export const lineSplitSuffix = '-line-split';

export interface SplitPlan {
  categoryId: string;
  lineKeys: string[];
}

export function splitExpense(draft: Draft, plan: SplitPlan): [Draft, Draft] | null {
  if (draft.id || !draft.categoryId || !plan.categoryId || plan.categoryId === draft.categoryId) return null;
  const amount = parseAmount(draft.amount);
  const lineAmounts = draft.lines.map((line) => parseAmount(line.lineTotal));
  if (!Number.isFinite(amount) || !lineAmounts.every(Number.isFinite)) return null;
  const total = documentReconciliation(amount, lineAmounts);
  if (total.status !== 'exact') return null;

  const selected = new Set(plan.lineKeys);
  const remaining = draft.lines.filter((line) => !selected.has(line.key));
  const moved = draft.lines.filter((line) => selected.has(line.key));
  const movedCents = moved.reduce((sum, line) => sum + Math.round(parseAmount(line.lineTotal) * 100), 0);
  const remainingCents = total.amountCents - movedCents;
  if (movedCents <= 0 || remainingCents <= 0) return null;

  return [
    { ...draft, amount: amountToInput(remainingCents / 100), lines: remaining, isPurchase: draft.isPurchase && remaining.some((line) => !line.notGoods) },
    {
      ...draft,
      key: draft.key + lineSplitSuffix,
      importKey: draft.importKey ? draft.importKey + lineSplitSuffix : undefined,
      amount: amountToInput(movedCents / 100),
      categoryId: plan.categoryId,
      lines: moved,
      isPurchase: draft.isPurchase && moved.some((line) => !line.notGoods),
    },
  ];
}
