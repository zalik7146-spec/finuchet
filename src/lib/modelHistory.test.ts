import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { pricePoints, priceImpacts } from './prices';
import { comparisonIssue, technicalName, matchingModel } from './modelIdentity';
import { exp } from './test-helpers';

const flour: Product = { id: 'p', name: 'Мука в/с', unit: 'кг', createdAt: 0, aliases: [] };
const row = (id: string, quantity: number, price: number): ExpenseLine => ({
  id,
  expenseId: id,
  position: 0,
  rawName: flour.name,
  productId: 'p',
  docQuantity: quantity,
  docUnit: 'кг',
  baseQuantity: quantity,
  lineTotal: quantity * price,
  meta: { confirmed: true, vat: 'gross', vatRate: 20 },
});
const docs = ['2026-10-31', '2026-11-10', '2026-11-20'].map((date, i) => exp({ id: String(i), date, vendor: i === 1 ? 'Б' : 'А' }));
test('две базы для 600 кг и ретроспективный пересчёт', () => {
  const rows = [row('0', 100, 392.92), row('1', 80, 370), row('2', 600, 395)];
  const current = new Set(['2']);
  const impacts = (lines: ExpenseLine[], scope: 'company' | 'vendor') => priceImpacts(pricePoints(lines, docs), [flour], current, scope)[0];
  expect(impacts(rows, 'company').amount).toBe(15000);
  expect(impacts(rows, 'vendor').amount).toBe(1248);
  expect(impacts([rows[2], rows[0]], 'company').amount).toBe(1248);
  expect(impacts([...rows].reverse(), 'company').previous.expenseId).toBe('1');
});
test('реальная мука и снижение на 53% в той же модели сохраняются', () => {
  for (const [prior, price, qty, expected] of [
    [21.7, 22.21, 24000, 12240],
    [7.03, 3.31, 241920, -899942.4],
  ]) {
    expect(priceImpacts(pricePoints([row('0', 100, prior), row('2', qty, price)], docs), [flour], new Set(['2']))[0].amount).toBe(expected);
  }
});
test('фасовка и база НДС до начисления', () => {
  const model: Product = { ...flour, unit: 'шт' };
  const unconverted = { ...row('0', 1, 5), docUnit: 'кор.', docQuantity: 1 };
  expect(comparisonIssue(unconverted, model)).toContain('фасовк');
  const a = { ...row('0', 500, 5), docUnit: 'кор.', docQuantity: 1, meta: { ...unconverted.meta, factor: 500 } };
  expect(comparisonIssue(a, model)).toBeNull();
  const b = { ...row('2', 100, 5), docUnit: 'шт' };
  expect(priceImpacts(pricePoints([a, b], docs), [model], new Set(['2']))[0].amount).toBe(0);
  const differentRate = { ...b, meta: { ...b.meta, vatRate: 10 } };
  expect(priceImpacts(pricePoints([a, differentRate], docs), [model], new Set(['2']))[0].amount).toBe(0);
  b.meta = { ...b.meta, vat: 'net' };
  expect(priceImpacts(pricePoints([a, b], docs), [model], new Set(['2']))).toEqual([]);
});
test('размеры, суффиксы и конфликтующие псевдонимы', () => {
  expect(technicalName('ЛПЗ 210 Х 148 x 40Сц')).toBe(technicalName('лпз 210×148×40сц'));
  const p = { ...flour, name: 'Контейнер', aliases: ['ЛПЗ 210х148х40Сц', 'ЛПЗ 187х137х36Бр'] };
  const line = {
    key: 'k',
    notGoods: false,
    rawName: p.aliases[0],
    docQuantity: '1',
    docUnit: 'шт',
    baseQuantity: '1',
    lineTotal: '2',
    productId: 'p',
  };
  expect(matchingModel(line, 'А', undefined, [p], [{ ...row('0', 1, 2), rawName: line.rawName }], docs)).toBeNull();
});

test('две поставки в один день используют общую более раннюю базу, следующая использует обе поставки', () => {
  const list = [
    exp({ id: 'old', date: '2026-10-31' }),
    exp({ id: 'a', date: '2026-11-02', documentNumber: '20', createdAt: 1 }),
    exp({ id: 'z', date: '2026-11-02', documentNumber: '5', createdAt: 9 }),
    exp({ id: 'last', date: '2026-11-03' }),
  ];
  const ps = pricePoints([row('old', 1, 10), row('a', 1, 15), row('z', 1, 11), row('last', 1, 17)], list);
  const effects = priceImpacts(ps, [flour], new Set(['z', 'a', 'last']));
  const last = effects.find((r) => r.current.expenseId === 'last')!;
  expect(last.previous.unitPrice).toBe(13);
  expect(last.amount).toBe(4);
  expect(last.baselineRows?.map(p=>p.expenseId)).toEqual(['z','a']);
  expect(effects.find((r) => r.current.expenseId === 'z')?.previous.expenseId).toBe('old');
  expect(effects.find((r) => r.current.expenseId === 'a')?.previous.expenseId).toBe('old');
});
test('одно название без ИНН даёт одну группу, разные подтверждённые ИНН разделяются', async () => {
  const { totalsByVendor } = await import('./filters');
  const rows = ['ООО София', 'София', 'ООО София', 'ООО София'].map((vendor, i) =>
    exp({ id: String(i), vendor, vendorInn: ['', '', '1234567890', '0987654321'][i] }),
  );
  expect(totalsByVendor(rows, 10)).toHaveLength(3);
});
test('непересчитанная тара поставщика требует коэффициента, а совпадающая единица проходит без лишних полей', () => {
  const l = row('0', 5, 25);
  expect(comparisonIssue({ ...l, docUnit: 'л' }, flour)).toContain('фасовк');
  expect(comparisonIssue({ ...l, meta: {} }, flour)).toBeNull();
  expect(comparisonIssue({ ...l, docUnit: 'килограмм' }, flour)).toBeNull();
});

test('смешанный счёт и остаток в копейках', async () => {
  const { allocateDocuments } = await import('./allocation');
  const lines = [
    { ...row('0', 1, 20.01), meta: { category: 'Упаковка' } },
    { ...row('0', 1, 79.98), meta: { category: 'Сырьё' } },
  ];
  const result = allocateDocuments([exp({ id: '0', amount: 100 })], lines);
  expect(result.map((r) => r.cents)).toEqual([2001, 7998, 1]);
  expect(result.reduce((n, r) => n + r.cents, 0)).toBe(10000);
});
