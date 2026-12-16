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
