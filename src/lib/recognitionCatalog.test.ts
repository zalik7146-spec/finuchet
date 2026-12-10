import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { draftLinesToInput, lineWarning, newProductsToCreate } from './draftLines';
import { emptyLine } from './extract';
import { prefillRecognizedLine } from './recognitionCatalog';
import { exp } from './test-helpers';

const flour: Product = { id: 'flour', name: 'Мука пшеничная в/с', unit: 'кг', aliases: [], createdAt: 0 };
const supplier = { vendor: 'ООО Мельница', vendorInn: '1234567890' };
const renamed = { vendor: 'АО Новая мельница', vendorInn: supplier.vendorInn };
const doc = exp({ ...supplier, id: 'old' });
const purchase: ExpenseLine = {
  id: 'old-line', expenseId: doc.id, position: 0, rawName: 'Мука KOLOS высший сорт',
  productId: flour.id, docQuantity: 100, baseQuantity: 100, docUnit: 'кг', lineTotal: 3000,
  meta: { confirmed: true, sku: 'К-101', vat: 'gross', vatRate: 20 },
};

test('заполняет известную муку по ИНН и артикулу, берёт НДС из нового документа', () => {
  const line = { ...emptyLine(), rawName: 'Мука KOLOS в/с 100 кг', docUnit: 'кг', docQuantity: '100',
    meta: { sku: 'К-101', vat: 'gross' as const, vatRate: 10 } };
  expect(prefillRecognizedLine(line, renamed, [flour], [purchase], [doc])).toMatchObject({
    productId: flour.id, rawName: line.rawName, baseQuantity: '100',
    meta: { sku: 'К-101', confirmed: true, vatRate: 10 },
  });
  const noTax = prefillRecognizedLine({ ...line, meta: { sku: 'К-101' } }, renamed, [flour], [purchase], [doc]);
  expect(noTax.meta?.vatRate).toBeUndefined();
  const other = prefillRecognizedLine(line, { vendor: renamed.vendor, vendorInn: '1111111111' }, [flour], [purchase], [doc]);
  expect(other.productId).toBeNull();
  expect(other.catalogIssue).toBeDefined();
});

test('одно точное название связывается независимо от пересчёта количества', () => {
  const line = { ...emptyLine(), rawName: '«Мука пшеничная» высший сорт', docUnit: 'кг', docQuantity: '2', baseQuantity: '10' };
  const result = prefillRecognizedLine(line, supplier, [flour], [], []);
  expect(result).toMatchObject({ productId: flour.id, baseQuantity: '' });
  expect(lineWarning(result)).toContain('количества');
});

test('разные сорта и разные артикулы не привязываются и не создают новую карточку автоматически', () => {
  const firstSort = { ...flour, id: '1', name: 'Мука пшеничная 1 сорт' };
  const ambiguous = { ...emptyLine(), rawName: 'Мука пшеничная', docUnit: 'кг', docQuantity: '20' };
  const result = prefillRecognizedLine(ambiguous, supplier, [flour, firstSort], [], []);
  expect(result).toMatchObject({ productId: null, catalogIssue: 'Есть несколько похожих товаров — выберите нужный' });
  expect(result.newProduct).toBeUndefined();
  const wrongSku = { ...ambiguous, rawName: purchase.rawName, meta: { sku: 'ДРУГОЙ' } };
  expect(prefillRecognizedLine(wrongSku, supplier, [flour], [purchase], [doc]).productId).toBeNull();
});

test('для первой покупки сохраняет полное название, а неизвестную единицу просит уточнить', () => {
  const firstOrder = { ...emptyLine(), rawName: 'Насос модели P100 24 В', docUnit: 'шт', docQuantity: '2',
    newProduct: { name: 'Насос', unit: 'шт' as const }, meta: { vatRate: 22 } };
  const result = prefillRecognizedLine(firstOrder, supplier, [flour], [], []);
  expect(result).toMatchObject({ newProduct: { name: firstOrder.rawName, unit: 'шт' }, baseQuantity: '2', meta: { vatRate: 22 } });
  expect(newProductsToCreate([[result]], [flour])).toEqual([result.newProduct]);
  expect(draftLinesToInput([result], new Map([[firstOrder.rawName.toLowerCase(), 'pump']]))[0]).toMatchObject({ productId: 'pump', meta: { vatRate: 22 } });
  const withoutUnit = prefillRecognizedLine({ ...firstOrder, docUnit: 'ящик' }, supplier, [flour], [], []);
  expect(withoutUnit.newProduct).toEqual({ name: firstOrder.rawName, unit: '' });
  expect(lineWarning(withoutUnit)).toBe('Укажите единицу нового товара');
  expect(newProductsToCreate([[withoutUnit]], [flour])).toEqual([]);
  expect(() => newProductsToCreate([[result, { ...result, newProduct: { name: firstOrder.rawName, unit: 'кг' } }]], [flour]))
    .toThrow('указаны разные единицы');
});
