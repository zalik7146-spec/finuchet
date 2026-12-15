import { expect, test } from 'vitest';
import type { DraftLine, Product } from '../types';
import { aliasUpdates, draftLinesToInput, lineToDraft, lineUnitPrice, lineWarning, packingWarning, parseFactor, parseVatRate, linesForSave, newProductsToCreate, validateLine } from './draftLines';

const flour: Product = { id: 'p1', name: 'Мука пшеничная в/с', unit: 'кг', aliases: [], createdAt: 0 };
const dl = (over: Partial<DraftLine>): DraftLine => ({
  key: 'k',
  rawName: 'Мука в/с мешок 50 кг',
  productId: null,
  notGoods: false,
  docQuantity: '10',
  docUnit: 'меш',
  baseQuantity: '500',
  lineTotal: '14 500,00',
  ...over,
});

test('цена за единицу считается по базовому количеству', () => {
  expect(lineUnitPrice(dl({ productId: 'p1' }))).toBe(29);
});

test('без количества цены нет', () => {
  expect(lineUnitPrice(dl({ baseQuantity: '' }))).toBeNull();
  expect(lineUnitPrice(dl({ baseQuantity: '0' }))).toBeNull();
  expect(lineUnitPrice(dl({ baseQuantity: '100000', lineTotal:'1' }))).toBe(0.00001);
});

test('строка товара без товара не блокирует сохранение, но предупреждает', () => {
  expect(validateLine(dl({}))).toBeNull();
  expect(lineWarning(dl({}))).toBe('Для подтверждённого сравнения укажите товар');
});

test('строка товара без количества не блокирует сохранение, но предупреждает', () => {
  expect(validateLine(dl({ productId: 'p1', baseQuantity: '' }))).toBeNull();
  expect(lineWarning(dl({ productId: 'p1', baseQuantity: '' }))).toBe('Нет количества — цена за единицу не посчитается');
});

test('пустое название позиции — по-прежнему ошибка', () => {
  expect(validateLine(dl({ rawName: ' ' }))).toBe('Укажите название позиции');
});

test('нерешённая строка сохраняется без товара и без количества', () => {
  const [l] = draftLinesToInput([dl({ baseQuantity: '0' })], new Map());
  expect(l.productId).toBeNull();
  expect(l.baseQuantity).toBeNull();
});

// Finding 1: правка расхода не должна стирать позиции, если их не трогали
test('linesForSave: у сохранённого расхода без изменений позиций — undefined', () => {
  expect(linesForSave({ id: 'e1', linesDirty: false, lines: [] }, new Map())).toBeUndefined();
});

test('linesForSave: изменённые позиции сохранённого расхода передаются', () => {
  expect(linesForSave({ id: 'e1', linesDirty: true, lines: [dl({ productId: 'p1' })] }, new Map())).toHaveLength(1);
});

test('linesForSave: у нового расхода позиции передаются всегда', () => {
  expect(linesForSave({ linesDirty: false, lines: [dl({ productId: 'p1' })] }, new Map())).toHaveLength(1);
});

test('«не товар» без количества — допустимо', () => {
  expect(validateLine(dl({ notGoods: true, baseQuantity: '' }))).toBeNull();
});

test('новые товары: без повторов и без уже существующих', () => {
  const lines = [
    dl({ newProduct: { name: 'Сахар-песок', unit: 'кг' } }),
    dl({ newProduct: { name: ' сахар-песок ', unit: 'кг' } }),
    dl({ newProduct: { name: 'мука пшеничная в/с', unit: 'кг' } }),
  ];
  expect(newProductsToCreate([lines], [flour])).toEqual([{ name: 'Сахар-песок', unit: 'кг' }]);
});

test('позиции для сохранения: новый товар получает id по названию, «не товар» — null', () => {
  const ids = new Map([['сахар-песок', 'p2']]);
  const input = draftLinesToInput(
    [
      dl({ newProduct: { name: 'Сахар-песок', unit: 'кг' }, lineTotal: '15 400' }),
      dl({ rawName: 'Доставка', notGoods: true, baseQuantity: '', docQuantity: '', lineTotal: '2 200' }),
    ],
    ids,
  );
  expect(input).toMatchObject([
    { position: 0, rawName: 'Мука в/с мешок 50 кг', productId: 'p2', docQuantity: 10, docUnit: 'меш', baseQuantity: 500, lineTotal: 15400 },
    { position: 1, rawName: 'Доставка', productId: null, docQuantity: null, docUnit: 'меш', baseQuantity: null, lineTotal: 2200 },
  ]);
});

test('алиасы: название из документа добавляется к товару один раз', () => {
  const input = [{ position: 0, rawName: 'Мука хлебопек. высш. сорт', productId: 'p1', docQuantity: 1, docUnit: '', baseQuantity: 50, lineTotal: 1 }];
  expect(aliasUpdates([input, input], [flour])).toEqual(new Map([['p1', ['Мука хлебопек. высш. сорт']]]));
});

test('алиасы: совпадающее с названием товара не добавляется', () => {
  const input = [{ position: 0, rawName: 'мука пшеничная в/с', productId: 'p1', docQuantity: 1, docUnit: '', baseQuantity: 50, lineTotal: 1 }];
  expect(aliasUpdates([input], [flour]).size).toBe(0);
});

test('10 мешков по 50 кг — 500 кг, предупреждение снимается исправлением количества', () => {
  expect(packingWarning(dl({ baseQuantity: '10' }), 'кг')).toContain('ожидается 500 кг');
  expect(packingWarning(dl({}), 'кг')).toBeNull();
});

test('предупреждение о фасовке переводит мл в л и пропускает неоднозначные размеры', () => {
  const bottle = dl({ rawName: 'Вода 500 мл', docUnit: 'бут.', docQuantity: '12', baseQuantity: '12' });
  expect(packingWarning(bottle, 'л')).toContain('ожидается 6 л');
  for (const patch of [{ rawName: 'Ящик 12 × 500 мл' }, { docUnit: 'л' }, { rawName: 'Набор 1 л + 500 мл' }, { notGoods: true }]) {
    expect(packingWarning({ ...bottle, ...patch }, 'л')).toBeNull();
  }
});

test('дробный коэффициент пересчёта и ставка НДС парсятся и валидируются строками', () => {
  expect(parseFactor('0,5')).toBe(0.5);
  expect(parseFactor('0.25')).toBe(0.25);
  expect(parseFactor('0')).toBeNull();
  expect(parseVatRate('0')).toBe(0);
  expect(parseVatRate('20,5')).toBe(20.5);
  expect(parseVatRate('101')).toBeNull();
  expect(parseVatRate(' 10 % ')).toBe(10);
  expect(parseVatRate('1 0')).toBeNull();
  expect(parseFactor('1 2')).toBeNull();
  expect(lineUnitPrice(dl({baseQuantity:'5 0'}))).toBeNull();

  expect(validateLine(dl({ factorInput: '0', vatRateInput: '10' }))).toBe('Введите положительный коэффициент пересчёта');
  expect(validateLine(dl({ factorInput: '0,5', vatRateInput: '150' }))).toBe('Введите ставку НДС от 0 до 100%');
  expect(validateLine(dl({ factorInput: '0,5', vatRateInput: '20' }))).toBeNull();

  const [saved] = draftLinesToInput([dl({ factorInput: '0,5', vatRateInput: '10' })], new Map());
  expect(saved.meta?.factor).toBe(0.5);
  expect(saved.meta?.vatRate).toBe(10);

  const restored = lineToDraft({
    id: 'l1',
    expenseId: 'e1',
    position: 0,
    rawName: 'Соль',
    productId: 'p1',
    docQuantity: 2,
    docUnit: 'уп',
    baseQuantity: 1,
    lineTotal: 100,
    meta: { factor: 0.5, vat: 'gross', vatRate: 10 },
  });
  expect(restored.meta?.factor).toBe(0.5);
  expect(restored.meta?.vatRate).toBe(10);
});
