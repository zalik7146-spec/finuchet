import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { exp } from './test-helpers';
import { invoicePriceWarnings, invoicePriceWarning } from './documentReview';
import { positionHistories } from './positionHistory';
import { invoicePriceReport } from './invoicePrices';
import { pricePoints, priceImpacts } from './prices';
import { priceCoverage } from './priceCoverage';
import { buildPositionsRows } from './excel';
import { allocateDocuments } from './allocation';
import { outlierPriceLineIds } from './modelIdentity';

const product: Product = { id: 'm', name: 'Сырьё для начинки', unit: 'кг', createdAt: 0, aliases: [] };
const row = (id: string, count: number, amount: number, extra: Partial<ExpenseLine> = {}): ExpenseLine => ({
  id, expenseId: id, productId: 'm', rawName: product.name, docUnit: 'кг', docQuantity: count, baseQuantity: count, lineTotal: amount, position: 0, ...extra,
});
const documents = (rows: ExpenseLine[]) => [...new Set(rows.map(r => r.expenseId))].map((id, i) =>
  exp({ id, date: '2026-03-0' + (i + 1), amount: rows.filter(r => r.expenseId === id).reduce((s, l) => s + l.lineTotal, 0) }));

test('пустое количество в кг не заменяется количеством из скана ни в одном отчёте', () => {
  const lines = [row('a', 2, 328000, {baseQuantity: null}), row('b', 2000, 164000), row('c', 170, 408000, {baseQuantity: null})];
  const docs = documents(lines);
  const ids = new Set(docs.map(d => d.id));
  const warnings = invoicePriceWarnings(lines, [product], [], docs);
  expect([...warnings.keys()]).toEqual(['a', 'c']);
  expect(invoicePriceReport(lines, docs, ids, [product]).impacts).toEqual([]);
  expect(positionHistories(lines, docs, [product])[0].history.map(h => h.price)).toEqual([82]);
  expect(pricePoints(lines, docs, [product]).map(p => p.unitPrice)).toEqual([82]);
  const excel = buildPositionsRows(docs, lines, [product], warnings);
  expect(excel.map(r => r[8])).toEqual(['', 82, '']);
  expect(excel.map(r => r[9])).toEqual([2, 2000, 170]);
  expect(allocateDocuments(docs, lines).reduce((s, l) => s + l.cents, 0)).toBe(90000000);
});

test('ошибка одной позиции не скрывает корректный товар в том же документе', () => {
  const lines = [row('a', 10, 300), row('b', 10, 350), row('extra', 1, 1500, {expenseId: 'b', baseQuantity: null, productId: 'other'})];
  const docs = documents(lines);
  const products = [product, {...product, id:'other', name:'Другой товар'}];
  const warnings = invoicePriceWarnings(lines, products, [], docs);
  expect(invoicePriceWarning(warnings, 'b', 'extra')).toBeTruthy();
  expect(invoicePriceWarning(warnings, 'b', 'b')).toBeNull();
  expect(buildPositionsRows(docs, lines, products, warnings).map(r => r[8])).toEqual([30, 35, '']);
  const duplicate = invoicePriceWarnings(lines, products, [[docs[0], docs[1]]], docs);
  expect(invoicePriceWarning(duplicate, 'b', 'b')).toMatch(/дубль/);
});

test('повторные позиции в документе дают взвешенную цену, каждая строка учтена единожды', () => {
  const lines = [row('a', 10, 300), row('b', 8, 320, {meta:{vat:'gross'}}), row('b2', 2, 60, {expenseId:'b'})];
  const docs = documents(lines);
  const points = pricePoints(lines, docs, [product]);
  expect(points.map(r => r.unitPrice)).toEqual([30, 38]);
  const ids = new Set(['b']);
  const impacts = priceImpacts(points, [product], ids);
  expect(impacts.map(r => r.amount)).toEqual([80]);
  const estimate = invoicePriceReport(lines, docs, ids, [product]);
  expect(priceCoverage(docs, lines, [product], estimate, impacts).map(r => r.confirmedCompared)).toEqual([false, true, true]);
  expect(positionHistories(lines, docs, [product])[0].history.map(h => h.price)).toEqual([30, 38]);
});

test.each([
  ['Кофе 250 г','Кофе 1 кг', '', ''],
  ['Кофе арабика','Кофе арабика', 'A', 'B'],
  ['Этикетка 60х240 мм, Груша', 'Этикетка 60х240 мм, Яблоко', '', ''],
])('одна привязка не объединяет несовместимые товары %s / %s', (left,right,a,b) => {
  const catalog: Product[] = [{...product, unit: 'шт'}];
  const lines = [row('a', 2, 300, {docUnit:'шт', rawName:left, meta:{sku:a}}), row('b', 2, 720, {docUnit:'шт', rawName:right, meta:{sku:b}})];
  const docs = documents(lines);
  const ids = new Set(['b']);
  expect(invoicePriceReport(lines, docs, ids, catalog).impacts).toEqual([]);
  expect(priceImpacts(pricePoints(lines, docs, catalog), catalog, ids)).toEqual([]);
  expect(positionHistories(lines, docs, catalog).every(s => s.history.length === 1)).toBe(true);
});

test('две равные группы с разницей более порядка не определяют нормальную цену', () => {
  const lines = [20, 20, 1000, 1000].map((p,i) => row(String(i), 1, p, {productId: null, baseQuantity: null}));
  expect(outlierPriceLineIds(lines, [])).toHaveLength(4);
  expect(outlierPriceLineIds([row('a', 1, 40),row('b', 1, 18)], [product])).toHaveLength(0);
});

test.each(['Оплата за перевозку', 'Доставка: до склада', 'Страхование груза, сроков', 'Адресная доставка', 'Топливная надбавка',
  'Страховая премия за страхование груза', 'Электрическая энергия', 'Передача электроэнергии', 'Услуги по передаче электрической энергии',
  'Плата за отопление', 'Услуги водоснабжения', 'Обращение с твёрдыми коммунальными отходами', 'Арендная плата'])('расход %s не попадает в изменение цен', rawName => {
  const lines = [row('a', 1, 50, {rawName}), row('b', 1, 100, {rawName})];
  const docs = documents(lines);
  expect(invoicePriceReport(lines, docs, new Set(['b']), [product]).impacts).toEqual([]);
  expect(pricePoints(lines, docs, [product])).toEqual([]);
  expect(positionHistories(lines, docs, [product])).toEqual([]);
  expect(allocateDocuments(docs, lines).reduce((s,l) => s + l.cents,0)).toBe(15000);
});
