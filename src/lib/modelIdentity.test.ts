import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { emptyLine } from './extract';
import { comparisonIssue, conflictingModels, matchModelAndQuantity, matchingModel } from './modelIdentity';
import { exp } from './test-helpers';

const flour: Product = { id: 'flour', name: 'Мука пшеничная в/с', unit: 'кг', aliases: [], createdAt: 0 };
const vendor = 'Мельница';
const name = 'Мука пшеничная хлебопекарная «KOLOS» высший сорт';
const historical: ExpenseLine = {
  id: 'old', expenseId: 'old', position: 0, rawName: name, productId: flour.id,
  docQuantity: 21080, docUnit: 'кг', baseQuantity: 21080, lineTotal: 578000,
  meta: { confirmed: true, vat: 'gross', vatRate: 20, freight: 'included', finalTotal: true },
};
const draft = { ...emptyLine(), rawName: name, docQuantity: '21080', docUnit: 'кг', baseQuantity: '21080' };
const documents = [exp({ id: 'old', vendor }), exp({ id: 'another', vendor: 'Другая мельница' })];

test('полное название муки и сокращение сорта не блокируют подтверждённую историю', () => {
  expect(matchingModel(draft, vendor, undefined, [flour], [historical], documents)).toBe(flour);
  expect(comparisonIssue(historical, flour)).toBeNull();
  expect(conflictingModels(['первый сорт', '1 сорт'])).toBe(false);
  expect(conflictingModels(['второго сорта', '2 сорт'])).toBe(false);
  expect(conflictingModels(['в/с', 'первый сорт'])).toBe(true);
  expect(conflictingModels(['1 сорт', '2 сорт'])).toBe(true);
  expect(matchingModel({ ...draft, rawName: name.replace('высший', 'первый') }, vendor, undefined, [flour], [historical], documents)).toBeNull();
});

test('сохраняет количество из счёта в кг, если распознавание оставило базовое количество пустым', () => {
  expect(matchModelAndQuantity({ ...draft, baseQuantity: '' }, vendor, undefined, [flour], [historical], documents))
    .toMatchObject({ product: flour, quantity: 21080 });
  expect(matchModelAndQuantity({ ...draft, baseQuantity: '1' }, vendor, undefined, [flour], [historical], documents)).toBeNull();
});

test('подтверждённая фасовка наследуется только от того же поставщика и товара', () => {
  const bag = { ...draft, docUnit: 'меш', docQuantity: '3', baseQuantity: '' };
  const pack = { ...historical, docUnit: 'меш', docQuantity: 2, baseQuantity: 100, meta: { confirmed: true, factor: 50 } };
  expect(matchModelAndQuantity(bag, vendor, undefined, [flour], [pack], documents))
    .toMatchObject({ product: flour, quantity: 150, factor: 50 });
  expect(matchModelAndQuantity(bag, 'Другая мельница', undefined, [flour], [pack], documents)).toBeNull();
  expect(matchModelAndQuantity({ ...bag, baseQuantity: '3' }, vendor, undefined, [flour], [pack], documents)).toBeNull();
  expect(matchModelAndQuantity(bag, vendor, undefined, [flour], [pack, { ...pack, meta: { confirmed: true, factor: 25 } }], documents)).toBeNull();
});
