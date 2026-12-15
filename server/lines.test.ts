import { expect, test } from 'vitest';
import { linesMismatch, reconcileVatLines, sanitizeLines } from './lines';

const ids = new Set(['p-flour']);
const line = (over: Record<string, unknown>) => ({
  rawName: 'Мука в/с мешок 50 кг',
  docQuantity: 10,
  docUnit: 'меш',
  baseQuantity: 500,
  lineTotal: 13750,
  productId: 'p-flour',
  notGoods: false,
  suggestedName: '',
  suggestedUnit: '',
  ...over,
});

test('известный товар сохраняется', () => {
  expect(sanitizeLines([line({})], ids)[0]).toMatchObject({ productId: 'p-flour', baseQuantity: 500, lineTotal: 13750 });
});

test('неизвестный productId становится null, предложение нового товара сохраняется', () => {
  const [l] = sanitizeLines([line({ productId: 'выдуманный', suggestedName: 'Мука пшеничная в/с', suggestedUnit: 'кг' })], ids);
  expect(l.productId).toBeNull();
  expect(l.suggestedName).toBe('Мука пшеничная в/с');
  expect(l.suggestedUnit).toBe('кг');
});

test('недопустимая единица предложения отбрасывается', () => {
  expect(sanitizeLines([line({ productId: '', suggestedName: 'X', suggestedUnit: 'мешок' })], ids)[0].suggestedUnit).toBe('');
});

test('baseQuantity <= 0 становится null', () => {
  expect(sanitizeLines([line({ baseQuantity: 0 })], ids)[0].baseQuantity).toBeNull();
  expect(sanitizeLines([line({ baseQuantity: -3 })], ids)[0].baseQuantity).toBeNull();
});

test('отрицательная сумма отбрасывает строку', () => {
  expect(sanitizeLines([line({ lineTotal: -10 })], ids)).toEqual([]);
});

test('строка без названия отбрасывается', () => {
  expect(sanitizeLines([line({ rawName: '  ' })], ids)).toEqual([]);
});

test('«не товар» не привязывается к справочнику', () => {
  const [l] = sanitizeLines([line({ rawName: 'Доставка', notGoods: true })], ids);
  expect(l.notGoods).toBe(true);
  expect(l.productId).toBeNull();
});

test('мусор вместо массива — пустой список', () => {
  expect(sanitizeLines('нет', ids)).toEqual([]);
});

test('распознанные условия сохраняются как подсказки, включая ставку 0', () => {
  const [recognized, unknown] = sanitizeLines([
    line({ vatBasis: 'gross', vatMark: '0%', freightBasis: 'none', discountBasis: 'applied', finalTotal: true }),
    line({ vatBasis: 'unknown', vatRate: '0', freightBasis: 'unknown', discountBasis: 'unknown' }),
  ], ids);
  expect(recognized.priceTerms).toEqual({ vat: 'gross', vatRate: 0 });
  expect(unknown.priceTerms).toBeUndefined();
});

test('налоговая ставка принадлежит строке, применима к услугам и не выводится из суммы', () => {
  const values = [
    { vatMark: 'Налоговая ставка: 10%', vatBasis: 'gross' },
    { vatMark: '22 %', vatBasis: 'net', notGoods: true },
    { vatMark: '5,5%' }, { vatMark: '0%' },
    { vatMark: 'Без налога (НДС)', vatBasis: 'none' },
    { vatMark: '1 200,00 ₽' }, { vatMark: '10% / 22%' }, { vatMark: '101%' },
    { vatBasis: 'gross', vatRate: 22 }, { vatBasis: 'none', vatMark: '10%' },
  ];
  expect(sanitizeLines(values.map(line), ids).map(l => l.priceTerms)).toEqual([
    { vat: 'gross', vatRate: 10 }, { vat: 'net', vatRate: 22 },
    { vatRate: 5.5 }, { vatRate: 0 }, { vat: 'none' },
    undefined, undefined, undefined, { vat: 'gross' }, undefined,
  ]);
});

test('linesMismatch: даже копейка требует сверки', () => {
  const ls = sanitizeLines([line({ lineTotal: 13750 }), line({ rawName: 'Доставка', lineTotal: 1200, notGoods: true })], ids);
  expect(linesMismatch(ls, 14951.5)).toBe(true);
  expect(linesMismatch(ls, 14950.01)).toBe(true);
  expect(linesMismatch(ls, 14950)).toBe(false);
});

test('linesMismatch: без строк — нет расхождения', () => {
  expect(linesMismatch([], 100)).toBe(false);
});

test('reconcileVatLines: начисляет только явно указанный налог на сумму до НДС, если итог совпал', () => {
  const vat22 = sanitizeLines([
    line({ rawName: 'Аргон', lineTotal: 4800, vatBasis: 'net', vatMark: '22%' }),
    line({ rawName: 'Смесь', lineTotal: 64900, vatBasis: 'net', vatMark: '22%' }),
  ], ids);
  const res22 = reconcileVatLines(vat22, 85034);
  expect(res22.map((l) => [l.lineTotal, l.priceTerms])).toEqual([
    [5856, { vat: 'gross', vatRate: 22 }],
    [79178, { vat: 'gross', vatRate: 22 }],
  ]);

  const vat5 = sanitizeLines([
    line({ rawName: 'А', lineTotal: 100000, vatBasis: 'net', vatMark: '5%' }),
    line({ rawName: 'Б', lineTotal: 63098.4, vatBasis: 'net', vatMark: '5%' }),
  ], ids);
  const res5 = reconcileVatLines(vat5, 171253.32);
  expect(Math.round(res5.reduce((s, l) => s + l.lineTotal * 100, 0))).toBe(17125332);
  expect(res5[0].priceTerms).toEqual({ vat: 'gross', vatRate: 5 });

  const mismatch = sanitizeLines([line({ lineTotal: 351932 })], ids);
  expect(reconcileVatLines(mismatch, 110600)).toEqual(mismatch);
});
