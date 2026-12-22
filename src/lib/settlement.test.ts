import { expect, test } from 'vitest';
import type { ExpenseLine, UtilitySettlement } from '../types';
import { allocateDocuments } from './allocation';
import { documentsForReview } from './documentReview';
import { buildPositionsRows } from './excel';
import { vatGaps } from './priceTerms';
import { documentReconciliation, reconcileDocuments } from './reconciliation';
import { exp } from './test-helpers';

const part: UtilitySettlement = {
  openingCents: 3200, paidCents: 6000, vatCents: 2000, chargedCents: 12000, payableCents: 9200,
};
const bill = exp({ id: 'utility', amount: 92, isPurchase: true, sourceType: 'pdf' });
const line: ExpenseLine = {
  id: 'energy', expenseId: bill.id, lineTotal: 100, position: 0, rawName: 'Электроэнергия',
  docUnit: 'кВт.ч', docQuantity: 15, productId: null, baseQuantity: null,
  meta: { settlement: part, service: true, vat: 'net', category: 'Энергия' },
};

test('коммунальный счёт сверяет обе суммы, в расходы входит только остаток к оплате', () => {
  const checked = reconcileDocuments([bill], [line]);
  expect(checked.get(bill.id)).toMatchObject({
    status: 'settlement', amountCents: 9200, lineCents: 10000, differenceCents: 0, settlement: part,
  });
  expect(allocateDocuments([bill], [line])).toMatchObject([{ cents: 9200, category: 'Энергия' }]);
  expect(documentsForReview([bill], [line], checked)).toEqual([]);
  expect(vatGaps([line], checked).size).toBe(0);
  expect(buildPositionsRows([bill], [line], [])[0].slice(7, 12)).toEqual([100, '', 15, 'кВт.ч', 'Коммунальный счёт · только в расходах']);
  expect(line.meta?.vatRate).toBeUndefined();
});

test('при переплате учитывается знак сальдо', () => {
  const credit = { ...part, openingCents: -2800, paidCents: 0 };
  const draft = { ...line, meta: { ...line.meta, settlement: credit }, notGoods: true };
  expect(documentReconciliation(92, [100], [draft]).status).toBe('settlement');
  expect(documentReconciliation(92, [100], [{...draft, notGoods: false}]).status).toBe('over');
});

test('суммы из устаревшей или неполной расшифровки не скрывают расхождения', () => {
  for (const change of [
    { payableCents: 9199 }, { chargedCents: 12001 }, { vatCents: 1999 }, { openingCents: 3199 },
    { paidCents: -1, openingCents: -2801 }, { paidCents: 5999.5, openingCents: 3199.5 },
    { paidCents: NaN }, { paidCents: undefined }, { openingCents: Number.MAX_SAFE_INTEGER },
  ]) {
    const bad = { ...part, ...change } as UtilitySettlement;
    expect(documentReconciliation(92, [100], [{...line, meta: {...line.meta, settlement: bad}}]).status).toBe('over');
  }
  expect(documentReconciliation(92, [100.01], [line]).status).toBe('over');
  expect(documentReconciliation(91.99, [100], [line]).status).toBe('over');
  expect(documentReconciliation(92, [100, 1], [line, line]).status).toBe('over');
  for (const other of [
    { ...line, meta: { ...line.meta, settlement: undefined } },
    { ...line, meta: { ...line.meta, service: false } },
    { ...line, meta: { ...line.meta, vat: 'gross' as const } },
    { ...line, rawName: 'Ремонт', docUnit: 'шт' },
  ]) {
    const checked = reconcileDocuments([bill], [other]);
    expect(checked.get(bill.id)?.status).toBe('over');
    expect(documentsForReview([bill], [other], checked)[0].reasons).toContain('totals');
    expect(vatGaps([other], checked).size).toBe(1);
  }
});
