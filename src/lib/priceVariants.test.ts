import {expect,test} from 'vitest';
import type {ExpenseLine,Product} from '../types';
import {exp} from './test-helpers';
import {invoicePriceReport} from './invoicePrices';
import {positionHistories} from './positionHistory';
import {priceImpacts,pricePoints,productSummaries} from './prices';
import {priceSkuResolver} from './modelIdentity';
import {apparelSize,packageIdentity,packageLabel} from './packaging';

const product: Product = {id:'p',name:'Перчатки нитриловые',unit:'уп',aliases:[],createdAt:0};
const docs=['old','new','third'].map((id,i)=>exp({id,date:'2026-01-0'+(i+1),vendor:'Склад'}));
const current = new Set(['new']);
function pair(doc:string,size:string,total:number,sku?:string,pack=50): ExpenseLine {
  return {id:doc+size,expenseId:doc,rawName:'Перчатки нитриловые Тест ('+size+') голубые 3гр. '+pack+' пар/уп',productId:'p',
    docUnit:'упак',docQuantity:20,baseQuantity:20,lineTotal:total,position:1,meta:{sku}};
}

test('старые размеры без кода, новые с артикулом и общая карточка не дают средней на все размеры',()=>{
  const names = ['M','L','XL'];
  const old = names.map((name,i)=>pair('old',name,1000+i*100));
  const fresh = [pair('new','M',1200,'Т-11'),pair('new','L',1080,'Т-12')];
  const rows = [...old,...fresh];
  for (const lines of [rows,rows.slice().reverse()]) {
    const points = pricePoints(lines,docs,[product]);
    expect(points).toHaveLength(5);
    const overall = priceImpacts(points,[product],current);
    const vendor = invoicePriceReport(lines,docs,current,[product]).impacts;
    for(const list of [overall,vendor]) {
      expect(list.map(r=>[r.current.unitPrice,r.previous.unitPrice,r.amount])).toEqual([[60,50,200],[54,55,-20]]);
    }
    const history = positionHistories(lines,docs,[product]);
    expect(history).toHaveLength(3);
    for (const size of names) {
      const series=history.find(s=>s.name===product.name+' · '+size);
      expect(series?.history.length).toBe(size==='XL'?1:2);
      expect(series?.terms).toContain('50 пар 3 г');
    }
    const [summary] = productSummaries([product],points,lines,docs,'','');
    expect(summary).toMatchObject({last:null,prev:null,changePct:null,boughtQuantity:100,boughtTotal:5580,multiplePrices:{count:2,date:docs[1].date}});
  }
  expect(old.every(r=>!r.meta?.sku)).toBe(true);
});

test('не смешивает размеры и количество пар в пачке, даже если код совпал',()=>{
  for (const other of [pair('new','L',1200,'A'),pair('new','M',1200,'A',100)]) {
    const rows = [pair('old','M',1000,'A'),other];
    expect(priceImpacts(pricePoints(rows,docs,[product]),[product],current)).toHaveLength(0);
    expect(invoicePriceReport(rows,docs,current,[product]).impacts).toHaveLength(0);
    expect(positionHistories(rows,docs,[product])).toHaveLength(2);
  }
  expect(apparelSize('Халат, размер 48–50')).toBe('48-50');
  expect(apparelSize('Жилет утеплённый XXL')).toBe('XXL');
  expect(apparelSize('Кефир 1 L')).toBe('');
  expect(packageLabel(packageIdentity('Кофе 250 г','шт'))).toBe('0,25 кг');
});

test('нет подстановок при конфликте артикулов, названий, разных ИНН или неясной строке',()=>{
  const old = pair('old','M',1000), recent = pair('new','M',1100,'A');
  for (const third of [pair('third','M',900,'B'),pair('third','XL',900,'A')]) {
    const lines=[old,recent,third];
    expect(invoicePriceReport(lines,docs,current,[product]).impacts).toHaveLength(0);
    expect(priceImpacts(pricePoints(lines,docs,[product]),[product],current)).toHaveLength(0);
  }
  const different = docs.map((d,i)=>({...d,vendorInn:String(i+1).repeat(10)}));
  for (const [lines,history] of [
    [[old,recent],different],
    [[old,{...recent,rawName:recent.rawName.replace('голубые','чёрные')}],docs],
    [[old,recent].map(r=>({...r,rawName:'Перчатки'})),docs],
    [[old,{...recent,meta:{...recent.meta,vat:'net' as const}}],docs],
    [[old,{...recent,docUnit:'шт'}],docs],
  ] as const) {
    expect(invoicePriceReport([...lines],history,current,[product]).impacts).toHaveLength(0);
    expect(priceImpacts(pricePoints([...lines],history,[product]),[product],current)).toHaveLength(0);
  }
});

test('превью первого артикула допускает только тот же полный текст у того же продавца',()=>{
  const old=pair('old','M',1000),fresh=pair('new','M',1200,'Х');
  const index=priceSkuResolver([old],docs);
  expect(index.firstArticle(fresh,'name:склад',old)).toBe(true);
  expect(index.firstArticle(fresh,'name:склад',pair('old','L',1000))).toBe(false);
  const enriched=priceSkuResolver([old,fresh],docs);
  expect(enriched.resolve(old,'name:склад')).toBe('Х');
  expect(enriched.resolve(old,'name:другой')).toBe('');
  expect(enriched.firstArticle(fresh,'name:склад',old)).toBe(false);
});

test('идентичная полная маркировка замороженной партии восстанавливает цепочку без изменения цены',()=>{
  const poultry:Product = {...product,name:'Филе птицы',unit:'кг'};
  const lines=[pair('old','',800),pair('new','',800,'052')].map(l=>({...l,docUnit:'кг',rawName:'Филе птицы без кожи ФС ОФ (зам.)'}));
  expect(invoicePriceReport(lines,docs,current,[poultry]).impacts.map(r=>r.amount)).toEqual([0]);
  expect(priceImpacts(pricePoints(lines,docs,[poultry]),[poultry],current).map(r=>r.amount)).toEqual([0]);
});
