import {expect, test} from 'vitest';
import {assignDraftProduct, draftIssue, editMainQuantity, fillMissingVat, needsVat, quantityPatch} from './draftEditing';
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
