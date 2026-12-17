import { expect, test } from 'vitest';
import ExcelJS from 'exceljs';
import { readInvoiceTable, reconcileExcel } from './invoiceTable';
import { xlsxToText } from './xlsx';
import { sanitizeItems } from './documents';

const headers = ['№ п/п','Артикул','Наименование товара','Код единицы','Ед. изм.','Кол-во','Цена с НДС','Ставка НДС','Сумма НДС','Сумма с НДС, руб.'];
const lines = [
  [1,'Т-11','Мука пшеничная в/с',166,'кг',100,31.6,0.1,287.27,3160],
  [2,'Т-12','Шпатель',796,'шт',2,110,'0%',0,220],
  [3,'','Доставка',876,'усл',1,80,'Без НДС',0,80],
  [4,'','Термометр',796,'шт',2,122,'',44,244],
];
const item = { amount:3704,currency:'RUB',vendor:'Тест',documentNumber:'01',date:'2026-12-01',categoryId:'x',confidence:'high',
  lines:[{rawName:'Термометр',docQuantity:45,vatMark:'22%',lineTotal:244}, {rawName:'Доставка',notGoods:true,lineTotal:80},
    {rawName:'Мука пшеничная в/с',docQuantity:166,baseQuantity:166,sku:'Т-11',lineTotal:3160,productId:'flour' }] };
const tab = (rows:unknown[][]=lines,h=headers)=>'# Лист: Счёт\n'+[h,...rows,['Всего к оплате','','','','','','','','',3704]].map(row=>row.join('\t')).join('\n');

const invoice = (tax = 'В том числе НДС:', amount = '220', total = '1220') => [
  '# Лист: Счёт',
  '№\tТовары (работы, услуги)\tКол-во\tЕд.\tЦена\tСумма',
  '1\tСтаканы\t10\tуп.\t73.8\t738',
  '2\tКрышки\t2\tуп.\t241\t482',
  '\t\t\t\tИтого:\t1220',
  '\t\t\t\t'+tax+'\t'+amount,
  '\t\t\t\tВсего к оплате:\t'+total,
  'Всего наименований 2, на сумму 1220 руб.',
  'Руководитель\t\tПодпись',
].join('\n');

test('обычный счёт с суммой налога в подвале не наследует процент и неверные цены модели',()=>{
  const parsed = reconcileExcel({items:[{...item,amount:1220,lines:[{rawName:'Стаканы',lineTotal:738,unitPrice:76,vatMark:'18%'}]}]},invoice());
  const rows = sanitizeItems(parsed,[{id:'x',name:'Сырьё'}],new Set())[0].lines;
  expect(rows.map(r=>[r.docQuantity,r.docUnit,r.unitPrice,r.lineTotal,r.priceTerms,r.reviewPrice])).toEqual([
    [10,'уп.',73.8,738,{vat:'gross'},undefined],
    [2,'уп.',241,482,{vat:'gross'},undefined],
  ]);
});

test('общая ставка должна быть явно напечатана и согласована с итогом',()=>{
  for (const label of ['В том числе НДС (22%):','В т.ч. НДС 22 %','Включая НДС 22%']) {
    expect(readInvoiceTable(invoice(label))?.lines.map(x=>x.vatMark)).toEqual(['22%','22%']);
  }
  expect(readInvoiceTable(invoice('В том числе НДС 18%'))?.lines.map(x=>x.vatMark)).toEqual(['','']);
  expect(readInvoiceTable(invoice('Без налога (НДС)',''))?.lines.map(x=>x.vatBasis)).toEqual(['none','none']);
  expect(readInvoiceTable(invoice('В том числе НДС 0%','0'))?.lines.map(x=>x.vatMark)).toEqual(['0%','0%']);
  expect(readInvoiceTable(invoice('Налог дополнительно'))).toBeUndefined();
  expect(readInvoiceTable(invoice().replace('Всего к оплате:','Итого без НДС:'))).toBeUndefined();
  expect(()=>readInvoiceTable(invoice('В том числе НДС','220','1230'))).toThrow(/расходятся/);
});

test('разреженная таблица с объединёнными ячейками и формулой цены',async()=>{
  const book = new ExcelJS.Workbook();
  const s = book.addWorksheet('Счёт');
  for (const [i,row] of invoice().split('\n').slice(1).entries()) {
    for (const [k,v] of row.split('\t').entries()) if (v) {
      s.getCell(i+7,[2,4,25,28,30,34][k]).value = /^\d+(?:\.\d+)?$/.test(v) ? Number(v) : v;
    }
  }
  s.mergeCells('D7:X7');s.mergeCells('D8:X8');s.mergeCells('D9:X9');
  s.getCell('AH10').value = {formula:'SUM(AH8:AH9)',result:1220};
  const text = await xlsxToText(Buffer.from(await book.xlsx.writeBuffer()));
  expect(readInvoiceTable(text)?.lines.map(l=>l.lineTotal)).toEqual([738,482]);
});

test('считывает исходные строки из XLSX с результатами формул и процентным форматом независимо от перестановки и пропусков в ответе',async()=>{
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Счёт');
  sheet.addRows([['Поставщик','Тест'],headers,...lines,['Итого','','','','','','','','',{formula:'SUM(J3:J6)',result:3704}]]);
  sheet.getCell('H3').numFmt = '0%';
  const text = await xlsxToText(Buffer.from(await book.xlsx.writeBuffer()));
  const parsed = reconcileExcel({items:[item]},text);
  const expense = sanitizeItems(parsed,[{id:'x',name:'Сырьё'}],new Set(['flour']))[0];
  expect(expense.lines).toHaveLength(4);
  expect(expense.lines[0]).toMatchObject({rawName:'Мука пшеничная в/с',sku:'Т-11',docQuantity:100,baseQuantity:100,lineTotal:3160,
    productId:'flour',unitPrice:31.6,priceTerms:{vat:'gross',vatRate:10}});
  expect(expense.lines[1].priceTerms).toEqual({vat:'gross',vatRate:0});
  expect(expense.lines[2]).toMatchObject({notGoods:true,priceTerms:{vat:'none'}});
  expect(expense.lines[3].priceTerms).toEqual({vat:'gross'});
  expect(expense.confidence).not.toBe('high');
});

test('при повторе товара, отличающемся артикуле или сумме модель не переносит старую связь',()=>{
  const flour = item.lines[2];
  for (const hints of [[flour,flour],[{...flour,sku:'Т-99'}],[{...flour,lineTotal:3000}]]) {
    expect(reconcileExcel({items:[{...item,lines:hints}]},tab())?.items[0].lines[0].productId).toBeUndefined();
  }
});

test('получает ставку из обозначенного процента, не использует сумму налога и не угадывает формат',()=>{
  const unknown = readInvoiceTable(tab())!;
  expect(unknown.lines.map(l=>l.vatMark)).toEqual(['','0%','Без НДС','']);
  const header = headers.map(x=>x==='Ставка НДС'?'НДС':x);
  expect(readInvoiceTable(tab(lines,header))?.lines.map(l=>l.vatMark)).toEqual(['','0%','Без НДС','']);
  const noRate = headers.map(x=>x==='Ставка НДС'?'Налог':x);
  expect(readInvoiceTable(tab(lines,noRate))?.lines.map(l=>l.vatMark)).toEqual(['','','','']);
});

test('одна таблица с двумя явными итогами проверяется в копейках',()=>{
  expect(()=>readInvoiceTable(tab().replace('3704','3704,01'))).toThrow(/не сходятся/);
  expect(()=>reconcileExcel({items:[{...item,amount:3703.99}]},tab())).toThrow(/отличается/);
  expect(readInvoiceTable(tab().replace('3160','3\u00a0160,00').replace('3704','3 704,00 ₽'))?.total).toBe(3704);
});

test('многолистовая книга, разные валюты, нечитаемая разметка или частичный документ не дают ложных гарантий',()=>{
  const text = tab();
  for (const value of [text+'\n'+text, text.replace('Код единицы','Кол-во'),text.replace('Сумма с НДС','Сумма без НДС'),
    text.replace('Термометр',''),text.replace('Всего к оплате','Итого по листу'),text.replace('100\t31.6','нет\t31.6'),
    text.replace('\n2\t','\n5\t'),text+'\n'+lines[0].join('\t')]) expect(readInvoiceTable(value),value).toBeUndefined();
  for (const items of [[item,item],[],[{...item,pages:'partial'}],[{...item,currency:'OTHER'}]]) {
    expect(reconcileExcel({items},text)).toBeUndefined();
  }
});

test('счёт 1С с НДС сверх стоимости подтверждается по строкам и обоим итогам',()=>{
  const source = invoice('Сумма НДС 22%','268.40','1488.40').replace('на сумму 1220','на сумму 1488,40');
  for (const raw of [source,source.replace('Цена\tСумма','Цена без НДС\tСумма без НДС').replace('Итого:','Итого без НДС:')]) {
    const parsed = reconcileExcel({items:[{...item,amount:1488.40,vatSubtotal:3,vatSummaryLabel:'Сумма НДС 10%',vatSummarySingle:true}]},raw);
    const rows = sanitizeItems(parsed,[{id:'x',name:'Сырьё'}],new Set())[0].lines;
    expect(rows.map(l=>[l.lineTotal,l.printedTotal,l.priceTerms,l.reviewPrice])).toEqual([
      [900.36,738,{vat:'gross',vatRate:22},undefined],[588.04,482,{vat:'gross',vatRate:22},undefined]]);
  }
  for (const raw of [source.replace('22%','10%'),source.replace('268.40','268.39'),source.replace('Сумма НДС','В том числе НДС'),
      source.replace('Цена\tСумма','Цена с НДС\tСумма'),source.replace('Итого:', 'Итого с НДС:')]) {
    expect(()=>readInvoiceTable(raw)).toThrow(/расходятся/);
  }
  expect(readInvoiceTable(source.split('Сумма НДС')[0].replace('Итого:', 'Итого без НДС:'))).toBeUndefined();
});

test('«Код» рядом с единицей в УПД не становится артикулом 166',()=>{
  const noSku = tab().replace('Артикул','Примечание').replace('Код единицы','Код');
  expect(readInvoiceTable(noSku)?.lines.map(l=>l.sku)).toEqual(['','','','']);
  const codes = invoice().replace('Товары (работы, услуги)','Код\tТовар (Услуга)').replace('1\tСтаканы','1\t0007\tСтаканы')
    .replace('2\tКрышки','2\t0202\tКрышки').replaceAll('\n\t\t\t\t','\n\t\t\t\t\t');
  expect(readInvoiceTable(codes)?.lines.map(l=>l.sku)).toEqual(['0007','0202']);
});
