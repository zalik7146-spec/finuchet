import { expect, test } from 'vitest';
import { exp } from './test-helpers';
import { historySearch, latestPurchases, priceBoard } from './priceBoard';
import type { PositionHistory } from './positionHistory';

const make = (name: string, delta: number | null, day: number, category = 'Сырьё'): PositionHistory => {
  const point = (date: string, diff: number | null) => ({
    doc: exp({ id: name + date, date }), category, rawNames: [name],
    price: 100 + (diff ?? 0), total: 100 + (diff ?? 0), quantity: 1, delta: diff, percent: diff,
  });
  return {
    id: name, name, unit: 'кг', terms: '',
    history: [...(delta === null ? [] : [point('2026-11-30', null)]), point('2026-12-0' + day, delta)],
  };
};
const products = [
  make('Мука', 2, 1), make('Сыр', -10, 2), make('Масло', 16, 3), make('Молоко', -5, 4),
  make('Сахар', 2, 5), make('Баклажаны', null, 6), make('Плёнка', 0, 7, 'Упаковка'),
  { ...make('Перевозка', 55, 8), service: true },
];
const ids = new Set(products.map(p => p.history.at(-1)!.doc.id));
const rows = latestPurchases(products, ids);
const names = (b: ReturnType<typeof priceBoard>) => b.visible.map(r => r.position.name);

test('видны оба направления, первые закупки и неизменные цены не попадают в изменения', () => {
  const board = priceBoard(rows, '', null, 'percent', 2);
  expect(board.counts).toEqual({ up: 3, down: 2, changes: 5, all: 7 });
  expect(names(board)).toEqual(['Масло', 'Сыр', 'Сахар', 'Молоко']);
  expect(board.remaining).toBe(1);
  const all = priceBoard(rows, '', 'changes', 'percent', 10);
  expect(names(all)).toEqual([...names(board), 'Мука']);
  expect(all.visible[0].previous?.doc.date).toBe('2026-11-30');
  expect(names(priceBoard(rows, '', 'down', 'percent', 5))).toEqual(['Сыр', 'Молоко']);
  expect(names(priceBoard(rows, '', 'up', 'date', 5))).toEqual(['Сахар', 'Масло', 'Мука']);
  expect(names(priceBoard(rows, '', 'all', 'percent', 2))).toEqual(['Плёнка', 'Баклажаны']);
});
test('отбор, пустой период и единственное направление не создают лишних колонок', () => {
  expect(priceBoard(rows, 'Упаковка', null, 'date', 5)).toMatchObject({ split: false, filter: 'all', counts: { all: 1, changes: 0 } });
  expect(priceBoard(rows, 'Упаковка', 'changes', 'date', 5).visible).toEqual([]);
  const one = priceBoard(rows.filter(r => r.movement !== 'up'), '', null, 'date', 2);
  expect(one.split).toBe(false);
  expect(names(one)).toEqual(['Молоко', 'Сыр']);
  expect(priceBoard(latestPurchases(products, new Set()), '', null, 'percent', 3).visible).toEqual([]);
});
test('контроль НДС и сравнение на границе периода сохраняются в обоих порядках', () => {
  const item = make('Мука', 30, 1);
  Object.assign(item.history[1], { taxGap: exp({ id: 'check' }), percent: null, delta: null });
  const list = latestPurchases([item], ids);
  expect(list[0].previous).toBeUndefined();
  expect(priceBoard(list, '', 'changes', 'percent', 4).visible).toEqual([]);
  expect(priceBoard(list, '', 'all', 'date', 4).visible[0].point.taxGap?.id).toBe('check');
});

test('по номеру находим покупку на её дату, по названию показываем последнюю, история не обрезается', () => {
  const item = make('Мука', 10, 2);
  item.history[0].doc.documentNumber = '00974';
  item.history[1].doc.documentNumber = '994';
  for (const query of ['№ 00974', '00974', ' №00974 ']) {
    const match = historySearch([item], query);
    expect(match.number).toBe('00974');
    expect(match.rows[0]).toMatchObject({ point: { price: 100, delta: null }, index: 0 });
    expect(match.rows[0].source.history).toHaveLength(2);
  }
  expect(historySearch([item], '№ 974').rows).toHaveLength(0);
  expect(historySearch([item], 'МУКА').rows[0].point.price).toBe(110);
});
