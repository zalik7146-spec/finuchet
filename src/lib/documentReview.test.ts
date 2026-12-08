import { expect, test } from 'vitest';
import type { ExpenseLine } from '../types';
import { documentsForReview } from './documentReview';
import { reconcileDocuments } from './reconciliation';
import { exp } from './test-helpers';

const line = (expenseId: string, patch: Partial<ExpenseLine> = {}): ExpenseLine => ({
  id: expenseId, expenseId, position: 0, rawName: 'Товар',
  lineTotal: 50, productId: 'item', docQuantity: 1, docUnit: 'кг', baseQuantity: 1, ...patch,
});

test('очередь включает документ один раз, даже если у него несколько причин', () => {
  const expenses = [
    exp({ id: 'needs-product', amount: 50 }),
    exp({ id: 'no-lines', amount: 10, isPurchase: true }),
    exp({ id: 'under', amount: 120 }),
    exp({ id: 'over', amount: 25 }),
    exp({ id: 'payment', amount: 100, isPurchase: false }),
    exp({ id: 'service', amount: 50 }),
    exp({ id: 'linked', amount: 50 }),
  ];
  const lines = [
    line('under', { productId: null, id: 'line-2', position: 2 }),
    line('under', { productId: null, id: 'line-1', position: 1 }),
    line('over'), line('needs-product', { productId: null }),
    line('service', { productId: null, meta: { service: true } }),
    line('linked'),
    line('not-in-list', { productId: null }),
  ];
  const items = documentsForReview(expenses, lines, reconcileDocuments(expenses, lines));
  expect(items.map(({ expense, reasons }) => [expense.id, reasons])).toEqual([
    ['under', ['totals', 'product']],
    ['over', ['totals']],
    ['no-lines', ['lines']],
    ['needs-product', ['product']],
  ]);
  expect(items[0].result?.differenceCents).toBe(2000);
  expect(items[0].unlinkedLines.map(({ id }) => id)).toEqual(['line-1', 'line-2']);
  expect(items[1].result?.differenceCents).toBe(-2500);
});

test('после исправления суммы и привязки документ уходит из очереди', () => {
  const expenses = [exp({ id: 'fixed', amount: 50 })];
  const lines = [line('fixed')];
  expect(documentsForReview(expenses, lines, reconcileDocuments(expenses, lines))).toEqual([]);
});
