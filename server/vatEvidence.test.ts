import { expect,test } from 'vitest';
import { sanitizeItems } from './documents';
import { readInvoiceTable, reconcileExcel } from './invoiceTable';
import { footerMatches, printedFooterRate } from './vatEvidence';

const row = {rawName:'Рукавицы M', docQuantity:5,docUnit:'уп',baseQuantity:5,vatBasis:'gross',lineTotal:550};
const lines = [row,{...row,rawName:'Рукавицы L',lineTotal:1100}];
const invoice = {vendor:'Учебный склад',currency:'RUB',date:'2026-03-05',categoryId:'test',amount:1650,confidence:'high',
  vatSummaryLabel:'Сумма НДС (10.0%)',vatSummaryAmount:150,vatSummarySingle:true,vatTotal:150,lines};
const read = (d:unknown) => sanitizeItems({items:[d]},[{id:'test',name:'Товары'}],new Set())[0].lines;
const rates = (fields={})=>read({...invoice,...fields}).map(l=>l.priceTerms?.vatRate);

test('подпись ставки из подвала, независимо проверены и строки, и Всего НДС',()=>{
  expect(rates()).toEqual([10,10]);
  expect(rates({vatTotal:undefined,vatSummaryLabel:'В том числе НДС 10,0 %:'})).toEqual([10,10]);
  expect(rates({lines:[{...row,vatBasis:undefined},lines[1]]})).toEqual([10,10]);
  expect(rates({vatSummaryLabel:'В т. ч. НДС 0%',vatTotal:0,vatSummaryAmount:0})).toEqual([0,0]);
  expect(printedFooterRate('НДС по ставке 5,5 %')).toBe(5.5);
});

test.each([
  {vatSummaryLabel:'Скидка 10%'}, {vatSummaryLabel:'НДС 10 рублей'}, {vatSummaryLabel:'НДС'},
  {vatSummaryLabel:'10%'}, {vatSummaryLabel:'НДС 10% + 22%'}, {vatSummaryLabel:'Сумма НДС (10%) 150'},
  {vatSummaryLabel:'НДС 110%'}, {vatSummaryLabel:'НДС (10%'}, {vatSummaryLabel:'НДС (0.1)'},
  {vatSummarySingle:false},{vatSummarySingle:undefined},{vatTotal:149.99},{vatSummaryAmount:150.01},
  {vatTotal:150.01,vatSummaryAmount:150.01},{vatSummaryAmount:'150'},{amount:1650.01},{vatSummaryAmount:null},
  {lines:[{...row,vatBasis:'none'},lines[1]]},{lines:[{...row,vatBasis:'net'},lines[1]]},
  {lines:[{...row,vatAmount:20},lines[1]]},{lines:[{...row,vatMark:'? %'},lines[1]]},
])('пропуск или противоречие %o не добавляет ставку',fields=>{
  expect(rates(fields)).toEqual([undefined,undefined]);
});

test('выделенная строка со своей ставкой имеет приоритет, остальные не получают общую',()=>{
  expect(rates({lines:[{...row,vatMark:'22%'},lines[1]]})).toEqual([22,undefined]);
  expect(rates({lines:[{...row,vatMark:'0%'},lines[1]]})).toEqual([0,undefined]);
  expect(rates({lines:[{...row,vatMark:'10%'},lines[1]]})).toEqual([10,10]);
});

test('разные ставки на двух страницах УПД, цена до налога проверяется с суммой к оплате',()=>{
  const mixed = read({...invoice,amount:1770,vatSummarySingle:false,pageCount:2,pages:'complete',visiblePages:2,lines:[
    {...row,netAmount:500,vatAmount:50,vatMark:'10%',vatBasis:undefined,unitPriceBasis:'net',unitPrice:100},
    {...row,lineTotal:1220,netAmount:1000,vatAmount:220,vatMark:'22%',vatBasis:undefined,unitPriceBasis:'net',unitPrice:200},
  ]});
  expect(mixed.map(l=>[l.lineTotal,l.priceTerms,l.reviewPrice])).toEqual([
    [550,{vat:'gross',vatRate:10},undefined],[1220,{vat:'gross',vatRate:22},undefined],
  ]);
});

test('проверяем напечатанные суммы, не угадываем процент, не подгоняем строку',()=>{
  const detail = (fields:object)=>read({...invoice,amount:550,vatSummarySingle:false,
    lines:[{...row,vatBasis:undefined,netAmount:500,vatAmount:50,...fields}]})[0];
  expect(detail({}).priceTerms).toEqual({vat:'gross'});
  expect(detail({vatMark:'22%'}).priceTerms).toEqual({vat:'gross'});
  expect(detail({vatMark:'10%',netAmount:undefined}).priceTerms).toEqual({vatRate:10});
  for (const fields of [{vatAmount:49.99},{vatBasis:'net'},{vatBasis:'none'}]) {
    const current = detail(fields);
    expect(current.lineTotal).toBe(550);
    expect(current.reviewPrice).toMatch(/НДС/);
  }
  expect(detail({vatAmount:0,netAmount:550,vatMark:'0%'}).priceTerms).toEqual({vatRate:0});
  expect(detail({vatAmount:0,netAmount:550,vatMark:'без ндс'}).priceTerms).toEqual({vat:'none'});
});

test('проверка налога до копейки допускает округление по строкам или один раз по счёту',()=>{
  const items = Array.from({length:3},()=>({lineTotal:0.06}));
  expect(footerMatches(items,0.18,10,0.02)).toBe(true);
  expect(footerMatches(items,0.18,10,0.03)).toBe(true);
  expect(footerMatches(items,0.18,10,0.01)).toBe(false);
  expect(footerMatches(items,0.18,10,0.04)).toBe(false);
});

test('нет прямой пометки об освобождении или указан налог в рублях',()=>{
  const detail = (fields:object)=>read({...invoice,amount:550,vatSummarySingle:false,
    lines:[{...row,vatBasis:'none',...fields}]})[0];
  expect(detail({}).priceTerms).toBeUndefined();
  expect(detail({vatMark:'Не облагается НДС'}).priceTerms).toEqual({vat:'none'});
  expect(detail({vatMark:'Без НДС',vatAmount:50}).reviewPrice).toMatch(/НДС/);
  expect(detail({vatBasis:'gross',vatMark:'10%',vatAmount:50}).priceTerms).toEqual({vat:'gross',vatRate:10});
  expect(detail({vatBasis:'gross',vatMark:'22%',vatAmount:50}).priceTerms).toEqual({vat:'gross'});
  expect(detail({vatBasis:'gross',vatMark:'22%',vatAmount:700}).reviewPrice).toMatch(/НДС/);
});

test('Excel отличает процент в заголовке от суммы налога и сверяет явные денежные колонки',()=>{
  const extract = (label:string, fields:string) => {
    const sheet = ['# Лист: Счёт','Товар\tЕд.\tКоличество\tСумма без НДС\t'+label+'\tСумма НДС\tСумма с НДС',
      'Кружки\tшт\t5\t'+fields+'\t550','Итого\t\t\t\t\t\t550'].join('\n');
    const raw = reconcileExcel({items:[{...invoice,amount:550}]},sheet);
    return read(raw!.items[0])[0];
  };
  for (const label of ['НДС, %','НДС %','НДС (%)','Ставка НДС, %','Налоговая ставка']) {
    expect(extract(label,'500\t10\t50').priceTerms).toEqual({vat:'gross',vatRate:10});
  }
  expect(extract('НДС','500\t10\t50').priceTerms).toEqual({vat:'gross'});
  expect(extract('НДС','500\t10%\t50').priceTerms).toEqual({vat:'gross',vatRate:10});
  expect(extract('НДС, %','500\t22\t50').priceTerms).toEqual({vat:'gross'});
  expect(extract('НДС, %','500\t10\t40').reviewPrice).toMatch(/НДС/);
});

test('подвал Excel проверяется по ячейкам, подсказка модели его не заменяет',()=>{
  const sheet = ['# Лист: Счёт','Артикул\tНазвание товара\tЕд. изм.\tКол-во\tЦена с НДС РУБ\tСумма с НДС РУБ\t% скидки',
    '01\tРукавицы M\tуп\t5\t110\t550\t20','02\tРукавицы L\tуп\t5\t220\t1100\t20',
    'Итого\t\t\t\t\t1650','Сумма НДС (10.0%)\t\t\t\t\t150','Всего НДС\t\t\t\t\t150'].join('\n');
  expect(readInvoiceTable(sheet)?.lines.map(l=>l.vatMark)).toEqual(['10%','10%']);
  const noLabel = sheet.replace('Сумма НДС (10.0%)','Включая НДС');
  const fromCells = reconcileExcel({items:[invoice]},noLabel);
  expect(fromCells).toBeDefined();
  expect(sanitizeItems(fromCells,[],new Set())[0].lines.map(l=>l.priceTerms)).toEqual([{vat:'gross'},{vat:'gross'}]);
  expect(readInvoiceTable(sheet.replace('Всего НДС\t\t\t\t\t150','Всего НДС\t\t\t\t\t145'))).toBeUndefined();
});

const gas = {rawName:'Смесь газовая',lineTotal:64900,docQuantity:22,docUnit:'шт',unitPrice:2950,vatMark:'22%',vatBasis:'gross'};
const added = {...invoice,amount:79178,vatSubtotal:64900,vatSummaryAmount:14278,vatTotal:14278,vatSummaryLabel:'Сумма НДС 22%:',lines:[gas]};
test('отдельный НДС начисляется один раз, с сохранением напечатанных сумм и ставки',()=>{
  for (const vatBasis of ['gross','net','unknown']) {
    const d = {...added,lines:[{...gas,vatBasis}]};
    const [l] = read(d);
    expect(l).toMatchObject({lineTotal:79178,printedTotal:64900,unitPrice:2950,unitPriceBasis:'net',
      priceTerms:{vat:'gross',vatRate:22},printedTerms:{vat:'net',vatRate:22}});
    expect(l.reviewPrice).toBeUndefined();
    expect(d.lines[0]).toEqual({...gas,vatBasis});
  }
  const [paid] = read({...added,lines:[{...gas,lineTotal:79178,unitPrice:3599,unitPriceBasis:'gross'}]});
  expect(paid.lineTotal).toBe(79178);
  expect(paid.printedTotal).toBeUndefined();
});

test('несогласованные подписи, ставки и суммы исключают автоматическое начисление налога',()=>{
  for(const fields of [{vatSummaryLabel:'В том числе НДС 22%'},{vatSummaryLabel:'Включая НДС 22%'},
    {vatSubtotal:64900.01},{vatSummarySingle:false},{vatSummaryAmount:14277.99},{vatTotal:14277.99},
    {vatSummaryLabel:'Сумма НДС'},{amount:79178.01},{vatSummaryLabel:'Сумма НДС 10%'}]) {
    for (const vatBasis of ['gross','net']) {
      const [l] = read({...added,...fields,lines:[{...gas,vatBasis}]});
      expect(l.lineTotal).toBe(64900);
      expect(l.printedTotal).toBeUndefined();
    }
  }
  for(const row of [{vatMark:'10%'},{vatMark:'без НДС',vatBasis:'none'},{hasDiscount:true},
      {vatAmount:14278.01},{netAmount:64899.99},{unitPrice:3000}]) {
    expect(read({...added,lines:[{...gas,...row}]})[0].lineTotal).toBe(64900);
  }
  expect(read({...added,vatSubtotal:undefined})[0].lineTotal).toBe(64900);
});

test('не распределяет копейку НДС между строками при округлении на уровне счёта',()=>{
  const small = {...gas,docQuantity:1,lineTotal:1.02,unitPrice:1.02,vatBasis:'net'};
  const pair = {...added,amount:2.49,vatSubtotal:2.04,vatSummaryAmount:0.45,vatTotal:0.45,lines:[small,small]};
  expect(read(pair).map(l=>l.lineTotal)).toEqual([1.02,1.02]);
  expect(read({...pair,amount:2.48,vatSummaryAmount:0.44,vatTotal:0.44}).map(l=>l.lineTotal)).toEqual([1.24,1.24]);
});

test('«В том числе» исправляет ошибочную метку net только при сверенных суммах',()=>{
  const lines = [1,2].map(i=>({...row,vatBasis:'net',vatMark:'10%',lineTotal:550*i,unitPrice:110*i,unitPriceBasis:'net'}));
  const fields={...invoice,lines,vatSummaryLabel:'В том числе НДС 10%:'};
  for (const vatSummaryLabel of ['В том числе НДС 10%:', 'В т. ч. НДС 10,0 %','Включая НДС (10%)']) {
    const result=read({...fields,vatSummaryLabel});
    expect(result.map(l=>[l.lineTotal,l.priceTerms,l.unitPriceBasis,l.reviewPrice])).toEqual([
      [550,{vat:'gross',vatRate:10},'gross',undefined],[1100,{vat:'gross',vatRate:10},'gross',undefined]]);
  }
  expect(lines[0].unitPriceBasis).toBe('net');
  for (const extra of [{vatSummaryLabel:'Сумма НДС 10%'},{vatSummaryAmount:149.99},{vatSummarySingle:false},
        {lines:[{...lines[0],netAmount:550},lines[1]]},{vatSubtotal:1500}]) {
    expect(read({...fields,...extra})[1].priceTerms?.vat).toBe('net');
  }
});
