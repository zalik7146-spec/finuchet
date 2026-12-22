import { invoicePriceReport } from './invoicePrices';
import { positionHistories } from './positionHistory';
import { invoicePriceWarnings, invoicePriceWarning } from './documentReview';
import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { priceComparisonReport, comparisonDocuments, priceImpacts, priceInsight, pricePoints, productSummaries, summarizePriceImpacts, type PricePoint } from './prices';
import { exp } from './test-helpers';

test('один переход к документу выделяет все его исходные строки и только их', () => {
  const point = { ...pt({}), quantity: 500, totalCents: 1375000 };
  const documents = comparisonDocuments([
    { ...point, lineId: 'первая' },
    { ...point, expenseId: 'другой', lineId: 'третья' },
    { ...point, lineId: 'вторая', lineIds: ['вторая', 'четвёртая'] },
  ]);
  expect(documents.map(d => [d.expenseId, d.lineIds])).toEqual([
    ['old', ['первая', 'вторая', 'четвёртая']], ['другой', ['третья']],
  ]);
});

const line = (over: Partial<ExpenseLine>): ExpenseLine => ({
  id: 'l',
  expenseId: 'e1',
  position: 0,
  rawName: 'Мука',
  productId: 'flour',
  docQuantity: 10,
  docUnit: 'меш',
  baseQuantity: 500,
  lineTotal: 13750,
  ...over,
});

const pt = (over: Partial<PricePoint>): PricePoint => ({
  expenseId: 'old',
  productId: 'flour',
  vendor: 'Мельница №1',
  date: '2026-11-03',
  documentNumber: '512',
  unitPrice: 27.5,
  ...over,
});

test('pricePoints: цена за базовую единицу с поставщиком и документом расхода', () => {
  const points = pricePoints([line({})], [exp({ id: 'e1', vendor: 'Мельница №1', date: '2026-11-03', documentNumber: '512' })]);
  expect(points).toMatchObject([{ ...pt({ expenseId: 'e1' }), vendorId: 'name:мельница №1', quantity: 500, totalCents: 1375000, basis: 'payable', lineIds: ['l'] }]);
});

test('pricePoints: строки без товара и без количества не дают точек', () => {
  const e = [exp({ id: 'e1' })];
  expect(pricePoints([line({ productId: null }), line({ baseQuantity: null }), line({ baseQuantity: 0 })], e)).toEqual([]);
});

test('pricePoints: строка удалённого расхода не даёт точки', () => {
  expect(pricePoints([line({ expenseId: 'gone' })], [exp({ id: 'e1' })])).toEqual([]);
});

test('подсказка в накладной и справочник учитывают тираж и не реагируют на погрешность округления суммы',()=>{
  const expenses = [exp({ id: 'old' }), exp({ id: 'new', date: '2026-11-12' })];
  for(const [q1,total1,q2,total2,pct] of [[100000,100000,100000,100300,0.3],[13,225.18,16,277.15,0]]) {
    const points=pricePoints([line({expenseId:'old',baseQuantity:q1,lineTotal:total1}),
      line({expenseId:'new',baseQuantity:q2,lineTotal:total2})],expenses);
    const hint=priceInsight('flour',total2/q2,'2026-11-12',points,undefined,{quantity:q2,totalCents:Math.round(total2*100)});
    expect(hint.deltaPct).toBeCloseTo(pct,8);
    expect(!!hint.best90).toBe(pct>0);
    expect(productSummaries([product('flour')],points,[],expenses,'','2026-11-12')[0].changePct).toBe(hint.deltaPct);
  }
});

test('дороже прошлой закупки: 29 ₽/кг против 27,50 ₽/кг — +5,45%', () => {
  const r = priceInsight('flour', 29, '2026-11-12', [pt({})]);
  expect(r.last?.expenseId).toBe('old');
  expect(r.deltaPct).toBeCloseTo(5.4545, 3);
});

test('точки редактируемого расхода не учитываются', () => {
  const r = priceInsight('flour', 29, '2026-11-12', [pt({ expenseId: 'self', date: '2026-11-01' })], 'self');
  expect(r).toEqual({ last: null, best90: null, deltaPct: null });
});

test('закупка с более поздней или той же датой документа не становится прошлой', () => {
  const r = priceInsight('flour', 29, '2026-11-12', [pt({ date: '2026-11-20' }), pt({ expenseId: 'same', date: '2026-11-12' })]);
  expect(r.last).toBeNull();
});

test('прошлая — самая поздняя из более ранних', () => {
  const r = priceInsight('flour', 29, '2026-11-12', [pt({ expenseId: 'a', date: '2026-10-01', unitPrice: 26 }), pt({ expenseId: 'b', date: '2026-11-03', unitPrice: 27.5 })]);
  expect(r.last?.expenseId).toBe('b');
});

test('лучшая за 90 дней показывается, только если ниже текущей', () => {
  const pts = [pt({ expenseId: 'cheap', date: '2026-09-12', unitPrice: 26.9 }), pt({})];
  expect(priceInsight('flour', 29, '2026-11-12', pts).best90?.expenseId).toBe('cheap');
  expect(priceInsight('flour', 25, '2026-11-12', pts).best90).toBeNull();
});

test('лучшая за 90 дней не берёт закупки старше 90 дней', () => {
  const pts = [pt({ expenseId: 'ancient', date: '2026-07-01', unitPrice: 20 }), pt({})];
  expect(priceInsight('flour', 29, '2026-11-12', pts).best90?.expenseId).toBe('old');
});

test('другой товар не участвует', () => {
  expect(priceInsight('sugar', 77, '2026-11-12', [pt({})]).last).toBeNull();
});

const product = (id: string, name = id): Product => ({ id, name, unit: 'кг', aliases: [], createdAt: 0 });

test('productSummaries: количество и сумма — только в периоде', () => {
  const expenses = [exp({ id: 'oct', date: '2026-10-10' }), exp({ id: 'nov', date: '2026-11-10' })];
  const lines = [line({ id: 'a', expenseId: 'oct', baseQuantity: 100, lineTotal: 2600 }), line({ id: 'b', expenseId: 'nov', baseQuantity: 500, lineTotal: 14500, meta: { confirmed: true, factor: 50 } })];
  const [s] = productSummaries([product('flour')], pricePoints(lines, expenses), lines, expenses, '2026-11-01', '2026-11-30');
  expect(s.boughtQuantity).toBe(500);
  expect(s.boughtTotal).toBe(14500);
});

test('productSummaries: 102 банки без коэффициента остаются штуками', () => {
  const lines = [line({
    rawName: 'Ананасы Кормилица 3100 мл 1х6', productId: 'pineapple',
    docQuantity: 102, docUnit: 'шт', baseQuantity: 102, lineTotal: 63665.34, meta: { confirmed: true },
  })];
  const [summary] = productSummaries([product('pineapple', 'Ананасы Кормилица')], [], lines, [exp({ id: 'e1' })], '', '');
  expect(summary).toMatchObject({
    boughtQuantity: 0, documentQuantities: [{ unit: 'шт', quantity: 102 }], missingQuantityCount: 0, boughtTotal: 63665.34,
  });
});

test('productSummaries: количество в кг, проверенный пересчёт и исходные единицы учитываются отдельно', () => {
  const expenses = [exp({ id: 'e1', date: '2026-11-30' }), exp({ id: 'outside', date: '2026-12-01' })];
  const lines = [
    line({ id: 'a', docQuantity: 20, docUnit: 'килограммы', baseQuantity: null, lineTotal: 100 }),
    line({ id: 'b', docQuantity: 2, baseQuantity: 100, meta: { confirmed: true, factor: 50 }, lineTotal: 200 }),
    line({ id: 'c', docQuantity: 3, baseQuantity: 150, meta: { factor: 50 }, lineTotal: 30 }),
    line({ id: 'd', docQuantity: 4, baseQuantity: 150, meta: { confirmed: true, factor: 50 }, lineTotal: 40 }),
    line({ id: 'e', docQuantity: 5, docUnit: 'кор', baseQuantity: 50, lineTotal: 50 }),
    line({ id: 'f', docQuantity: null, baseQuantity: 100, lineTotal: 60 }),
    line({ id: 'g', meta: { service: true }, lineTotal: 1000 }),
    line({ id: 'h', expenseId: 'outside', lineTotal: 1000 }),
  ];
  const [summary] = productSummaries([product('flour')], [], lines, expenses, '2026-11-01', '2026-11-30');
  expect(summary).toMatchObject({
    boughtQuantity: 120, documentQuantities: [{ unit: 'меш', quantity: 7 }, { unit: 'кор', quantity: 5 }],
    missingQuantityCount: 1, boughtTotal: 480,
  });
});

test('productSummaries: конфликт характеристик оставляет количество в единице документа', () => {
  const lines = [
    line({ id: 'a', rawName: 'Филе курицы замороженное', docUnit: 'кг', docQuantity: 8, baseQuantity: 8 }),
    line({ id: 'b', rawName: 'Филе курицы охлажденное', docUnit: 'меш', docQuantity: 1, baseQuantity: 50, meta: { confirmed: true, factor: 50 } }),
  ];
  const [summary] = productSummaries([product('flour', 'Филе курицы')], [], lines, [exp({ id: 'e1' })], '', '');
  expect(summary).toMatchObject({ boughtQuantity: 0, documentQuantities: [{ unit: 'кг', quantity: 8 }, { unit: 'меш', quantity: 1 }] });
});

test('productSummaries: изменение — по двум последним закупкам', () => {
  const expenses = [exp({ id: 'oct', date: '2026-10-10' }), exp({ id: 'nov', date: '2026-11-10' })];
  const lines = [line({ id: 'a', expenseId: 'oct', baseQuantity: 100, lineTotal: 2600 }), line({ id: 'b', expenseId: 'nov', baseQuantity: 500, lineTotal: 14500 })];
  const [s] = productSummaries([product('flour')], pricePoints(lines, expenses), lines, expenses, '', '');
  expect(s.last?.unitPrice).toBe(29);
  expect(s.changePct).toBeCloseTo(11.538, 2);
});

test('productSummaries: последняя цена — не позже конца периода', () => {
  const expenses = [exp({ id: 'oct', date: '2026-10-10' }), exp({ id: 'nov', date: '2026-11-10' })];
  const lines = [line({ id: 'a', expenseId: 'oct', baseQuantity: 100, lineTotal: 2600 }), line({ id: 'b', expenseId: 'nov', baseQuantity: 500, lineTotal: 14500 })];
  const [s] = productSummaries([product('flour')], pricePoints(lines, expenses), lines, expenses, '2026-10-01', '2026-10-31');
  expect(s.last?.expenseId).toBe('oct');
  expect(s.changePct).toBeNull();
});

test('productSummaries: товар без закупок', () => {
  const [s] = productSummaries([product('salt')], [], [], [], '', '');
  expect(s).toMatchObject({ last: null, changePct: null, boughtQuantity: 0, boughtTotal: 0 });
});

test('влияние цен по документам: взвешенная цена, прошлый месяц, рост и снижение на текущем объёме', () => {
  const expenses = [exp({ id: 'old', date: '2026-10-31' }), exp({ id: 'nov' }), exp({ id: 'next', date: '2026-11-04' })];
  const points = pricePoints([
    line({ expenseId: 'nov', baseQuantity: 20, lineTotal: 1800 }),
    line({ expenseId: 'old', baseQuantity: 10, lineTotal: 900 }),
    line({ expenseId: 'nov', baseQuantity: 60, lineTotal: 7800 }),
    line({ expenseId: 'next', baseQuantity: 100, lineTotal: 8000 }),
  ], expenses.reverse());
  const impacts = priceImpacts(points, [product('flour')], new Set(['nov', 'next']));
  expect(impacts.map((p) => [p.previous.expenseId, p.current.expenseId, p.current.quantity, p.amount])).toEqual([
    ['nov', 'next', 100, -4000], ['old', 'nov', 80, 2400],
  ]);
  expect(impacts[1].percent).toBeCloseTo(33.3333);
});

test('нулевая цена, счета одного дня и неполная партия', () => {
  const expenses = [exp({ id: 'a' }), exp({ id: 'b' }), exp({ id: 'bad', date: '2026-11-02' }), exp({ id: 'next', date: '2026-11-03' })];
  const points = pricePoints([
    ...expenses.map((e) => line({ expenseId: e.id, lineTotal: e.id === 'b' ? 0 : 250 })),
    line({ expenseId: 'bad', baseQuantity: null }),
  ], expenses);
  expect(points.map((p) => p.expenseId)).toEqual(['a', 'next']);
  const impacts = priceImpacts(points, [product('flour')], new Set(expenses.map((e) => e.id)));
  expect(impacts).toHaveLength(1);
  expect(impacts[0]).toMatchObject({ previous: { expenseId: 'a' }, current: { expenseId: 'next' }, amount: 0, percent: 0 });
});

test('одинаковые цены дают нулевой эффект, один документ не даёт сравнения', () => {
  const points = pricePoints([line({ expenseId: 'a' }), line({ expenseId: 'b' })], [exp({ id: 'a' }), exp({ id: 'b', date: '2026-11-02' })]);
  expect(priceImpacts(points, [product('flour')], new Set(['a']))).toEqual([]);
  expect(priceImpacts(points, [product('flour')], new Set(['b']))[0].amount).toBe(0);
});

test('карточка поставщика сравнивает со всем предыдущим днём, разделяя даты и контрагентов', () => {
  const expenses = ['a','b','c','d','e','f'].map((id,i)=>exp({
    id, vendor:i === 1 ? 'Чужой поставщик' : 'Мельница', documentNumber:String(1+i),
    date:i < 3 ? '2026-11-01' : i < 5 ? '2026-11-03' : '2026-11-04',
  }));
  const p = product('flour');
  const points = pricePoints(expenses.map(({id},i)=>line({
    expenseId:id, id, docUnit:'кг', docQuantity:[10,5,30,2,8,2][i], baseQuantity:[10,5,30,2,8,2][i],
    lineTotal:[100,550,600,40,120,40][i],
  })),expenses,[p]);
  const scope = new Set(['d','e','f']);
  const changes = priceImpacts(points,[p],scope,'vendor');
  const byId = (id: string) => changes.find(r=>r.current.expenseId===id)!;
  expect(byId('d').previous).toMatchObject({quantity:40,unitPrice:17.5,documentNumber:''});
  expect(byId('e').baselineRows?.map(r=>r.expenseId)).toEqual(['a','c']);
  expect(byId('f').previous).toMatchObject({quantity:10,unitPrice:16});
  expect(summarizePriceImpacts(changes)).toEqual({rise:13,fall:-20,net:-7,unchanged:0});
  const company = priceImpacts(points,[p],scope).find(r=>r.current.expenseId==='d')!;
  expect(company.previous.unitPrice).toBeCloseTo(1250/45);
  expect(company.baselineRows?.map(r=>r.expenseId)).toEqual(['a','b','c']);
  expect(company.previous.expenseId).toBe('');
  expect(priceInsight(p.id,20,'2026-11-03',points).last?.unitPrice).toBeCloseTo(1250/45);
  const summary = productSummaries([p],points,[],expenses,'','2026-11-03')[0];
  expect(summary.last?.unitPrice).toBe(16);
  expect(summary.prev?.unitPrice).toBeCloseTo(1250/45);
});

test('расходы спорных строк остаются, их исходное количество не увеличивает проверенный объём', () => {
  const rows = [line({id:'suspect',docQuantity:2,docUnit:'кг',baseQuantity:null,lineTotal:80000}),
    line({id:'good',docQuantity:1000,docUnit:'кг',baseQuantity:1000,lineTotal:80000})];
  const [summary] = productSummaries([product('flour')],[],rows,[exp({id:'e1'})],'','',[],new Set(['good']));
  expect(summary).toMatchObject({boughtQuantity:1000,documentQuantities:[{unit:'кг',quantity:2}],boughtTotal:160000});
});

test('эффект ровно в половину копейки округляется симметрично', () => {
  const expenses = [exp({ id: 'old' }), exp({ id: 'new', date: '2026-11-02' })];
  for (const [currentTotal, expected] of [[1.01, 0.01], [1, -0.01]]) {
    const points = pricePoints([
      line({ expenseId: 'old', baseQuantity: 2, lineTotal: 2.01 }),
      line({ expenseId: 'new', baseQuantity: 1, lineTotal: currentTotal }),
    ], expenses);
    expect(priceImpacts(points, [product('flour')], new Set(['new']))[0].amount).toBe(expected);
  }
});

test('история товара, разница в рублях и подсказка в черновике проверяют НДС в последний день',()=>{
  const days=['01','02','03'].map(n=>exp({id:n,date:'2026-12-'+n,vendor:'Склад'}));
  const rows=days.map((e,i)=>line({id:e.id,expenseId:e.id,docQuantity:1,baseQuantity:1,docUnit:'кг',lineTotal:100+i,meta:{vat:i===1?'net':'gross',vatRate:10}}));
  const products=[product('flour')];
  const points=pricePoints(rows,days,products);
  expect(points.length).toBe(3);
  expect(priceImpacts(points,products,new Set(['03']))).toEqual([]);
  expect(priceInsight('flour',102,days[2].date,points,undefined,undefined,'payable').last).toBeNull();
  expect(productSummaries(products,points,rows,days,'','')[0].prev).toBeNull();
  const sameDay=[points[0],points[1],{...points[1],basis:'payable',expenseId:'02-b'},points[2]];
  expect(priceImpacts(sameDay,products,new Set(['03']))[0].amount).toBe(1);
  expect(priceInsight('flour',102,days[2].date,sameDay,undefined,undefined,'payable').last?.expenseId).toBe('02-b');
});

test('сомнительный счёт не попадает в цены и не позволяет перескочить через последнюю закупку', () => {
  const docs = ['01','03','06','07'].map((id,i)=>exp({id,date:'2026-03-'+id,amount:110+i,sourceType:'image'}));
  const rows = docs.map((doc,i)=>line({expenseId:doc.id,id:'l'+doc.id,docQuantity:1,baseQuantity:1,docUnit:'кг',
    lineTotal:doc.amount,meta:{vat:i===1?'net':'gross',vatRate:10}}));
  const products=[product('flour')];
  const warnings=invoicePriceWarnings(rows,products,[],docs);
  const approved=rows.filter(l=>!invoicePriceWarning(warnings,l.expenseId,l.id));
  const pending=rows.filter(l=>warnings.get(l.expenseId)?.vat);
  expect(pending.map(l=>l.expenseId)).toEqual(['03']);
  const ids=new Set(docs.map(doc=>doc.id));
  for (const same of [true,false]) {
    const history=positionHistories(approved,docs,products,undefined,same,pending)[0].history;
    expect(history.map(p=>[p.doc.id,p.delta])).toEqual([['01',null],['06',null],['07',1]]);
    expect(history[1].taxGap?.id).toBe('03');
  }
  const points=pricePoints(approved,docs,products);
  const calendar=[...points,...pricePoints(pending,docs,products).map(p=>({...p,basis:'review'}))];
  for (const report of [invoicePriceReport(approved,docs,ids,products,pending),priceComparisonReport(points,products,ids,'company',calendar)]) {
    expect(report.impacts.map(p=>p.current.expenseId)).toEqual(['07']);
    expect([...report.taxGaps]).toEqual(['l06']);
  }
  expect(priceInsight('flour',112,docs[2].date,calendar,undefined,undefined,'payable').last).toBeNull();
  expect(productSummaries(products,points,rows,docs,'',docs[2].date,calendar)[0].prev).toBeNull();
});

test('итоговый объём и цена используют одну проверенную фасовку даже без сохранённого коэффициента', () => {
  const docs=[exp({id:'e1'})];
  const rows=[line({id:'a',rawName:'Мука 5 кг',docUnit:'шт',docQuantity:3,baseQuantity:15})];
  const goods=[product('flour')];
  const points=pricePoints(rows,docs,goods);
  const summary=productSummaries(goods,points,rows,docs,'','',points,new Set(['a']))[0];
  expect(points[0].quantity).toBe(15);
  expect(summary).toMatchObject({boughtQuantity:15,documentQuantities:[]});
  expect(productSummaries(goods,[],rows,docs,'','',[],new Set())[0].documentQuantities).toEqual([{unit:'шт',quantity:3}]);
});
