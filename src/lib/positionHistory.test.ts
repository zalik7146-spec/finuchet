import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { exp } from './test-helpers';
import { positionHistories } from './positionHistory';

const docs = [
  exp({ id: 'a', date: '2026-09-01' }),
  exp({ id: 'b', date: '2026-11-03', createdAt: 3, vendor: 'Другой' }),
  exp({ id: 'c', date: '2026-11-03', createdAt: 4 }),
  exp({ id: 'd', date: '2026-11-04' }),
];
const line = (expenseId: string, quantity: number | null, lineTotal: number, patch: Partial<ExpenseLine> = {}): ExpenseLine => ({
  id: expenseId, expenseId, rawName: 'Огурцы', docUnit: 'кг', docQuantity: quantity, lineTotal,
  productId: null, baseQuantity: null, position: 0, ...patch,
});

test('each document is a point, including the same day, weighted duplicate rows, zero change and latest first', () => {
  const rows = [line('a', 2, 100), line('a', 8, 500), line('b', 1, 90), line('c', 10, 900), line('d', 2, 45),
    line('d', 1, 10, { rawName: 'Алыча' })];
  const [first, series] = positionHistories(rows.reverse(), [...docs].reverse(), []);
  expect(first.name).toBe('Алыча');
  expect(series.history.map(p => [p.doc.id, p.price, p.delta, p.percent])).toEqual([
    ['a', 60, null, null], ['b', 90, 30, 50], ['c', 90, 0, 0], ['d', 22.5, -67.5, -75],
  ]);
  const edited = positionHistories(rows.filter(l => l.expenseId !== 'c'), docs, [])[1];
  expect(edited.history.map(p => p.doc.id)).toEqual(['a', 'b', 'd']);
});

test('services in legacy invoices connect to explicit service units, with incomplete documents excluded', () => {
  const patch = { rawName: 'Доставка', docUnit: 'рейс' };
  const rows = [line('a', 2, 7000, patch), line('b', 1, 9999, patch), line('b', null, 1000, patch),
    line('c', 3, 9000, { ...patch, docUnit: 'рейса', meta: { service: true } }),
    line('d', 1, 6000, { ...patch, docUnit: 'ч' })];
  const [hours, trips] = positionHistories(rows, docs, []);
  expect(hours.unit).toBe('ч');
  expect(trips.history.map(p => [p.doc.id, p.price, p.delta])).toEqual([['a', 3500, null], ['c', 3000, -500]]);
});

test('unknown packs, incompatible units and commercial terms do not create a change', () => {
  const rows = [line('a', 10, 100), line('b', 1, 30, { docUnit: 'кор.' }), line('b', 2, 40, { docUnit: 'шт' }),
    line('c', 1, 200, { meta: { vat: 'net' } }), line('d', 0, 200), line('d', 1, 0, {rawName:'Пустая'})];
  const series = positionHistories(rows, docs, []);
  expect(series).toHaveLength(3);
  expect(series.every(s => s.history.length === 1 && s.history[0].percent === null)).toBe(true);
});

test('confirmed packages converted into base units compare with the same catalogue position in kilograms', () => {
  const p: Product = { id: 'p', name: 'Огурцы', aliases: [], unit: 'кг', createdAt: 0 };
  const meta = { confirmed: true, vat: 'gross', freight: 'included', finalTotal: true } as const;
  const series = positionHistories([line('a', 2, 300, { productId: 'p', baseQuantity: 10, docUnit: 'кор', meta: { ...meta, factor: 5 } }),
    line('b', 5, 120, { meta: { vat: 'gross', freight: 'included' } })], docs, [p]);
  expect(series).toHaveLength(1);
  expect(series[0].history[1]).toMatchObject({ price: 24, delta: -6, percent: -20 });
});
