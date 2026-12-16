import {expect, test} from 'vitest';
import type {Draft, DraftLine, Product} from '../types';
import {compareSource} from './sourceReview';

const flour:Product = {id:'f',name:'Мука',unit:'кг',aliases:[],createdAt:0};
const item:DraftLine = {
  key:'a',savedId:'row-01',rawName:'Мука пшеничная',productId:'f',notGoods:false,docQuantity:'100',
  docUnit:'кг',baseQuantity:'100',lineTotal:'3300,00',meta:{category:'Продукты',categorySource:'manual'},
};
const printed = {rawName:item.rawName, docQuantity:100,docUnit:'кг',baseQuantity:100,lineTotal:3300,
  priceTerms:{vat:'gross' as const, vatRate:10}, unitPrice:30, unitPriceBasis:'net' as const};
const read:DraftLine = {...item, key:'ocr',savedId:undefined,productId:null,
  meta:{...printed.priceTerms, recognized:printed}};
const doc = (line:DraftLine, fields:Partial<Draft> = {}):Draft => ({
  key:'k',date:'2026-01-02',documentNumber:'A-1', vendor:'ООО «Учебный пример»',amount:line.lineTotal,
  description:'',categoryId:'d',sourceType:'image', sourceFileName:'a.jpg', aiConfidence:'high',
  isPurchase:true,lines:[line],...fields,
});
const inspect = (before:DraftLine,after:DraftLine) => compareSource(doc(before),[doc(after)],[flour]).entries[0];

test('предложение по НДС не меняет исходный документ, привязку, категорию и цену', () => {
  const change = inspect(item,read);
  expect(change.proposed).toEqual({...item,meta:{...item.meta,vat:'gross',vatRate:10}});
  expect(item.meta?.vat).toBeUndefined();
  expect(inspect(item,{...read,meta:{vat:'none'}}).proposed?.meta).toMatchObject({vat:'none'});
  expect(inspect(item,{...read,meta:{vat:'gross',vatRate:0}}).proposed?.meta).toMatchObject({vat:'gross',vatRate:0});
  expect(inspect(read,read)).toBeUndefined();
});

test.each([
  {date:'2026-01-03'}, {vendor:'Другой'}, {documentNumber:'Б-2'}, {documentNumber:''},
  {amount:'3300,01'}, {lines:[read,read]}, {aiConfidence:'low' as const},
  {lines:[{...read,rawName:'Мука ржаная'}]}, {lines:[{...read,docUnit:'т'}]},
])('состав и реквизиты обязательны для сверки %j', patch => {
  expect(compareSource(doc(item),[doc(read,patch)],[flour]).problem).toBeTruthy();
});

test('идентификация по ИНН при переименовании, запрет подмены поставщика с тем же названием', () => {
  const d = doc(item,{vendorInn:'0000000000'});
  expect(compareSource(d,[doc(read,{vendorInn:'1111111111'})],[flour]).problem).toBeTruthy();
  expect(compareSource(d,[doc(read,{vendorInn:'0000000000',vendor:'Мельница'})],[flour]).entries[0].proposed).toBeDefined();
  expect(compareSource(d,[doc(read),doc(read)],[flour]).problem).toBeTruthy();
});

test('расхождение ставки и ручные правки не заменяются новой версией', () => {
  for (const before of [
    {...item,meta:{vat:'none' as const}}, {...item,meta:{vat:'net' as const}},
    {...item,meta:{vatRate:22}}, {...item,vatRateInput:'5'}, {...item,meta:{sku:'F02'}},
  ]) expect(inspect(before,{...read,meta:{...read.meta,sku:'F01'}}).proposed).toBeUndefined();
  for (const meta of [{vatRate:10},{vat:'gross' as const},undefined]) expect(inspect(item,{...read,meta}).proposed).toBeUndefined();
});

test('сверка нескольких ставок переносит ставку по самой строке, а не по её номеру', () => {
  const salt = {...item, key:'b',rawName:'Соль'};
  const second = {...read,rawName:'Соль',meta:{vat:'none' as const}};
  const before = doc(item,{amount:'6600',lines:[item,salt]});
  const after = doc(read,{amount:'6600',lines:[second,read]});
  const audit = compareSource(before,[after],[flour]);
  expect(audit.entries.map(r=>[r.proposed?.rawName,r.proposed?.meta?.vat])).toEqual([['Мука пшеничная','gross'],['Соль','none']]);
  const duplicates = compareSource({...before,lines:[item,item]},[{...after,lines:[read,read]}],[flour]);
  expect(duplicates.entries).toHaveLength(2);
  expect(duplicates.entries.every(row=>!row.proposed)).toBe(true);
});

test('поправку количества можно предложить только по цене, подтверждающей сумму с НДС', () => {
  const before = {...item,docQuantity:'166',baseQuantity:'166',meta:{reviewPrice:'ОКЕИ'}};
  const fixed = inspect(before,read).proposed;
  expect(fixed).toMatchObject({docQuantity:'100',baseQuantity:'100',lineTotal:'3300,00',savedId:'row-01'});
  expect(fixed?.meta?.reviewPrice).toBeUndefined();
  expect(before.docQuantity).toBe('166');
  for (const old of [{...before,productId:null}, {...before,meta:{quantityCheck:'ok'}}, {...before,baseQuantity:'10'}]) {
    expect(inspect(old,read).proposed).toBeUndefined();
  }
  for (const unitPrice of [undefined,31,300,0]) {
    const next = {...read,meta:{...read.meta,recognized:{...printed,unitPrice}}};
    expect(inspect(before,next).proposed).toBeUndefined();
  }
  expect(inspect(item,{...read,docQuantity:'166'}).proposed).toBeUndefined();
});
