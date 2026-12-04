import { expect, test } from 'vitest';
import type { ExpenseLine } from '../types';
import { invoicePriceHistory, invoicePriceReport, priceImpactTimeline } from './invoicePrices';
import { summarizePriceImpacts } from './prices';
import { exp } from './test-helpers';

const row = (expenseId: string, docQuantity: number, lineTotal: number, patch: Partial<ExpenseLine> = {}): ExpenseLine => ({
  id: expenseId, expenseId, position: 0, rawName: 'Мука в/с', productId: null,
  docQuantity, docUnit: 'кг', baseQuantity: null, lineTotal, meta: {}, ...patch,
});
const old = exp({ id: 'old', date: '2026-10-31', vendor: 'Общество с ограниченной ответственностью «Склад»' });
const sameDay = exp({ id: 'same', date: old.date, vendor: 'ООО "Склад"' });
const latest = exp({ id: 'next', date: '2026-11-02', vendor: 'ОАО Склад', vendorInn: '1234567890' });
const current = new Set([latest.id]);

test('старые строки без метаданных и справочника дают сравнение с взвешенной ценой предыдущего дня', () => {
  const before = [row('old', 5, 100), row('same', 15, 450)];
  expect(invoicePriceReport(before, [old, sameDay], current).impacts).toEqual([]);
  const rows = [...before, row('next', 10, 300), row('next', 10, 250, { id: 'down' })];
  const report = invoicePriceReport(rows.reverse(), [latest, sameDay, old], current);
  expect(report.eligibleIds.size).toBe(4);
  expect(report.currentEligibleCount).toBe(2);
  expect(report.impacts.every((impact) => impact.termsUnconfirmed)).toBe(true);
  expect(summarizePriceImpacts(report.impacts)).toEqual({ rise: 25, fall: -25, net: 0, unchanged: 0 });
  expect(report.impacts.map((r) => [r.previous.date, r.previous.unitPrice, r.current.lineId, r.amount, r.baselineRows.length])).toEqual([
    [old.date, 27.5, 'down', -25, 2],
    [old.date, 27.5, 'next', 25, 2],
  ]);
  expect(priceImpactTimeline(report.impacts)).toEqual([{ date: latest.date, rise: 25, fall: -25 }]);
  expect(invoicePriceHistory(report.impacts)).toEqual([
    { date: old.date, unitPrice: 27.5 },
    { date: latest.date, unitPrice: 27.5 },
  ]);
});

test('допущенная строка без базы и сравнение с нулевым влиянием различаются', () => {
  const terms = { vat: 'gross', freight: 'included', finalTotal: true } as const;
  const rows = [row('old', 1, 25, { meta: terms }), row('next', 2, 50, { meta: terms }),
    row('next', 1, 20, { id: 'first', rawName: 'Сахар', meta: terms })];
  const result = invoicePriceReport(rows, [old, latest], current);
  expect(result.currentEligibleCount).toBe(2);
  expect(result.impacts).toHaveLength(1);
  expect(result.impacts[0]).toMatchObject({ amount: 0, termsUnconfirmed: false, baselineRows: [expect.objectContaining({ expenseId: 'old' })] });
  expect(summarizePriceImpacts(result.impacts)).toEqual({ rise: 0, fall: 0, net: 0, unchanged: 1 });
});

test('связь со справочником не смешивает разные размеры, поставщиков и условия', () => {
  const pair = [
    row('old', 1, 10, { productId: 'containers', rawName: 'ЛПЗ 210х148х40Сц', docUnit: 'шт' }),
    row('next', 1, 12, { productId: 'containers', rawName: 'ЛПЗ 187×137×36Бр', docUnit: 'шт' }),
  ];
  expect(invoicePriceReport(pair, [old, latest], current).impacts).toEqual([]);
  for (const patch of [{ docUnit: 'л' }, { meta: { vat: 'gross' } }, { meta: { sku: 'different' } }] as const) {
    expect(invoicePriceReport([row('old', 1, 10), row('next', 1, 12, patch)], [old, latest], current).impacts).toEqual([]);
  }
  expect(invoicePriceReport([row('old', 1, 10), row('next', 1, 12)], [old, { ...latest, vendor: 'Другой' }], current).impacts).toEqual([]);
});

test('неизвестная фасовка, услуги, бесплатные строки и количество ниже точности не создают цен', () => {
  const rows = [
    row('old', 1, 10, { docUnit: 'кор.' }),
    row('old', 1, 10, { id: 'service', meta: { service: true } }),
    row('old', 1, 0, { id: 'free' }),
    row('old', 0.0001, 10, { id: 'tiny' }),
    row('old', 1, Infinity, { id: 'broken' }),
  ];
  expect(invoicePriceReport(rows, [old], new Set([old.id])).eligibleIds.size).toBe(0);
});
