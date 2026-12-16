import { expect, test } from 'vitest';
import type { ExpenseLine } from '../types';
import { invoicePriceHistory, invoicePriceReport, priceImpactTimeline } from './invoicePrices';
import { priceCoverage } from './priceCoverage';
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
  expect(report.impacts.every((impact) => !impact.termsUnconfirmed)).toBe(true);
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

test('пересечение интервалов округления сумм не порождает рост на копейку', () => {
  // Одна и та же цена 17,32158 при разных объёмах.
  const rows = [row('old',13,225.18),row('next',16,277.15)];
  const {impacts} = invoicePriceReport(rows,[old,latest],current);
  expect(impacts[0]).toMatchObject({amount:0.01,roundingOnly:true,percent:0});
  expect(summarizePriceImpacts(impacts)).toEqual({net:0, rise:0, fall:0, unchanged:1});
  expect(priceImpactTimeline(impacts)).toEqual([{date:latest.date,rise:0,fall:0}]);
});

test('реальные копейки, в том числе при одной и той же видимой цене, остаются в расчёте', () => {
  for (const [qty, delta] of [[100,0.01],[10000,25]]) {
    const rows = [row('old',qty,10*qty),row('next',qty,10*qty + delta)];
    const {impacts} = invoicePriceReport(rows,[old,latest],current);
    expect(impacts[0].roundingOnly).toBeUndefined();
    expect(summarizePriceImpacts(impacts).net).toBe(delta);
  }
});

test('допущенная строка без базы и сравнение с нулевым влиянием различаются', () => {
  const terms = { vat: 'gross', vatRate: 20 } as const;
  const rows = [row('old', 1, 25, { meta: terms }), row('next', 2, 50, { meta: terms }),
    row('next', 1, 20, { id: 'first', rawName: 'Сахар', meta: terms })];
  const result = invoicePriceReport(rows, [old, latest], current);
  expect(result.currentEligibleCount).toBe(2);
  expect(result.impacts).toHaveLength(1);
  expect(result.impacts[0]).toMatchObject({ amount: 0, termsUnconfirmed: false, baselineRows: [expect.objectContaining({ expenseId: 'old' })] });
  expect(summarizePriceImpacts(result.impacts)).toEqual({ rise: 0, fall: 0, net: 0, unchanged: 1 });
});

test('строки «до начисления НДС» и «включая НДС» не смешиваются, а разные ставки с НДС сравниваются по сумме счёта', () => {
  const basis = { vat: 'none' } as const;
  const rows = [
    row('old', 1, 25, { meta: basis }),
    row('next', 2, 50, { meta: { vat: 'gross', vatRate: 10 } }),
  ];
  const report = invoicePriceReport(rows, [old, latest], current);
  expect(report.impacts[0]).toMatchObject({ amount: 0, termsUnconfirmed: false });
  expect(invoicePriceReport([rows[0], row('next', 2, 50, { meta: { vat: 'net', vatRate: 20 } })], [old, latest], current).impacts).toHaveLength(0);
});

test('охват показывает несверенный счёт, услугу и допущенную строку без базы', () => {
  const docs = [exp({ id: 'mismatch', amount: 90 }), exp({ id: 'mixed', amount: 100 })];
  const lines = [
    row('mismatch', 1, 10),
    row('mixed', 1, 80),
    row('mixed', 1, 20, { id: 'service', meta: { service: true } }),
  ];
  const result = invoicePriceReport(lines.slice(1), docs, new Set(docs.map(({ id }) => id)));
  expect(priceCoverage(docs, lines, [], result, []).map(({ estimateIssue, estimateCompared, confirmedIssue }) =>
    [estimateIssue, estimateCompared, confirmedIssue],
  )).toEqual([
    ['Сверьте сумму строк с итогом документа', false, 'Сверьте сумму строк с итогом документа'],
    [null, false, 'Уточнить товар'],
    ['Услуга', false, 'Услуга'],
  ]);
});

test('связь со справочником не смешивает разные размеры, поставщиков и условия', () => {
  const pair = [
    row('old', 1, 10, { productId: 'containers', rawName: 'ЛПЗ 210х148х40Сц', docUnit: 'шт' }),
    row('next', 1, 12, { productId: 'containers', rawName: 'ЛПЗ 187×137×36Бр', docUnit: 'шт' }),
  ];
  expect(invoicePriceReport(pair, [old, latest], current).impacts).toEqual([]);
  for (const patch of [{ docUnit: 'л' }, { meta: { vat: 'net' as const } }, { meta: { sku: 'different' } }]) {
    expect(invoicePriceReport([row('old', 1, 10), row('next', 1, 12, patch)], [old, latest], current).impacts).toEqual([]);
  }
  expect(invoicePriceReport([row('old', 1, 10), row('next', 1, 12)], [old, { ...latest, vendor: 'Другой' }], current).impacts).toEqual([]);
});

test('разные формулировки одного поставщика сравниваются сразу, если привязаны к общему товару справочника', () => {
  const flour = { id: 'p-flour', name: 'Мука пшеничная в/с', unit: 'кг' as const, aliases: [], createdAt: 0 };
  const rows = [
    row('old', 100, 2170, { rawName: 'Мука в/с', productId: flour.id, baseQuantity: 100 }),
    row('next', 10, 12000, { rawName: 'Мука мешок 50 кг', productId: flour.id, docUnit: 'меш', baseQuantity: 500 }),
  ];
  const report = invoicePriceReport(rows, [old, latest], current, [flour]);
  expect(report.impacts).toHaveLength(1);
  expect(report.impacts[0]).toMatchObject({ product: flour, amount: 1150 });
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

test('подтверждённое исправление OCR соединяет историю муки и сохраняет исходную строку', () => {
  const correct = 'Мука пшеничная хлебопекарная «KOLOS» высший сорт';
  const scanned = 'Мука пшенич«Kная хлебопекарная OLOS» высший сорт';
  const products = [{ id: 'flour', name: correct, unit: 'кг' as const, aliases: [], createdAt: 0 }];
  const base = row('old', 10, 260, { rawName: correct, productId: 'flour', baseQuantity: 10 });
  const updated = row('next', 10, 265, { rawName: scanned, productId: 'flour', baseQuantity: 10, meta: { confirmed: true, priceName: correct } });
  const report = invoicePriceReport([base, updated], [old, latest], current, products);
  expect(report.impacts[0]).toMatchObject({ amount: 5, current: { rawName: scanned } });
  const incompatible = { ...updated, rawName: 'Мука пшеничная первый сорт' };
  expect(invoicePriceReport([base, incompatible], [old, latest], current, products).impacts).toHaveLength(0);
});

test('разные разделки курицы, разные пересчёты фасовки и 1000× выбросы не создают ложных скачков', () => {
  const fillet = { id: 'fillet', name: 'Филе ЦБ замороженное', unit: 'кг' as const, aliases: [], createdAt: 0 };
  const poultryLines = [
    row('old', 100, 47000, { rawName: 'Филе ЦБ (замороженное)', productId: fillet.id, baseQuantity: 100 }),
    row('next', 100, 27000, { rawName: 'Филе ЦБ малое (замороженное)', productId: fillet.id, baseQuantity: 100 }),
  ];
  expect(invoicePriceReport(poultryLines, [old, latest], current, [fillet]).impacts).toHaveLength(0);

  const tomato = { id: 'tomato', name: 'Томаты', unit: 'кг' as const, aliases: [], createdAt: 0 };
  const packLines = [
    row('old', 80, 41835.26, { rawName: 'Томаты 2,5кг', docUnit: 'шт', productId: tomato.id, baseQuantity: 200 }),
    row('next', 80, 41835.26, { rawName: 'Томаты 2,5кг', docUnit: 'шт', productId: tomato.id, baseQuantity: 120 }),
  ];
  expect(invoicePriceReport(packLines, [old, latest], current, [tomato]).impacts).toHaveLength(0);

  const egg = { id: 'egg', name: 'Меланж', unit: 'кг' as const, aliases: [], createdAt: 0 };
  const spikeLines = [
    row('old', 1, 185000, { rawName: 'Меланж 10 кг', docUnit: 'кг', productId: egg.id, baseQuantity: 1 }),
    row('next', 3000, 576000, { rawName: 'Меланж 10 кг', docUnit: 'кг', productId: egg.id, baseQuantity: 3000 }),
  ];
  expect(invoicePriceReport(spikeLines, [old, latest], current, [egg]).impacts).toHaveLength(0);
});
