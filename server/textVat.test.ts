import { expect, test } from 'vitest';
import { reconcileTextVat } from './textVat';
import { sanitizeItems } from './documents';

const flour = {rawName:'Мука пшеничная хлебопекарная в/с',docQuantity:100,docUnit:'кг',lineTotal:3300,productId:'abc'};
const gloves = {rawName:'Рукавицы защитные Тест-37',docQuantity:2,docUnit:'пары',lineTotal:240};
const rye = {rawName:'Мука ржаная обдирная',docQuantity:50,docUnit:'кг',lineTotal:2200};
const fields=(lines:Record<string,unknown>[])=>({items:[{currency:'RUB',amount:lines.reduce((s,l)=>s+Number(l.lineTotal),0),lines}]});
function parse(text:string, ...lines:Record<string,unknown>[]) {
  const parsed=reconcileTextVat(fields(lines),text);
  return sanitizeItems(parsed,[],new Set(['abc']),true)[0].lines;
}
const one = 'Счёт № УЧ-1712 от 16.12.2026. Поставщик ООО «Учебная мельница». 1. Мука пшеничная хлебопекарная в/с, 100 кг, цена за кг с НДС 33,00 руб., сумма с НДС 3300 руб., налоговая ставка 10%, сумма налога 300 руб. 2. Рукавицы защитные Тест-37, 2 пары, цена 120 руб., сумма 240 руб. Ставка налога во второй строке отсутствует. Итого по счёту к оплате 3540,00 руб.';
const two = 'Счёт № УЧ-1712-Б от 16.12.2026. ООО «Учебная мельница». Товар | Количество | Цена с НДС | Сумма с НДС\nМука пшеничная в/с | 100 кг | 33,00 | 3300,00\nМука ржаная обдирная | 50 кг | 44,00 | 2200,00\nИтого к оплате 5 500,00 руб.\nСумма НДС (10.0%) 500,00 руб.\nВсего НДС 500,00 руб.';
const wheat = {...flour,rawName:'Мука пшеничная в/с'};

test('известная мука с явной ставкой и новый товар без налога в тексте',()=>{
  for(const [a,b] of [[flour,gloves],[{...flour,vatMark:'22%'},{...gloves,vatBasis:'none',vatMark:'10%'}]]) {
    const [r1,r2] = parse(one,a,b);
    expect(r1.priceTerms).toEqual({vat:'gross',vatRate:10});
    expect(r1.productId).toBe('abc');
    expect(r2.priceTerms).toBeUndefined();
    expect(parse(one,b,a).map(l=>l.priceTerms)).toEqual([undefined,{vat:'gross',vatRate:10}]);
  }
});
test('итог по обеим строкам заметки с подписью процента в подвале',()=>{
  expect(parse(two,wheat,{...rye,vatMark:'10%'}).map(l=>l.priceTerms)).toEqual(Array(2).fill({vat:'gross',vatRate:10}));
  for(const s of [two.replace('(10.0%)',''),two.replace('500,00 руб.\nВсего','501,00 руб.\nВсего'),
    two.replace('Всего НДС 500','Всего НДС 499'),two.replace('5 500','5 000'),two.replace('Сумма НДС (10.0%)','Скидка 10%'),
    two+'\nНДС 22% 0,00',two.replace('обдирная','обдирная Без НДС')]){
    expect(parse(s,wheat,rye).map(l=>l.priceTerms?.vatRate)).toEqual([undefined,undefined]);
  }
});
test.each(['Скидка 10%','НДС 300 руб.','НДС 10% / 22%','цена без НДС', 'Характеристика 10%','Ставка не указана'])('без необоснованных процентов %s',other=>{
  const [result]=parse('Мука пшеничная в/с, сумма 3300 руб., '+other,{...wheat,vatMark:'10%'});
  expect(result.priceTerms?.vatRate).toBeUndefined();
  expect(result.priceTerms?.vat).not.toBe('none');
});
test('ставка и сумма налога в колонках имеют разный смысл, 0 % не значит освобождение',()=>{
  const text='Товар\tКоличество\tНДС, %\tСумма с НДС\nМука пшеничная в/с\t100\t10\t3300\nМука ржаная обдирная\t50\t0\t2200';
  expect(parse(text,wheat,rye).map(l=>l.priceTerms)).toEqual([{vat:'gross',vatRate:10},{vat:'gross',vatRate:0}]);
  expect(parse(text.replace('НДС, %','НДС'),wheat,rye).map(l=>l.priceTerms?.vatRate)).toEqual([undefined,undefined]);
});
test('не переносим данные между похожими позициями, расходами и повторяющимися названиями',()=>{
  const batch=fields([flour,gloves]).items;
  expect(reconcileTextVat({items:[...batch,...batch]},one)).toBeUndefined();
  expect(parse(one,flour,flour).map(l=>l.priceTerms)).toEqual([undefined,undefined]);
  expect(parse(one,{...flour,lineTotal:330},gloves)[0].priceTerms).toBeUndefined();
  expect(reconcileTextVat(null,'Список')).toBeUndefined();
  expect(reconcileTextVat(fields([flour]),'x'.repeat(20001))).toBeUndefined();
});

test('текстовый счёт с отдельным подытогом и НДС сверху сверяется с введёнными цифрами',()=>{
  const note = 'Товар | Количество | Ед. | Цена | Сумма\nСмесь газовая | 22 | шт | 2950,00 | 64900,00\nИтого: 64 900,00 руб.\nСумма НДС 22%: 14 278,00 руб.\nВсего к оплате: 79 178,00 руб.';
  const source = {items:[{amount:79178,currency:'RUB',vatSummarySingle:true,vatSubtotal:64900,vatSummaryLabel:'Сумма НДС 22%',vatSummaryAmount:14278,
    lines:[{rawName:'Смесь газовая',lineTotal:64900,docQuantity:22,docUnit:'шт',vatBasis:'gross',vatMark:'18%',unitPrice:2950}]}]};
  const read=(s:string)=>sanitizeItems(reconcileTextVat(source,s),[],new Set(),true)[0].lines[0];
  for(const raw of [note,note.replace('Итого:', 'Итого без НДС:').replace('| Сумма\n','| Сумма без НДС\n')]) {
    expect(read(raw)).toMatchObject({lineTotal:79178,printedTotal:64900,priceTerms:{vat:'gross',vatRate:22},printedTerms:{vat:'net',vatRate:22}});
  }
  for(const raw of [note.replace('Сумма НДС','В том числе НДС'),note.replace('14 278,00','14 278,01'),
    note.replace('64 900,00','64 899,99'),note.replace('Итого:', 'Учтено:'),note.replace('22%', '10%'),
    note.replace('Цена |','Цена с НДС |'),note.replace('79 178,00','79 178,01'),note+'\nСкидка 10 руб.']) {
    expect(read(raw).lineTotal).toBe(64900);
  }
});
