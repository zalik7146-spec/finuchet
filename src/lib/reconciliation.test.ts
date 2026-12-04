import { expect, test } from 'vitest';
import { allocateDocuments } from './allocation';
import { documentReconciliation, reconcileDocuments } from './reconciliation';
import { exp } from './test-helpers';
import type { ExpenseLine } from '../types';

const line = (expenseId: string, lineTotal: number): ExpenseLine => ({
  id: String(lineTotal), expenseId, lineTotal, position: 0, rawName: 'Товар',
  productId: null, docQuantity: null, docUnit: '', baseQuantity: null,
});

test('режимы сверки и округление до копеек', () => {
  expect(documentReconciliation(100, []).status).toBe('empty');
  expect(documentReconciliation(0.3, [0.1, 0.2])).toMatchObject({ status: 'exact', differenceCents: 0 });
  expect(documentReconciliation(651.87, [534.32])).toMatchObject({ status: 'short', differenceCents: 11755 });
  expect(documentReconciliation(110600, [110600, 241332])).toMatchObject({ status: 'over', differenceCents: -24133200 });
});

test('сверка по ID, включая документы с одинаковым номером', () => {
  const expenses = [exp({ id: 'a', amount: 110600, documentNumber: '123' }), exp({ id: 'b', amount: 200, documentNumber: '123' })];
  const lines = [line('a', 110600), line('a', 241332), line('b', 200), line('other', 100)];
  const reconciliations = reconcileDocuments(expenses, lines);
  expect([...reconciliations].filter(([, result]) => result.status === 'exact').map(([id]) => id)).toEqual(['b']);
  const rows = allocateDocuments(expenses, lines);
  expect(rows.find((row) => row.cents < 0)).toMatchObject({ category: 'Строки превышают сумму документа', cents: -24133200 });
  expect(rows.reduce((sum, row) => sum + row.cents, 0)).toBe(11080000);
});
