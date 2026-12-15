import { expect, test } from 'vitest';
import { sanitizeItems } from './documents';

const line = { rawName: 'Сахар', docQuantity: 10, docUnit: 'кг', lineTotal: 100, baseQuantity: 10, productId: 's' };
const header = { vendor: 'Склад', date: '2026-03-05', categoryId: 'food', amount: 100, confidence: 'high' };
const parse = (lines: unknown[], fields = {}) => sanitizeItems({items:[{...header, lines, ...fields}]}, [{id:'food',name:'Сырьё'}], new Set(['s']))[0];

test.each([{}, {vatBasis:'none',vatMark:'без НДС'}, {vatBasis:'net'}, {vatMark:'10%'}, {vatBasis:'gross',vatMark:'10%'}])('разница в 10 процентов не даёт оснований изменять НДС %o', terms => {
  const item = parse([{...line,...terms}], {amount:110});
  expect(item.lines[0].lineTotal).toBe(100);
  expect(item.confidence).not.toBe('high');
});

test('в одном документе разные ставки и необлагаемая строка сохраняют исходные значения', () => {
  const lines = [
    {...line,vatBasis:'net',vatMark:'10%'}, {...line,vatBasis:'net',vatMark:'22%'},
    {...line,vatBasis:'none',vatMark:'без НДС'}, {...line,vatBasis:'gross',vatMark:'0%'},
  ];
  const item = parse(lines,{amount:432});
  expect(item.lines.map(l=>l.lineTotal)).toEqual([110,122,100,100]);
  expect(item.lines[0]).toMatchObject({printedTotal:100,printedTerms:{vat:'net',vatRate:10},priceTerms:{vat:'gross',vatRate:10}});
  expect(item.lines[2].priceTerms).toEqual({vat:'none'});
  expect(item.lines[3].priceTerms).toEqual({vat:'gross',vatRate:0});
  expect(parse(lines,{amount:432.01}).lines.map(l=>l.lineTotal)).toEqual([100,100,100,100]);
});

test('не читаем числа из пропусков, булевых значений и неподдерживаемых возвратов', () => {
  for (const lineTotal of [null, true, '', -1, 0.001, NaN, Infinity]) expect(()=>parse([line,{...line,lineTotal}])).toThrow();
  expect(()=>parse([line], {amount: false})).toThrow();
  expect(()=>parse([line], {currency: 'OTHER'})).toThrow();
  expect(()=>parse(Array(201).fill(line))).toThrow(/200/);
  expect(()=>sanitizeItems({items:Array(51).fill({...header,lines:[line]})}, [], new Set())).toThrow(/50/);
});

test('неверная дата и направление требуют проверки, неизвестное количество понижает доверие', () => {
  const item = parse([{...line,docQuantity:0}],{date:'2026-02-31',categoryId:'other'});
  expect(item).toMatchObject({date:'',categoryId:'',confidence:'low'});
  expect(item.lines[0].docQuantity).toBeNull();
});

test('пропуск трёх разрядов распознаётся даже при правильной сумме документа', () => {
  const item = parse([{...line, docQuantity:2, unitPrice:85, lineTotal:170000}],{amount:170000});
  expect(item.lines[0].reviewPrice).toMatch(/количество/);
  expect(item.confidence).not.toBe('high');
  const ok = parse([{...line,unitPrice:10,unitPriceBasis:'net',vatMark:'10%',vatBasis:'gross',lineTotal:110}], {amount:110});
  expect(ok.lines[0].reviewPrice).toBeUndefined();
  expect(ok.confidence).toBe('high');
});
