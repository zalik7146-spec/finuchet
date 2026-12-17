import {expect, test} from 'vitest';
import {assignDraftProduct, draftIssue, editMainQuantity, fillMissingVat, includedAfterReading, inclusiveVatDraft, needsVat, quantityPatch, vatAdjustment} from './draftEditing';
import {emptyLine} from './extract';

test('массовое заполнение охватывает пропуски и сохраняет смешанные ставки, 0% и освобождение',()=>{
  const base = emptyLine();
  for (const meta of [{vat:'gross',vatRate:0},{vat:'gross',vatRate:10},{vat:'none'}, {vat:'net',vatRate:10}] as const) {
    const line = {...base, meta};
    expect(fillMissingVat(line,'gross','22')).toEqual(line);
    expect(needsVat(line)).toBe(false);
  }
  expect(fillMissingVat({...base,meta:{vatRate:10}},'none','').meta).toEqual({vatRate:10});
  expect(fillMissingVat({...base,meta:{vat:'net'}},'gross','10').meta).toEqual({vat:'net'});
  expect(fillMissingVat({...base,notGoods:true},'gross','10').meta).toEqual({vat:'gross',vatRate:10});
  expect(fillMissingVat(base,'none','').meta?.vat).toBe('none');
  expect(fillMissingVat(base,'gross','bad')).toEqual(base);
});

test('уточнение названия нового товара сохраняет введённый пересчёт и количество',()=>{
  const line = {...emptyLine(), rawName:'Фасоль', newProduct:{name:'Фасоль',unit:'кг' as const},
    docQuantity:'2', docUnit:'ящ', baseQuantity:'20', factorInput:'10', meta:{factor:10}};
  const updated = {...line,...assignDraftProduct(line,'Фасоль белая')};
  expect(updated).toEqual({...line,newProduct:{name:'Фасоль белая',unit:'кг'}});
});

test('уточнение веса в основной строке сохраняет исходное чтение и не меняет число упаковок',()=>{
  const recognized = {rawName:'Капуста',docQuantity:166,baseQuantity:166,docUnit:'кг',lineTotal:17270};
  const l = {...emptyLine(),savedId:'old',docUnit:'кг',docQuantity:'166',baseQuantity:'166',meta:{recognized}};
  expect({...l,...editMainQuantity(l,'кг','100')}).toMatchObject({docQuantity:'100',baseQuantity:'100',meta:{recognized}});
  expect(editMainQuantity({...l,docUnit:'кор'},'кг','100')).toEqual({baseQuantity:'100'});
  expect(editMainQuantity({...l,meta:{factor:10}},'кг','100')).toEqual({baseQuantity:'100'});
});

test('правка документа не переносит коэффициент на новую единицу',()=>{
  const l = {...emptyLine(), rawName:'Мука', docUnit:'меш', docQuantity:'2', baseQuantity:'100', meta:{factor:50}};
  expect(quantityPatch(l,'кг','меш','3')).toMatchObject({baseQuantity:'150',meta:{factor:50}});
  expect(quantityPatch(l,'кг','кор','3')).toMatchObject({baseQuantity:'',meta:{factor:undefined}});
  expect(quantityPatch(l,'кг','кг','3')).toMatchObject({baseQuantity:'3',meta:{factor:undefined}});
  expect(quantityPatch(l,'кг','т','3')).toMatchObject({baseQuantity:'3000',meta:{factor:1000}});
});

test('ручной выбор справочника снимает сомнение в товаре и оставляет контроль арифметики',()=>{
  const item = {...emptyLine(), rawName:'Сыр', docUnit:'кг', docQuantity:'3', lineTotal:'300', catalogIssue:'Укажите товар',meta:{reviewProduct:'Укажите товар',reviewPrice:'Пересчитать'}};
  const p = {id:'p', name:'Сыр Гауда',unit:'кг' as const, aliases:[], createdAt:0};
  const next = {...item,...assignDraftProduct(item,p.name,p)};
  expect(next.baseQuantity).toBe('3');
  expect(next.catalogIssue).toBeUndefined();
  expect(next.meta?.reviewProduct).toBeUndefined();
  expect(draftIssue(next,p)?.text).toBe('Пересчитать');
});

test('налог сверху можно учесть в черновике только при точном совпадении всей разницы',()=>{
  const recognized = {rawName:'Смесь',docQuantity:22,docUnit:'шт',baseQuantity:22,lineTotal:64900,priceTerms:{vat:'net' as const,vatRate:22}};
  const line = {...emptyLine(),rawName:'Смесь',docQuantity:'22',lineTotal:'64900',meta:{recognized,vatRate:22,vat:'gross' as const,confirmed:true}};
  const result=vatAdjustment([line],79178);
  expect(result).toMatchObject({rate:22,tax:14278});
  expect(result?.updated[0].meta).toMatchObject({vat:'gross',vatRate:22,confirmed:true,recognized});
  expect(includedAfterReading(result!.updated)).toBe(14278);
  expect(includedAfterReading([line])).toBe(0);
  expect(line.lineTotal).toBe('64900');
  expect(line.meta.confirmed).toBe(true);
  expect(vatAdjustment(result!.updated,79178)).toBeUndefined();
  for (const total of [64900,79178.01,79177.99]) expect(vatAdjustment([line],total)).toBeUndefined();
  for (const meta of [{vat:'none' as const},{vatRate:0},{vatRate:undefined},{vatRate:10},{reviewPrice:'Сверьте цену'},
    {recognized:{...recognized,priceTerms:{vatRate:10}}}]) {
    expect(vatAdjustment([line,{...line,meta:{...line.meta,...meta}}],158356)).toBeUndefined();
  }
  expect(vatAdjustment([{...line,vatRateInput:'10'}],79178)).toBeUndefined();
  expect(vatAdjustment([line,line],158356)?.tax).toBe(28556);
});

test('уточнение «НДС уже включён» сохраняет суммы, артикулы и привязки, смешанный счёт не меняет',()=>{
  const line={...emptyLine(),productId:'flour',lineTotal:'110,00',meta:{vat:'net' as const,vatRate:10,sku:'a',confirmed:true}};
  const before=[line,{...line,lineTotal:'220,00'}];
  const changed=inclusiveVatDraft(before);
  expect(changed?.updated).toEqual(before.map(l=>({...l,meta:{...l.meta,vat:'gross'}})));
  expect(line.meta.vat).toBe('net');
  expect(inclusiveVatDraft(changed!.updated)).toBeUndefined();
  for (const meta of [{vat:'gross' as const},{vat:'none' as const},{vatRate:20},{vatRate:undefined},{reviewPrice:'Сверьте'}])
    expect(inclusiveVatDraft([line,{...line,meta:{...line.meta,...meta}}])).toBeUndefined();
});
