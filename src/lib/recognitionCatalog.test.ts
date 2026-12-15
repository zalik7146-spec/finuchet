import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { draftLinesToInput, lineWarning, newProductsToCreate } from './draftLines';
import { emptyLine } from './extract';
import { prefillRecognizedLine, createLineRefresh } from './recognitionCatalog';
import { assignDraftProduct } from './draftEditing';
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

test('смена поставщика убирает его коэффициент и повторяет подбор, не затрагивая НДС и ручной выбор', () => {
  const refreshRecognizedLine = (line: ReturnType<typeof emptyLine>, ...args: Parameters<typeof createLineRefresh>) => createLineRefresh(...args)(line);
  const past = {...purchase, docQuantity: 2, docUnit: 'меш', meta: {...purchase.meta, factor: 50}};
  const line = {...emptyLine(), rawName:past.rawName, docUnit:'меш', docQuantity:'2', lineTotal:'3000',
    meta:{vat:'gross' as const, vatRate:10, sku:'К-101'}};
  const matched = prefillRecognizedLine(line, supplier, [flour], [past], [doc]);
  expect(matched).toMatchObject({productId:flour.id,baseQuantity:'100',meta:{factor:50}});
  const other = {vendor:'Другая мельница',vendorInn:'9999999999'};
  const check = refreshRecognizedLine(matched,other,[flour],[past],[doc]);
  expect(check).toMatchObject({productId:null,baseQuantity:'',meta:{factor:undefined,vatRate:10}});
  expect(check.catalogIssue).toBeTruthy();
  expect(refreshRecognizedLine(check,supplier,[flour],[past],[doc])).toMatchObject({productId:flour.id,baseQuantity:'100'});
  const manuallyAssigned = {...matched,...assignDraftProduct(matched,flour.name,flour)};
  expect(refreshRecognizedLine(manuallyAssigned,other,[flour],[past],[doc])).toBe(manuallyAssigned);
  const skuChanged = {...matched,meta:{...matched.meta,sku:'К-202'}};
  expect(refreshRecognizedLine(skuChanged,supplier,[flour],[past],[doc]).productId).toBeNull();
});

test('из двух одинаковых синонимов выбирает проверенный у этого поставщика, при конфликте основного имени останавливается', () => {
  const goods = [{...flour,aliases:[purchase.rawName]},{...flour,id:'second',name:'Мука пшеничная высший сорт крупная',aliases:[purchase.rawName]}];
  const line = {...emptyLine(), rawName:purchase.rawName, docUnit:'кг', docQuantity:'2', lineTotal:'3000'};
  expect(prefillRecognizedLine(line,supplier,goods,[purchase],[doc]).productId).toBe(flour.id);
  expect(prefillRecognizedLine(line,supplier,goods,[],[]).productId).toBeNull();
  expect(prefillRecognizedLine(line,supplier,[goods[0],{...goods[1],name:line.rawName}],[purchase],[doc]).productId).toBeNull();
  expect(prefillRecognizedLine(line,supplier,goods,[purchase,{...purchase,productId:'second'}],[doc]).productId).toBeNull();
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

test('артикул без сходства названий нельзя переносить с муки на сахар', () => {
  const line = { ...emptyLine(), rawName:'Сахар-песок', meta:{ sku:'к-101' }, docUnit:'кг', docQuantity:'10' };
  const result = prefillRecognizedLine(line, supplier, [flour], [purchase], [doc]);
  expect(result.productId).toBeNull();
  expect(result.catalogIssue).toMatch(/Артикул/);
  expect(draftLinesToInput([result], new Map())[0].meta?.reviewProduct).toBe(result.catalogIssue);
});

test('новая фасовка не подтверждается по старому артикулу при цене за штуку', () => {
  const coffee = { ...flour, name:'Кофе зерновой', unit:'шт' as const };
  const line = { ...emptyLine(), rawName:'Кофе зерновой 1 кг', meta:{ sku:'К-101' }, docUnit:'шт', docQuantity:'10' };
  const past = { ...purchase, rawName:'Кофе зерновой 250 г', docUnit:'шт' };
  expect(prefillRecognizedLine(line, supplier, [coffee], [past], [doc]).productId).toBeNull();
});

test('сорт и явно напечатанный вес связывают муку, но не два разных сорта', () => {
  const line = { ...emptyLine(), rawName:'Мука пшеничная хлебопекарная высший сорт мешок 50 кг', docUnit:'меш', docQuantity:'3' };
  const result = prefillRecognizedLine(line, supplier, [flour], [], []);
  expect(result).toMatchObject({productId:'flour', baseQuantity:'150', meta:{factor:50}});
  const wrong = prefillRecognizedLine({...line,baseQuantity:'3'}, supplier, [flour], [], []);
  expect(wrong.baseQuantity).toBe('');
  const other = prefillRecognizedLine({...line,rawName:line.rawName.replace('высший', 'первый')}, supplier, [flour], [], []);
  expect(other.productId).toBeNull();
});

test.each([
  ['т', '2', 'кг', '2000'], ['г', '300', 'кг', '0,3'], ['мл', '1200', 'л', '1,2'],
  ['тыс. шт.', '2', 'шт', '2000'],
])('первая покупка с единицей %s получает проверяемый пересчёт', (docUnit, docQuantity, unit, baseQuantity) => {
  const v = prefillRecognizedLine({...emptyLine(), rawName:'Новая позиция А-9', docUnit, docQuantity}, supplier, [], [], []);
  expect(v).toMatchObject({newProduct:{unit},baseQuantity});
});

test('сверхточные и некорректные количества не сохраняются под видом пропуска', async () => {
  const {validateLine} = await import('./draftLines');
  for (const docQuantity of ['0', '1.0001', '1.2.3', '3×5', 'Infinity']) {
    expect(validateLine({...emptyLine(),rawName:'Тест',docQuantity,lineTotal:'70'})).toMatch(/Количество/);
  }
});
