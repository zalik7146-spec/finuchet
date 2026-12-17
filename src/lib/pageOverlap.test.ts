import {expect,test} from 'vitest';
import {pageOverlaps} from './pageOverlap';
import {documentsForReview,invoicePriceWarnings} from './documentReview';
import {quantitySignature} from './unitCodes';
import {reconcileDocuments} from './reconciliation';
import {vatGaps} from './priceTerms';
import {exp} from './test-helpers';
import type {Expense,ExpenseLine,Product} from '../types';

const goods:Product[] = ['p','b'].map(id=>({id,aliases:[],createdAt:0,unit:'кг',name:id==='p'?'Сыр':'Масло'}));
const purchase = (id:string, amount:number, documentNumber:string)=>exp({
  id, amount, documentNumber, date:id==='then'?'2026-02-01':'2026-02-03',isPurchase:true,sourceType:'image',vendor:'Склад',
});
const bills = [purchase('then',1350.43,'A-77'),purchase('whole',1540.55,'A-77'),purchase('first',190.12,'A-21')];
const lines: ExpenseLine[] = bills.map(b=>({
  productId:b.id==='first'?'b':'p', rawName:b.id==='first'?'Масло':'Сыр', docQuantity:b.id==='whole'?166:10,
  baseQuantity:b.id==='whole'?null:10, docUnit:'кг', expenseId:b.id, id:'l'+b.id, position:0, lineTotal:b.amount,
}));

test('зарегистрированный итог двух страниц может сходиться по строкам, вычет не выполняется',()=>{
  const docs = structuredClone(bills);
  const check = reconcileDocuments(docs,lines);
  const warnings = invoicePriceWarnings(lines,goods,[],docs);
  const queue = documentsForReview(docs,lines,check,warnings);
  expect(check.get('whole')?.status).toBe('exact');
  expect(queue[0]).toMatchObject({expense:{id:'whole'},overlap:{other:{id:'first'},remainderCents:135043},reasons:['pages','quantity']});
  expect(warnings.has('first')).toBe(false);
  expect(docs).toEqual(bills);
  expect(pageOverlaps([...lines].reverse(),[...docs].reverse()).size).toBe(1);
});

test('разные даты, номера, поставщики, суммы и подтверждённое количество не создают повтор',()=>{
  const change = (id:string, patch:Partial<Expense>)=>bills.map(b=>b.id===id?{...b,...patch}:b);
  for(const docs of [
    change('first',{date:'2026-02-04'}),change('first',{vendor:'Другой'}),
    change('first',{documentNumber:'A-77'}),change('then',{documentNumber:'A-79'}),
    change('whole',{sourceType:'manual'}),change('then',{date:'2026-02-10'}),change('first',{amount:190.13}),
    bills.map((d,i)=>({...d,vendorInn:String(i+1).repeat(10)})),
    bills.map(b=>({...b,sourceHash:'one'})),
  ]) expect(pageOverlaps(lines,docs).size).toBe(0);
  const update = (patch:Partial<ExpenseLine>)=>lines.map(l=>l.expenseId==='whole'?{...l,...patch}:l);
  for (const rows of [
    update({docQuantity:165}),update({meta:{service:true}}),update({meta:{quantityCheck:quantitySignature(lines[1])}}),
    update({productId:null}),update({lineTotal:1540.56}), [...lines,{...lines[2],id:'other-row'}],
  ]) expect(pageOverlaps(rows,bills).size).toBe(0);
  const extra = [...lines,{...lines[2],expenseId:'another',id:'additional'}];
  expect(pageOverlaps(extra,[...bills,purchase('another',190.12,'A-45')]).size).toBe(0);
});

test('пропуски условий НДС считаются по строкам независимо от порядка, 0% отличается от отсутствия ставки',()=>{
  const gap = (i:number,meta:ExpenseLine['meta'])=>({...lines[0],id:'i'+i,position:i,meta});
  const gaps = vatGaps([gap(1,{vat:'gross',vatRate:0}),gap(2,{vat:'none'}),gap(4,{vat:'net'}),
    gap(3,{vatRate:10}),gap(5,{vat:'gross',vatRate:22}),gap(6,undefined),lines[1]]);
  expect(gaps.get('then')).toEqual({first:'i3',position:3,count:3});
  expect(gaps.get('whole')?.count).toBe(1);
});
