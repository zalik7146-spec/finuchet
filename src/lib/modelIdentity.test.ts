import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { emptyLine } from './extract';
import { applyCatalogMatch, comparisonIssue, conflictingModels, inconsistentPackLineIds, matchModelAndQuantity, matchingModel, outlierPriceLineIds } from './modelIdentity';
import { exp } from './test-helpers';

const flour: Product = { id: 'flour', name: 'Мука пшеничная в/с', unit: 'кг', aliases: [], createdAt: 0 };
const vendor = 'Мельница';
const name = 'Мука пшеничная хлебопекарная «KOLOS» высший сорт';
const historical: ExpenseLine = {
  id: 'old', expenseId: 'old', position: 0, rawName: name, productId: flour.id,
  docQuantity: 21080, docUnit: 'кг', baseQuantity: 21080, lineTotal: 578000,
  meta: { confirmed: true, vat: 'gross', vatRate: 20 },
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

test('applyCatalogMatch: точное совпадение обычного товара без характеристик подтверждается сразу', () => {
  const sugar: Product = { id: 'sugar', name: 'Сахар-песок', unit: 'кг', aliases: [], createdAt: 0 };
  const row = { ...emptyLine(), rawName: 'Сахар-песок', docQuantity: '50', docUnit: 'кг', baseQuantity: '' };
  const matched = applyCatalogMatch(row, vendor, undefined, [sugar], [], documents);
  expect(matched.productId).toBe('sugar');
  expect(matched.baseQuantity).toBe('50');
  expect(matched.meta?.confirmed).toBe(true);
});

test('applyCatalogMatch: неконфликтующая подсказка ИИ сохраняет выбор товара без автоподтверждения истории', () => {
  const row = { ...emptyLine(), rawName: 'Мука пшеничная хлебопекарная мешок', productId: flour.id, docQuantity: '2', docUnit: 'меш', baseQuantity: '100' };
  const matched = applyCatalogMatch(row, 'Другая мельница', undefined, [flour], [historical], documents);
  expect(matched.productId).toBe(flour.id);
  expect(matched.meta?.confirmed).toBe(false);
  expect(matched.newProduct).toBeUndefined();
});

test('applyCatalogMatch: suggestedName совпадает со справочником — привязывает существующий товар вместо нового', () => {
  const sugar: Product = { id: 'sugar', name: 'Сахар-песок', unit: 'кг', aliases: [], createdAt: 0 };
  const row = { ...emptyLine(), rawName: 'Сахар белый кристаллический', productId: null, newProduct: { name: 'Сахар-песок', unit: 'кг' as const }, docQuantity: '10', docUnit: 'кг', baseQuantity: '' };
  const matched = applyCatalogMatch(row, vendor, undefined, [sugar], [], documents);
  expect(matched.productId).toBe('sugar');
  expect(matched.newProduct).toBeUndefined();
  expect(matched.baseQuantity).toBe('10');
});

test('applyCatalogMatch: конфликтующая модель от ИИ отклоняется', () => {
  const row = { ...emptyLine(), rawName: 'Мука пшеничная 1 сорт', productId: flour.id, docQuantity: '50', docUnit: 'кг', baseQuantity: '50' };
  const matched = applyCatalogMatch(row, vendor, undefined, [flour], [historical], documents);
  expect(matched.productId).toBeNull();
  expect(matched.meta?.confirmed).toBe(false);
});

test('applyCatalogMatch: действительно новый товар сохраняет newProduct', () => {
  const row = { ...emptyLine(), rawName: 'Соль пищевая 25 кг', productId: null, newProduct: { name: 'Соль пищевая', unit: 'кг' as const }, docQuantity: '4', docUnit: 'меш', baseQuantity: '' };
  const matched = applyCatalogMatch(row, vendor, undefined, [flour], [historical], documents);
  expect(matched.productId).toBeNull();
  expect(matched.newProduct).toEqual({ name: 'Соль пищевая', unit: 'кг' });
  expect(matched.baseQuantity).toBe('100');
});

test('applyCatalogMatch: похожие слова справочника находят товар без дублирования («Куркума молотая» → «Куркума»)', () => {
  const turmeric: Product = { id: 'turm', name: 'Куркума', unit: 'кг', aliases: [], createdAt: 0 };
  const row = { ...emptyLine(), rawName: 'Куркума молотая', productId: null, docQuantity: '1', docUnit: 'мешок (25 кг)', baseQuantity: '25' };
  const matched = applyCatalogMatch(row, vendor, undefined, [turmeric, flour], [], documents);
  expect(matched.productId).toBe('turm');
  expect(matched.newProduct).toBeUndefined();
});

test('пересчёт фасовки требует напечатанного веса или заданного коэффициента, одного отличия чисел недостаточно', () => {
  const unconfirmedConverted = { ...historical, docUnit: 'меш', docQuantity: 10, baseQuantity: 500, meta: { confirmed: false } };
  expect(comparisonIssue(unconfirmedConverted, flour)).toContain('фасовк');
  expect(comparisonIssue({ ...unconfirmedConverted, rawName: 'Мука пшеничная в/с 50 кг' }, flour)).toBeNull();
  expect(comparisonIssue({ ...unconfirmedConverted, rawName: 'Мука пшеничная в/с 25 кг' }, flour)).toContain('фасовк');
  const unconvertedBag = { ...historical, docUnit: 'меш', docQuantity: 10, baseQuantity: 10, meta: { confirmed: false } };
  expect(comparisonIssue(unconvertedBag, flour)).toContain('фасовк');
  const conflict = { ...historical, rawName: 'Мука пшеничная 1 сорт', meta: { confirmed: false } };
  expect(comparisonIssue(conflict, flour)).toContain('Конфликт');
});

test('различает малое/основное филе, окорочок без кожи/на коже и консервы ж/б vs заморозку с/м', () => {
  expect(conflictingModels(['Филе ЦБ (замороженное)', 'Филе ЦБ малое (замороженное)'])).toBe(true);
  expect(conflictingModels(['Филе ЦБ замороженное', 'Филе ЦБ ФС ОФ (зам.)'])).toBe(false);
  expect(conflictingModels(['Окорочок ЦБ бескостный (замороженный)', 'Филе окорочка ЦБ без кожи ФС ОФ (зам.)'])).toBe(true);
  expect(conflictingModels(['Окорочок ЦБ бескостный без кожи (замороженный)', 'Филе окорочка ЦБ без кожи ФС ОФ (зам.)'])).toBe(false);
  expect(conflictingModels(['Шампиньоны резаные "LUTIK" ж/б', 'Грибы шампиньоны рез с/м 10кг/кор'])).toBe(true);
  expect(conflictingModels(['Шампиньоны быстрозамороженные', 'Грибы шампиньоны рез с/м 10кг/кор'])).toBe(false);
});

test('метрический пересчёт (т → кг, т.шт → шт) и защита от умножения при одинаковой единице', () => {
  const salt: Product = { id: 'salt', name: 'Соль пищевая', unit: 'кг', aliases: [], createdAt: 0 };
  const tonRow = { ...emptyLine(), rawName: 'Соль пищевая', docQuantity: '2', docUnit: 'тн', baseQuantity: '' };
  const matchedTon = applyCatalogMatch(tonRow, vendor, undefined, [salt], [], documents);
  expect(matchedTon.productId).toBe('salt');
  expect(matchedTon.baseQuantity).toBe('2000');

  const labelProduct: Product = { id: 'lbl', name: 'Этикетки', unit: 'шт', aliases: [], createdAt: 0 };
  const labelRow = { ...emptyLine(), rawName: '70х201мм, Салат Оливье 180г', productId: 'lbl', docQuantity: '30750', docUnit: 'шт', baseQuantity: '5535' };
  const matchedLabel = applyCatalogMatch(labelRow, vendor, undefined, [labelProduct], [], documents);
  expect(matchedLabel.productId).toBe('lbl');
  expect(matchedLabel.baseQuantity).toBe('30750');
});

test('outlierPriceLineIds и inconsistentPackLineIds ловят 1000× опечатки и разный пересчёт фасовки', () => {
  const egg: Product = { id: 'egg', name: 'Меланж', unit: 'кг', aliases: [], createdAt: 0 };
  const pRows: ExpenseLine[] = [
    { ...historical, id: 'e1', expenseId: 'd1', productId: 'egg', rawName: 'Меланж', docQuantity: 1, docUnit: 'кг', baseQuantity: 1, lineTotal: 185000 },
    { ...historical, id: 'e2', expenseId: 'd2', productId: 'egg', rawName: 'Меланж', docQuantity: 3000, docUnit: 'кг', baseQuantity: 3000, lineTotal: 576000 },
  ];
  expect([...outlierPriceLineIds(pRows, [egg])].sort()).toEqual(['e1', 'e2']);

  const tomato: Product = { id: 'tom', name: 'Томаты', unit: 'кг', aliases: [], createdAt: 0 };
  const tRows: ExpenseLine[] = [
    { ...historical, id: 't1', expenseId: 'd1', productId: 'tom', rawName: 'Томаты 2,5кг (осн.пр.1,5кг)', docQuantity: 80, docUnit: 'шт', baseQuantity: 200, lineTotal: 41835.26, meta: { confirmed: false } },
    { ...historical, id: 't2', expenseId: 'd2', productId: 'tom', rawName: 'Томаты 2,5кг (осн.пр.1,5кг)', docQuantity: 80, docUnit: 'шт', baseQuantity: 120, lineTotal: 41835.26, meta: { confirmed: false } },
  ];
  expect([...inconsistentPackLineIds(tRows, [tomato])].sort()).toEqual(['t1', 't2']);
});
