import { expect, test } from 'vitest';
import type { ExpenseLine, Product } from '../types';
import { exp } from './test-helpers';
import { costOnVolume, dailyPositions, inScopeOnDate, positionHistories, previousForPrice, supplierChange } from './positionHistory';
import { invoicePriceReport } from './invoicePrices';
import { pricePoints } from './prices';
import { allocateDocuments } from './allocation';
import { invoicePriceWarnings } from './documentReview';
import { quantitySignature } from './unitCodes';

const docs = [
  exp({ id: 'a', date: '2026-09-01' }),
  exp({ id: 'b', date: '2026-11-03', createdAt: 3, vendor: 'Другой' }),
  exp({ id: 'c', date: '2026-11-03', createdAt: 4 }),
  exp({ id: 'd', date: '2026-11-04' }),
];
const line = (expenseId: string, quantity: number | null, lineTotal: number, patch: Partial<ExpenseLine> = {}): ExpenseLine => ({
  id: expenseId, expenseId, rawName: 'Огурцы', docUnit: 'кг', docQuantity: quantity, lineTotal,
  productId: null, baseQuantity: null, position: 0, ...patch,
});

test('каждый документ виден, но все накладные одного дня сравниваются с предыдущей датой закупки', () => {
  const rows = [line('a', 2, 100), line('a', 8, 500), line('b', 1, 90), line('c', 10, 900), line('d', 2, 45),
    line('d', 1, 10, { rawName: 'Алыча' })];
  const [first, series] = positionHistories(rows.reverse(), [...docs].reverse(), []);
  expect(first.name).toBe('Алыча');
  expect(series.history.map(p => [p.doc.id, p.price, p.delta, p.percent])).toEqual([
    ['a', 60, null, null], ['b', 90, 30, 50], ['c', 90, 30, 50], ['d', 22.5, -67.5, -75],
  ]);
  expect(previousForPrice(series.history,2)?.doc.id).toBe('a');
  expect(previousForPrice(series.history,3)?.purchases?.map(p=>p.doc.id)).toEqual(['b','c']);
  const edited = positionHistories(rows.filter(l => l.expenseId !== 'c'), docs, [])[1];
  expect(edited.history.map(p => p.doc.id)).toEqual(['a', 'b', 'd']);
});

test('дневная точка и следующая база не зависят от номеров документов и не теряют объёмы',()=>{
  const rows = [line('a',2,200),line('b',10,1000),line('c',30,3600),line('d',2,230)];
  for (const list of [docs,docs.map(e=>({...e,documentNumber:e.id==='b'?'20':'1'}))]) {
    const history = positionHistories(rows,list,[]);
    const day = dailyPositions(history)[0];
    expect(day.history.map(p=>[p.quantity,p.price,p.delta])).toEqual([[2,100,null],[40,115,15],[2,115,0]]);
    expect(history[0].history.at(-1)?.percent).toBe(0);
    expect(day.history[1].purchases).toHaveLength(2);
    expect(costOnVolume(day.history[1],day.history[0])).toBe(600);
    expect(costOnVolume(day.history[2],day.history[1])).toBe(0);
    const filtered = inScopeOnDate(day,new Set(['c']))!;
    expect(filtered.point).toMatchObject({quantity:30,price:120,delta:20,percent:20});
    expect(costOnVolume(filtered.point,day.history[0])).toBe(600);
    expect(filtered.series.history[1].doc.id).toBe('c');
    expect(day.history[1].quantity).toBe(40);
    expect(inScopeOnDate(day,new Set())).toBeUndefined();
  }
});

test('стоимость партии рассчитана из исходных сумм без округления цены до копеек',()=>{
  const rows=[line('a',150,41368.8),line('d',150,44360.25)];
  const [old,fresh]=positionHistories(rows,docs,[])[0].history;
  expect(costOnVolume(old)).toBeNull();
  expect(costOnVolume(fresh,old)).toBe(2991.45);
  expect(costOnVolume(old,fresh)).toBe(-2991.45);
  expect(costOnVolume(fresh,{...old,quantity:0})).toBeNull();
  expect(costOnVolume({...fresh,quantity:1,total:10,price:10},{...old,quantity:2,total:19.99,price:9.995})).toBe(0);
});

test('смена поставщика и объёма видна только в общей истории, при возврате берём его собственную цену',()=>{
  const rows=[line('a',5,10500),line('b',25,14150),line('d',10,21000)];
  const byVendor=dailyPositions(positionHistories(rows,docs,[],undefined,true));
  expect(byVendor.map(r=>r.history.map(p=>[p.price,p.delta]))).toEqual([[[2100,null],[2100,0]],[[566,null]]]);
  const [company]=dailyPositions(positionHistories(rows,docs,[]));
  expect(company.history[1].delta).toBe(-1534);
  expect(supplierChange(company.history[1],company.history[0])).toBe('Сменился поставщик');
  expect(supplierChange(byVendor[0].history[1],byVendor[0].history[0])).toBe('');
  expect(invoicePriceReport(rows,docs,new Set(['d']),[]).impacts[0].amount).toBe(0);
});

test('у одноимённых поставщиков с разными ИНН нет общей базы, несколько счетов одного продавца усредняются',()=>{
  const same=docs.map((d,i)=>({...d,vendor:'Склад',vendorInn:i===1?'2222222222':i===3?undefined:'1111111111'}));
  const rows=[line('a',1,350),line('b',10,1200),line('c',10,3000),line('d',1,100)];
  const split=dailyPositions(positionHistories(rows,same,[],undefined,true));
  expect(split.map(s=>s.history.length).sort()).toEqual([1,1,2]);
  expect(split.find(s=>s.history.length===2)?.history[1].delta).toBe(-50);
  const [combined]=dailyPositions(positionHistories(rows,same,[]));
  expect(supplierChange(combined.history[1],combined.history[0])).toBe('Несколько поставщиков');
  expect(supplierChange(combined.history[2],combined.history[1])).toBe('Поставщик не определён');
  const multiple=[...rows,line('c2',20,4500)];
  const vendors=[...same,{...same[2],id:'c2',vendor:'ООО «Склад»'}];
  const multi=dailyPositions(positionHistories(multiple,vendors,[],undefined,true)).find(s=>s.history.length===2)!;
  expect(multi.history[1]).toMatchObject({quantity:30,price:250,delta:-100});
  expect(supplierChange(multi.history[1],multi.history[0])).toBe('');
});

test('точный старый синоним и карточка товара дают общий график и одинаковое сравнение у поставщика', () => {
  const flour: Product = { id:'f', name:'Мука пшеничная в/с', unit:'кг', aliases:['Мука в/с'], createdAt:0 };
  const rows = [
    line('a',100,2500,{rawName:'Мука в/с'}),
    line('d',2,2800,{rawName:'Мука пшеничная в/с мешок 50 кг',productId:'f',docUnit:'меш',baseQuantity:100}),
  ];
  const documents = docs.map(doc => ({...doc, vendor:'Проверка'}));
  const series = positionHistories(rows,documents,[flour]);
  expect(series).toHaveLength(1);
  expect(series[0].history[1]).toMatchObject({delta:3,percent:12});
  const report = invoicePriceReport(rows,documents,new Set(['d']),[flour]);
  expect(report.impacts).toHaveLength(1);
  expect(report.impacts[0]).toMatchObject({amount:300,percent:12});
  for (const patch of [{docUnit:'шт'},{meta:{sku:'99'}},{meta:{vat:'net' as const}}]) {
    const changed = [{...rows[0],...patch},rows[1]];
    expect(positionHistories(changed,documents,[flour])).toHaveLength(2);
    expect(invoicePriceReport(changed,documents,new Set(['d']),[flour]).impacts).toHaveLength(0);
  }
  const altered = [{...rows[0],docQuantity:0.1}, rows[1]];
  expect([...invoicePriceWarnings(altered,[flour],[],documents).keys()]).toEqual(['a','d']);
  expect(positionHistories(altered,documents,[flour])).toHaveLength(0);
  expect(invoicePriceReport(altered,documents,new Set(['d']),[flour]).impacts).toHaveLength(0);
  const ambiguous = [flour,{...flour,id:'g',name:'Мука в/с другой марки'}];
  expect(positionHistories(rows,documents,ambiguous)).toHaveLength(2);
  expect(invoicePriceReport(rows,documents,new Set(['d']),ambiguous).impacts).toHaveLength(0);
});

test('цены за штуку с разным весом различимы и в тексте списка', () => {
  const product: Product = { id:'p', name:'Какао', unit:'шт', aliases:[], createdAt:0 };
  const rows = [line('a',1,20,{rawName:'Какао 250 г'}),line('b',1,30,{rawName:'Какао 500 г'})]
    .map(l => ({...l,docUnit:'шт',productId:'p',baseQuantity:1}));
  const groups = positionHistories(rows,docs,[product]);
  expect(groups.map(g => g.terms).sort()).toEqual(['0,25 кг','0,5 кг']);
  expect(groups.every(g => g.history[0].delta === null)).toBe(true);
});

test('не сравниваем фритюрное, нерафинированное и обычное масло даже внутри одной карточки', () => {
  const product: Product = {id:'oil',name:'Масло подсолнечное',unit:'л',aliases:[],createdAt:0};
  const list = ['Масло подсолнечное для фритюра 5 л', 'Масло подсолнечное фритюрное 5 л',
    'Масло подсолнечное нерафинированное', 'Масло подсолнечное рафинированное розлив.5л.'];
  const rows = docs.map(({id},i)=>line(id,1,100+i,{productId:product.id,rawName:list[i],docUnit:'л',baseQuantity:1}));
  const expenses = docs.map(doc=>({...doc,vendor:'Завод'}));
  const history = positionHistories(rows,expenses,[product]);
  expect(history).toHaveLength(3);
  expect(history.find(h=>h.terms==='Для фритюра')?.history).toHaveLength(2);
  expect(history.find(h=>h.history.at(-1)?.doc.id==='d')?.history.at(-1)?.delta).toBeNull();
  const report = invoicePriceReport(rows,expenses,new Set(docs.map(doc=>doc.id)),[product]);
  expect(report.impacts.map(row=>row.current.expenseId)).toEqual(['b']);
  expect(new Set(pricePoints(rows,expenses,[product]).map(p=>p.variant)).size).toBe(3);
});

test('совпадение с кодом ОКЕИ при старом распознавании требует сверки именно этой строки', () => {
  const source = exp({id:'x',sourceType:'image'});
  const row = line('x',166,20000,{productId:'k',baseQuantity:166});
  const p:Product = {id:'k',name:'Огурцы',aliases:[],unit:'кг',createdAt:0};
  const check = (v:ExpenseLine) => invoicePriceWarnings([v],[p],[],[source]).get('x')?.reasons?.get('x');
  expect(check(row)).toContain('кодом');
  const verified = {...row,meta:{quantityCheck:quantitySignature(row)}};
  expect(check(verified)).toBeUndefined();
  expect(check({...verified,lineTotal:100})).toContain('кодом');
  expect(check({...row,docQuantity:112,baseQuantity:112})).toBeUndefined();
  expect(invoicePriceWarnings([row],[p],[],[exp({id:'x'})]).size).toBe(0);
});

test('две накладные одной датой не образуют хронологию без прошлой закупки', () => {
  const history = positionHistories([line('b',10,600),line('c',10,900)],docs,[])[0].history;
  expect(history.map(r=>r.delta)).toEqual([null,null]);
  expect(previousForPrice(history,1)).toBeUndefined();
});

test('services in legacy invoices connect to explicit service units, with incomplete documents excluded', () => {
  const patch = { rawName: 'Работа специалиста', docUnit: 'рейс' };
  const rows = [line('a', 2, 7000, patch), line('b', 1, 9999, patch), line('b', null, 1000, patch),
    line('c', 3, 9000, { ...patch, docUnit: 'рейса', meta: { service: true } }),
    line('d', 1, 6000, { ...patch, docUnit: 'ч' })];
  const [hours, trips] = positionHistories(rows, docs, []);
  expect(hours.unit).toBe('ч');
  expect(trips.history.map(p => [p.doc.id, p.price, p.delta])).toEqual([['a', 3500, null], ['c', 3000, -500]]);
});

test('unknown packs, incompatible units and commercial terms do not create a change', () => {
  const rows = [line('a', 10, 100), line('b', 1, 30, { docUnit: 'кор.' }), line('b', 2, 40, { docUnit: 'шт' }),
    line('c', 1, 200, { meta: { vat: 'net' } }), line('d', 0, 200), line('d', 1, 0, {rawName:'Пустая'})];
  const series = positionHistories(rows, docs, []);
  expect(series).toHaveLength(3);
  expect(series.every(s => s.history.length === 1 && s.history[0].percent === null)).toBe(true);
});

test('доли копейки на большом тираже не теряются на графике и совпадают с отчётом', () => {
  for (const amount of [300,-300,1,-1]) {
    const rows = [line('a',100000,100000),line('d',100000,100000+amount)].map(r=>({...r,rawName:'Этикетка 70х201',docUnit:'шт'}));
    const [first,last]=dailyPositions(positionHistories(rows,docs,[],undefined,true))[0].history;
    const report=invoicePriceReport(rows,docs,new Set(['d']));
    expect(last.delta).toBeCloseTo(amount/100000,10);
    expect(last.percent).toBeCloseTo(amount/1000,8);
    expect(costOnVolume(last,first)).toBe(amount);
    expect(report.impacts[0]).toMatchObject({amount,percent:last.percent});
  }
});

test('одинаковые видимые цены не порождают сигнал из-за округления суммы', () => {
  const rows = [line('a', 141096, 1613246.71), line('b', 105822, 1209935.04)];
  const history = positionHistories(rows, docs, [])[0].history;
  expect(history[0].price).not.toBe(history[1].price);
  expect(history[1]).toMatchObject({ delta: 0, percent: 0 });
  expect(costOnVolume(history[1],history[0])).toBe(0);
  const [a,b]=positionHistories([line('a',13,225.18),line('d',16,277.15)],docs,[])[0].history;
  expect(b).toMatchObject({delta:0,percent:0});
  expect(costOnVolume(b,a)).toBe(0);
});

test('коммуналка, проектный ремонт и зелень без состава остаются расходами', () => {
  const expense = exp({ id: 'a', amount: 125 });
  const rows = [
    line('a', 1, 25, { id: 'power', rawName: 'Электроэнергия 1я цен. кат.', docUnit: 'кВт.ч' }),
    line('a', 1, 25, { id: 'water', rawName: 'Водоотведение', docUnit: 'м3' }),
    line('a', 1, 25, { id: 'repair', rawName: 'Ремонт весов', docUnit: 'шт' }),
    line('a', 1, 25, { id: 'assortment', rawName: 'Зелень в ассортименте' }),
    line('a', 1, 25, { id: 'gas', rawName: 'Смесь газовая (N2/CO2)', docUnit: 'шт' }),
  ];
  expect(positionHistories(rows, [expense], []).map(x => x.name)).toEqual(['Смесь газовая (N2/CO2)']);
  expect([...invoicePriceReport(rows, [expense], new Set(['a'])).eligibleIds]).toEqual(['gas']);
  expect(allocateDocuments([expense], rows).map(x => x.cents)).toEqual([2500, 2500, 2500, 2500, 2500]);
});

test('расходы разных отправлений учитываются в накладных без сигналов об изменении цены', () => {
  const expenses = [exp({ id: 'a', amount: 2486 + 487 + 100 }),
    exp({ id: 'b', amount: 221 + 30 + 110, date: '2026-12-08' })];
  const insurance = { rawName: 'Страхование груза и срока', productId: 'legacy-insurance', baseQuantity: 1 };
  const rows = [
    line('a', 1, 2486, { ...insurance, docUnit: 'услуга', meta: { service: true } }),
    line('b', 1, 221, { ...insurance, docUnit: 'услуга', meta: { service: true } }),
    line('a', 1, 487, { ...insurance, docUnit: 'шт' }),
    line('b', 1, 30, { ...insurance, docUnit: 'шт' }),
    line('a', 1, 100, { rawName: 'Мука с доставкой' }), line('b', 1, 110, { rawName: 'Мука с доставкой' }),
  ].map((row, i) => ({ ...row, id: String(i) }));
  const history = positionHistories(rows, expenses, []);
  expect(history.map(group => group.name)).toEqual(['Мука с доставкой']);
  expect(history[0].history[1].delta).toBe(10);
  expect(invoicePriceReport(rows, expenses, new Set(['b'])).impacts.map(r => r.product.name)).toEqual(['Мука с доставкой']);
  expect(pricePoints(rows, expenses)).toEqual([]);
  expect(allocateDocuments(expenses, rows).reduce((sum, row) => sum + row.cents, 0)).toBe(343400);
});

test('confirmed packages converted into base units compare with the same catalogue position in kilograms', () => {
  const p: Product = { id: 'p', name: 'Огурцы', aliases: [], unit: 'кг', createdAt: 0 };
  const meta = { confirmed: true, vat: 'gross', vatRate: 20 } as const;
  const series = positionHistories([line('a', 2, 300, { productId: 'p', baseQuantity: 10, docUnit: 'кор', meta: { ...meta, factor: 5 } }),
    line('b', 5, 120, { meta: { vat: 'gross', vatRate: 20 } })], docs, [p]);
  expect(series).toHaveLength(1);
  expect(series[0].history[1]).toMatchObject({ price: 24, delta: -6, percent: -20 });
});

const poultryDocs = [
  exp({ id: 'a', date: '2026-11-20', vendor: 'ООО «СОФИЯ»' }),
  exp({ id: 'b', date: '2026-11-24', vendor: 'Общество с ограниченной ответственностью "М-ТОРГ"' }),
];
test('confirmed poultry cuts compare across suppliers only with the document condition', () => {
  const rows = [
    line('a', 2, 920, { rawName: 'Филе ЦБ ФС ОФ (зам.)' }),
    line('b', 1, 470, { rawName: 'Филе ЦБ (замороженное)' }),
    line('a', 1, 420, { rawName: 'Филе ЦБ (охл.)' }),
    line('b', 1, 410, { rawName: 'Филе ЦБ' }),
    line('b', 1, 440, { rawName: 'Окорочок ЦБ бескостный без кожи (замороженный)' }),
    line('a', 1, 460, { rawName: 'Филе окорочка ЦБ без кожи ФС ОФ (зам.)' }),
  ];
  const series = positionHistories(rows, poultryDocs, []);
  expect(series).toHaveLength(4);
  expect(series.find(s => s.name.includes('грудка') && s.terms === 'Замороженное')?.history[1].delta).toBe(10);
  expect(series.find(s => s.name.includes('окорочка'))?.history[1].delta).toBe(-20);
  expect(series.filter(s => s.history.length === 1).map(s => s.terms).sort()).toEqual(['Охлаждённое', 'Состояние не указано']);
});

test('кабели в метрах разделяются по марке и сечению, латинское и кириллическое x эквивалентны',()=>{
  const cable = {id:'wire',name:'Кабель',unit:'м' as const,createdAt:0,aliases:[]};
  const rows = ['5x16','5х50','5×95','5 х 16'].map((dims,i)=>line(docs[i].id,10,[13285.5,37067.8,76970,13000][i],
    {docUnit:'м',rawName:'Кабель ВВГнг(А)-LS '+dims,productId:cable.id,baseQuantity:10}));
  const all=positionHistories(rows,docs,[cable]);
  expect(all.map(s=>s.history.length).sort()).toEqual([1,1,2]);
  expect(all.find(s=>s.history.length===2)?.history[1].delta).toBeCloseTo(-28.55);
  const vendor=invoicePriceReport(rows,docs,new Set(['d']),[cable]);
  expect(vendor.impacts[0]?.amount).toBe(-285.50);
});

test('trim lines in one document stay independent by marking including unlabeled trim and unknown suppliers', () => {
  const trim = 'Тушка ЦБ бескостная (набор для шаурмы) ФС ';
  const rows = [
    line('a', 10, 3950, { rawName: trim + 'ОФ (зам.)' }),
    line('a', 10, 3750, { rawName: trim + 'ФБ (зам.)' }),
    line('b', 8, 3160, { rawName: 'Мясо ЦБ «Шаурма» (замороженная)' }),
    line('c', 5, 1900, { rawName: 'Мясо ЦБ «Шаурма» (замороженная)' }),
    line('b', 3, 900, { rawName: 'Тушка ЦБ целая (зам.)' }),
  ];
  const result = positionHistories(rows, [...poultryDocs, exp({ id: 'c', vendor: 'Другой' })], []);
  expect(result).toHaveLength(5);
  const trims = result.filter(s => s.family);
  expect(trims.every(s=>s.name==='Курица для шаурмы')).toBe(true);
  expect(new Set(trims.map(s => s.family)).size).toBe(1);
  expect(new Map(trims.map(s => [s.marking, s.history[0].price]))).toEqual(new Map([['ОФ',395],['ФБ',375],['Без маркировки',395]]));
  expect(trims.every(s => s.history[0].delta === null)).toBe(true);
});

test('свежие сканы по товару из справочника сразу группируются с прошлыми ценами и фасовкой даже с частичными условиями', () => {
  const flour: Product = { id: 'flour', name: 'Мука пшеничная в/с', unit: 'кг', aliases: [], createdAt: 0 };
  const rows = [
    line('a', 100, 2170, { rawName: 'Мука пшеничная хлебопекарная в/с', productId: 'flour', baseQuantity: 100 }),
    line('d', 10, 12000, {
      rawName: 'Мука «KOLOS» в/с мешок 50 кг',
      productId: 'flour',
      docUnit: 'меш',
      baseQuantity: 500,
      meta: { vat: 'gross', vatRate: 10, confirmed: false },
    }),
  ];
  const series = positionHistories(rows, docs, [flour]);
  expect(series).toHaveLength(1);
  expect(series[0].name).toBe('Мука пшеничная в/с');
  expect(series[0].unit).toBe('кг');
  expect(series[0].history.map(p => [p.doc.id, p.price, p.delta])).toEqual([
    ['a', 21.7, null],
    ['d', 24, 2.3],
  ]);
});

test('непересчитанная тара или конфликт модели не смешиваются с серией товара из справочника', () => {
  const flour: Product = { id: 'flour', name: 'Мука пшеничная в/с', unit: 'кг', aliases: [], createdAt: 0 };
  const rows = [
    line('a', 100, 2170, { rawName: 'Мука пшеничная в/с', productId: 'flour', baseQuantity: 100 }),
    line('b', 10, 5000, { rawName: 'Мука пшеничная в/с мешок', productId: 'flour', docUnit: 'меш', baseQuantity: 10 }),
    line('c', 50, 1000, { rawName: 'Мука пшеничная 1 сорт', productId: 'flour', baseQuantity: 50 }),
  ];
  const series = positionHistories(rows, docs, [flour]);
  expect(series.map(s => s.name)).toEqual(['Мука пшеничная 1 сорт', 'Мука пшеничная в/с']);
  expect(series.every(s => s.history.length === 1)).toBe(true);
});

test('при смене способа учёта НДС не перескакиваем через последнюю закупку',()=>{
  const orders = ['01','05','06','07'].map((n,i)=>exp({id:String(i),date:'2026-12-'+n,vendor:'АО Склад'}));
  const buy = (i:number,qty:number,price:number,vat:'net'|'gross')=>line(String(i),qty,price*qty,{meta:{vat,vatRate:10,sku:'item'}});
  const rows=[buy(2,5,35,'gross'),buy(0,20,34,'gross'),buy(1,2,35,'net'),buy(3,5,36,'gross')];
  for(const same of [false,true]) {
    const pos=dailyPositions(positionHistories(rows,orders,[],undefined,same)).find(s=>s.history.length===3)!;
    expect(pos.history.map(p=>p.delta)).toEqual([null,null,1]);
    expect(pos.history[1].taxGap?.id).toBe('1');
    expect(previousForPrice(pos.history,1)).toBeUndefined();
    expect(previousForPrice(pos.history,2)?.doc.id).toBe('2');
  }
  const impacts=(rows:ExpenseLine[])=>invoicePriceReport(rows,orders,new Set(['2','3'])).impacts;
  expect(impacts(rows).map(c=>c.current.expenseId)).toEqual(['3']);
  const corrected=rows.map(l=>({...l,meta:{...l.meta,vat:'gross' as const}}));
  expect(impacts(corrected).find(c=>c.current.expenseId==='2')).toMatchObject({amount:0,previous:{expenseId:'1'}});
  const another=rows.map(l=>l.id==='1'?{...l,meta:{...l.meta,sku:'other'}}:l);
  expect(impacts(another).find(c=>c.current.expenseId==='2')).toMatchObject({amount:5,previous:{expenseId:'0'}});
});

test('с графика открываются только исходные строки нужной накладной, в том числе при усреднении', () => {
  const list = dailyPositions(positionHistories([
    line('a', 2, 100, { id: 'a1' }),
    line('b', 1, 80, { id: 'b1' }),
    line('b', 1, 33, { id: 'b2', rawName: 'Помидоры' }),
    line('b', 2, 160, { id: 'b3' }),
    line('c', 3, 300, { id: 'c1' }),
    line('d', 5, 350, { id: 'd1' }),
  ], docs, []));
  const item = list.find(s => s.name === 'Огурцы')!;
  const prev = previousForPrice(item.history, 2)!;
  expect(prev.price).toBe(90);
  expect(prev.purchases?.map(p => [p.doc.id, p.lineIds])).toEqual([['b', ['b1', 'b3']], ['c', ['c1']]]);
  expect(inScopeOnDate(item, new Set(['c']))?.point.lineIds).toEqual(['c1']);
  expect(item.history[2].lineIds).toEqual(['d1']);
});
