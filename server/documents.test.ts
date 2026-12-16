import { expect, test } from 'vitest';
import { sanitizeItems } from './documents';

const line = { rawName: 'Сахар', docQuantity: 10, docUnit: 'кг', lineTotal: 100, baseQuantity: 10, productId: 's' };
const header = { vendor: 'Склад', date: '2026-03-05', categoryId: 'food', amount: 100, confidence: 'high' };
const parse = (lines: unknown[], fields = {}) => sanitizeItems({items:[{...header, lines, ...fields}]}, [{id:'food',name:'Сырьё'}], new Set(['s']))[0];

test('пометка «все страницы» не отменяет явное расхождение количества листов',()=>{
  const scan = {items:[{...header, lines:[line], pages:'complete', pageCount:2, visiblePages:2}]};
  expect(()=>sanitizeItems(scan,[],new Set(),false,true)).toThrow(/часть документа/);
  expect(sanitizeItems(scan,[],new Set())).toHaveLength(1);
  expect(sanitizeItems(scan,[],new Set(),false,false,2)).toHaveLength(1);
  expect(()=>sanitizeItems(scan,[],new Set(),false,false,3)).toThrow(/часть документа/);
  expect(()=>sanitizeItems({items:[...scan.items,...scan.items]},[],new Set(),false,false,2)).toThrow(/разные документы/);
  expect(()=>parse([line],{pages:'complete',pageCount:3,visiblePages:2})).toThrow(/часть документа/);
  expect(sanitizeItems({items:[{...header,lines:[line],pages:'partial',positionCount:3}]},[],new Set(),true)).toHaveLength(1);
});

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

test('УПД: код килограмма и реальное количество 166 различаются по напечатанной цене', () => {
  const printed = {...line, unitPrice:100, unitPriceBasis:'net', vatMark:'22%', vatBasis:'gross', lineTotal:12200};
  const doc = (row:unknown) => parse([row],{amount:12200});
  const good = doc({...printed, docQuantity:100});
  expect(good.lines[0].reviewPrice).toBeUndefined();
  for (const unitPrice of [100, undefined]) {
    const bad = doc({...printed, unitPrice, docQuantity:166});
    expect(bad.lines[0].reviewPrice).toMatch(/кодом/);
    expect(bad.confidence).not.toBe('high');
  }
  const valid = parse([{...printed, docQuantity:166, lineTotal:20252}],{amount:20252});
  expect(valid.lines[0].reviewPrice).toBeUndefined();
  expect(valid.confidence).toBe('high');
});

test('страницу с промежуточным итогом и неполный список не сохраняем как целую покупку', () => {
  for (const fields of [{pages:'partial'}, {firstPosition:2,pages:'unknown'}, {positionCount:2}]) {
    expect(()=>parse([line], fields)).toThrow(/страниц/);
  }
  expect(parse([line,line],{pages:'complete',positionCount:2,firstPosition:1,amount:200}).lines).toHaveLength(2);
});

test('код товара не подменяет номер накладной', () => {
  const parsed = parse([{...line,sku:'М-204',vatBasis:'none'}],{documentNumber:'м-204'});
  expect(parsed.documentNumber).toBe('');
  expect(parsed.confidence).not.toBe('high');
  expect(parsed.lines[0].sku).toBe('М-204');
});
