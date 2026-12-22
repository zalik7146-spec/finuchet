import { expect, test } from 'vitest';
import type { ExpenseLine } from '../types';
import { documentsForReview, needsAmountReview, invoicePriceWarning, invoicePriceWarnings } from './documentReview';
import { reconcileDocuments } from './reconciliation';
import { exp } from './test-helpers';
import { quantitySignature } from './unitCodes';

const line = (expenseId: string, patch: Partial<ExpenseLine> = {}): ExpenseLine => ({
  id: expenseId, expenseId, position: 0, rawName: 'Товар',
  lineTotal: 50, productId: 'item', docQuantity: 1, docUnit: 'кг', baseQuantity: 1, ...patch,
});

test('при одинаковой сумме и разном количестве сверяем только неподтверждённую строку скана', () => {
  const product = {id:'item',name:'Товар',unit:'кг' as const,aliases:[],createdAt:0};
  const docs = [exp({id:'old',sourceType:'image'}),exp({id:'next',sourceType:'pdf'})];
  const rows = [line('old',{docQuantity:200,baseQuantity:200,lineTotal:3300}),
    line('next',{docQuantity:100,baseQuantity:100,lineTotal:3300,meta:{confirmed:true,recognized:{
      rawName:'Товар',docQuantity:100,baseQuantity:100,docUnit:'кг',lineTotal:3300,
      unitPrice:30,priceTerms:{vat:'gross',vatRate:10},
    }}})];
  const check=(r=rows,d=docs)=>invoicePriceWarnings(r,[product],[],d);
  expect([...check().keys()]).toEqual(['old']);
  expect(check().get('old')?.reasons?.get('old')).toContain('При той же сумме');
  expect(check([{...rows[0],meta:{quantityCheck:quantitySignature(rows[0])}},rows[1]]).size).toBe(0);
  expect(check([{...rows[0],lineTotal:3300.01},rows[1]]).size).toBe(0);
  expect(check([{...rows[0],docQuantity:149,baseQuantity:149},rows[1]]).size).toBe(0);
  expect(check(rows,[docs[0],{...docs[1],vendor:'Другой'}]).size).toBe(0);
  expect(check([{...rows[0],meta:{sku:'A'}},rows[1]]).size).toBe(0);
  expect(check(rows,docs.map(d=>({...d,sourceType:'manual'}))).size).toBe(0);
  expect(check([rows[0],{...rows[1],meta:{}}]).size).toBe(2);
});

test('очередь включает документ один раз, даже если у него несколько причин', () => {
  const expenses = [
    exp({ id: 'needs-product', amount: 50 }),
    exp({ id: 'no-lines', amount: 10, isPurchase: true }),
    exp({ id: 'under', amount: 120 }),
    exp({ id: 'over', amount: 25 }),
    exp({ id: 'payment', amount: 100, isPurchase: false }),
    exp({ id: 'service', amount: 50 }),
    exp({ id: 'linked', amount: 50 }),
  ];
  const lines = [
    line('under', { productId: null, id: 'line-2', position: 2 }),
    line('under', { productId: null, id: 'line-1', position: 1 }),
    line('over'), line('needs-product', { productId: null }),
    line('service', { productId: null, meta: { service: true } }),
    line('linked'),
    line('not-in-list', { productId: null }),
  ];
  const items = documentsForReview(expenses, lines, reconcileDocuments(expenses, lines));
  expect(items.map(({ expense, reasons }) => [expense.id, reasons])).toEqual([
    ['under', ['totals', 'product']],
    ['over', ['totals']],
    ['no-lines', ['lines']],
    ['needs-product', ['product']],
  ]);
  expect(items[0].result?.differenceCents).toBe(2000);
  expect(items[0].unlinkedLines.map(({ id }) => id)).toEqual(['line-1', 'line-2']);
  expect(items[1].result?.differenceCents).toBe(-2500);
});

test('повтор номера и два разных количества в кг исключают спорную цену даже после снятия дубля', () => {
  const product = { id: 'item', name: 'Товар', unit: 'кг' as const, aliases: [], createdAt: 0 };
  const old = exp({ id: 'old', amount: 329440 });
  const next = exp({ id: 'next', amount: 405129.15 });
  const rows = [line('old', { docQuantity: 2, baseQuantity: 10, lineTotal: old.amount }),
    line('next', { docQuantity: 166, baseQuantity: 166, lineTotal: next.amount })];
  const warnings = invoicePriceWarnings(rows, [product], [[old, next]]);
  expect([...warnings.keys()].sort()).toEqual(['next', 'old']);
  expect(warnings.get('old')?.quantity).toBe(rows[0]);
  expect(warnings.get('next')?.quantity).toBeUndefined();
  expect([...invoicePriceWarnings(rows, [product], []).keys()]).toEqual(['old']);
  expect(invoicePriceWarnings([{ ...rows[0], docUnit: 'кор' }], [product], []).size).toBe(1);
  expect(invoicePriceWarnings([{ ...rows[0], docUnit: 'кор', meta: { factor: 5, confirmed: true } }], [product], []).size).toBe(0);
});

test('после исправления суммы и привязки документ уходит из очереди', () => {
  const expenses = [exp({ id: 'fixed', amount: 50 })];
  const lines = [line('fixed')];
  expect(documentsForReview(expenses, lines, reconcileDocuments(expenses, lines))).toEqual([]);
});

test('1000× опечатка количества и разный пересчёт фасовки автоматически попадают в очередь сверки', () => {
  const product = { id: 'item', name: 'Меланж', unit: 'кг' as const, aliases: [], createdAt: 0 };
  const d1 = exp({ id: 'd1', amount: 185000 });
  const d2 = exp({ id: 'd2', amount: 576000 });
  const warnings = invoicePriceWarnings(
    [
      line('d1', { docQuantity: 1, baseQuantity: 1, lineTotal: 185000 }),
      line('d2', { docQuantity: 3000, baseQuantity: 3000, lineTotal: 576000 }),
    ],
    [product],
    [],
  );
  expect([...warnings.keys()].sort()).toEqual(['d1', 'd2']);
});

test('суммы и цены разделены, один документ с несколькими причинами считается один раз', () => {
  const docs = ['price', 'number', 'supply', 'dub'].map(id => exp({id,amount:id === 'number' ? 100 : 50, isPurchase:true}));
  const lines = [line('price',{productId:null,meta:{reviewProduct:'Выберите товар'}}),
    line('number',{productId:null}), line('dub',{productId:null})];
  const warnings = invoicePriceWarnings(lines, [], [], docs);
  warnings.set('dub', {duplicate:true});
  const queue = documentsForReview(docs,lines,reconcileDocuments(docs,lines),warnings);
  expect(queue.filter(needsAmountReview).map(r => r.expense.id)).toEqual(['number','dub']);
  expect(queue.filter(r => !needsAmountReview(r)).map(r => r.reasons)).toEqual([['lines'], ['product']]);
  expect(queue).toHaveLength(4);
});

test('если все строки до налога уже дают итог скана, не публикуем сомнительную цену', () => {
  const doc = exp({sourceType:'image',amount:100});
  const rows = [10,20].map((vatRate,i) => line(doc.id,{id:'l'+i, productId:null, meta:{vat:'net',vatRate}}));
  const warnings = invoicePriceWarnings(rows, [], [], [doc]);
  expect(invoicePriceWarning(warnings, doc.id, rows[1].id)).toContain('НДС');
  expect(documentsForReview([doc],rows,reconcileDocuments([doc],rows),warnings)[0].reasons).toContain('vat');
  for (const corrected of [
    rows.map(row=>({...row,meta:{...row.meta,vat:'gross' as const}})),
    rows.map(row=>({...row,meta:{vat:'net' as const,vatRate:0}})),
  ]) expect(invoicePriceWarnings(corrected, [], [], [doc]).size).toBe(0);
  expect(invoicePriceWarnings(rows, [], [], [{...doc, sourceType:'manual'}]).size).toBe(0);
});

test('пустые услуги не требуют товара, а материалы в том же направлении требуют детализации', () => {
  const docs = ['Доставка груза','Страхование груза и срока','Электроэнергия за май','Водоснабжение',
    'Поддоны для перевозки','Коробки'].map((description,i) =>
      exp({id:String(i),description,categoryName:'Логистика и транспорт',isPurchase:true}));
  expect(documentsForReview(docs,[],reconcileDocuments(docs,[])).map(item=>item.expense.id)).toEqual(['4','5']);
});

test('проблема со справочником не маскирует отдельную ошибку количества', () => {
  const goods = [{id:'item',name:'Товар',unit:'кг' as const,aliases:[],createdAt:0}];
  const docs = [exp({id:'m', amount:100})];
  const rows = [line('m',{id:'cat',productId:null,meta:{reviewProduct:'Выбрать'}}),
    line('m',{id:'qty',position:1,baseQuantity:2})];
  const warnings = invoicePriceWarnings(rows,goods,[],docs);
  expect(invoicePriceWarning(warnings,'m','cat')).toBe('Выбрать');
  expect(warnings.get('m')?.quantity?.id).toBe('qty');
  expect(documentsForReview(docs,rows,reconcileDocuments(docs,rows),warnings)[0].reasons).toEqual(['quantity','product']);
});
