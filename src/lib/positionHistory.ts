import type { Expense, ExpenseLine, Product } from '../types';
import {
  linePriceIssue,
  oilUsage,
  priceIdentityResolver,
  inconsistentPackLineIds,
  outlierPriceLineIds,
  unitName,
} from './modelIdentity';
import { priceQuantity, priceTotal, volumeDifference } from './prices';
import { packageIdentity, packageLabel, variantTitle } from './packaging';
import { supplierKeyResolver } from './suppliers';
import { priceExclusion } from './priceExclusions';
import { purchaseCalendar } from './priceTerms';
import { itemClassifier, uncategorized } from './itemCategories';

export interface DocumentPrice {
  /** В предыдущий день та же позиция была записана с другой базой НДС. */
  taxGap?: Expense;
  /** У дневной точки сохраняются все исходные счета и их собственные цены. */
  purchases?: DocumentPrice[];
  /** Один и тот же ключ во всей истории, даже если один ИНН вписан только в части накладных. */
  supplierId?: string | null;
  doc: Expense;
  /** Исходные строки конкретной накладной для перехода с графика. */
  lineIds?: string[];
  rawNames: string[];
  category?: string;
  price: number;
  total: number;
  quantity: number;
  delta: number | null;
  percent: number | null;
}

export interface PositionHistory {
  id: string;
  name: string;
  unit: string;
  terms: string;
  service?: boolean;
  marking?: string;
  family?: string;
  history: DocumentPrice[];
}

type Totals = { cents:number; millis:number };

function movement(current:Totals, previous?:Totals) {
  if (!previous || !Number.isSafeInteger(previous.cents) || !Number.isSafeInteger(previous.millis) ||
      !Number.isSafeInteger(current.cents) || !Number.isSafeInteger(current.millis)) return {delta:null,percent:null};
  const cost = ({cents,millis}:Totals)=>({totalCents:cents,quantity:millis/1000,unitPrice:cents*10/millis});
  const {delta,percent} = volumeDifference(cost(current),cost(previous));
  return {delta,percent};
}

function sumPoints(rows:DocumentPrice[]) {
  return rows.reduce((s,p)=>({cents:s.cents+Math.round(p.total*100),millis:s.millis+Math.round(p.quantity*1000)}),{cents:0,millis:0});
}

function dayPoint(rows:DocumentPrice[], previous?:Totals):DocumentPrice {
  if (rows[0].taxGap) previous=undefined;
  if (rows.length === 1 && !previous) return rows[0];
  const sum = sumPoints(rows);
  const point = rows[0];
  const change = movement(sum,previous);
  if (rows.length === 1) return {...point,...change};
  const categories = new Set(rows.map(p=>p.category));
  return {
    ...point, ...change, purchases:rows, lineIds: rows.flatMap(row => row.lineIds ?? []), total:sum.cents/100,quantity:sum.millis/1000,price:sum.cents*10/sum.millis,
    category:categories.size===1 ? point.category : 'Разные категории',rawNames:[...new Set(rows.flatMap(r=>r.rawNames))],
  };
}

export function dayTitle(point:DocumentPrice) {
  if (!point.purchases) return point.doc.vendor;
  const one = point.supplierId && point.purchases.every(p=>p.supplierId===point.supplierId);
  return (one ? point.doc.vendor+' · ' : '')+'Средняя за день · счетов '+point.purchases.length;
}

export function costOnVolume(current:DocumentPrice,previous?:DocumentPrice) {
  if (!previous || !priceQuantity(previous.quantity) || !priceTotal(previous.total) || previous.total===0) return null;
  const cost = (p:DocumentPrice)=>({quantity:p.quantity,totalCents:Math.round(p.total*100),unitPrice:p.price});
  let cents = 0;
  for (const item of current.purchases ?? [current]) {
    if (!priceQuantity(item.quantity) || !priceTotal(item.total)) return null;
    const change=volumeDifference(cost(item),cost(previous));
    if (!change.roundingOnly) cents+=Math.round(change.amount*100);
  }
  return Number.isSafeInteger(cents) ? cents/100 : null;
}

export function supplierChange(current:DocumentPrice, previous?:DocumentPrice) {
  if (!previous) return '';
  const a=current.purchases ?? [current], b=previous.purchases ?? [previous];
  const ids=(list:DocumentPrice[])=>new Set(list.map(p=>p.supplierId));
  const now=ids(a), prior=ids(b);
  if (now.has(null) || prior.has(null)) return 'Поставщик не определён';
  if (now.size>1 || prior.size>1) return 'Несколько поставщиков';
  return current.supplierId && previous.supplierId && current.supplierId!==previous.supplierId ? 'Сменился поставщик' : '';
}

/** Документы одного дня образуют одну точку, независимо от номера и порядка загрузки. */
export function dailyPositions(list:PositionHistory[]):PositionHistory[] {
  return list.map(series=>{
    const days = new Map<string,DocumentPrice[]>();
    for (const p of series.history) {
      const day = days.get(p.doc.date) ?? [];
      day.push(p);
      days.set(p.doc.date,day);
    }
    let previous:Totals|undefined;
    const history = Array.from(days.values(),rows=>{
      const point = dayPoint(rows,previous);
      previous = sumPoints(rows);
      return point;
    });
    return {...series,history};
  });
}

/** Ограничиваем только выбранную дату. Для сравнения доступна и предыдущая закупка до начала периода. */
export function inScopeOnDate(series:PositionHistory,ids:ReadonlySet<string>) {
  for (let index=series.history.length-1; index>=0; index--) {
    const point=series.history[index];
    const selected=(point.purchases ?? [point]).filter(p=>ids.has(p.doc.id));
    if (!selected.length) continue;
    if (!point.purchases || selected.length===point.purchases.length) return {point,index,series};
    const previous=index>0 ? sumPoints([series.history[index-1]]) : undefined;
    const adjusted=dayPoint(selected,previous);
    const history=series.history.slice(0,index+1);
    history[index]=adjusted;
    return {point:adjusted,index,series:{...series,history}};
  }
}

export function previousForPrice(history:DocumentPrice[],index:number) {
  if (history[index]?.taxGap) return;
  let i=index-1;
  while (i>=0 && history[i].doc.date===history[index].doc.date) i--;
  if (i<0) return;
  const end=i+1;
  while (i>0 && history[i-1].doc.date===history[i].doc.date) i--;
  return dayPoint(history.slice(i,end));
}

const physicalUnits = new Set(['шт', 'кг', 'г', 'л', 'мл', 'м', 'м2', 'м3', 'см2', 'т', 'км', 'квт.ч', 'т.шт']);
const serviceUnits: Record<string, string> = {
  час: 'ч', часа: 'ч', часов: 'ч', ч: 'ч', рейс: 'рейс', рейса: 'рейс', рейсов: 'рейс',
  человек: 'чел', чел: 'чел', место: 'место', мест: 'место',
  усл: 'услуга', услуга: 'услуга', 'усл. ед': 'услуга', смена: 'смена', сутки: 'сутки',
};
type Batch = { lineIds: string[]; categories: Set<string>; rawNames: Set<string>; doc: Expense; cents: number; millis: number; complete: boolean };

export function positionHistories(lines: ExpenseLine[], expenses: Expense[], products: Product[], classify = itemClassifier(products, lines), sameSupplier = false, pendingVat: ExpenseLine[] = []): PositionHistory[] {
  const documents = new Map(expenses.map(e => [e.id, e]));
  const resolve = priceIdentityResolver(lines, products, expenses);
  const packIssues = inconsistentPackLineIds(lines, products);
  const outlierIssues = outlierPriceLineIds(lines, products, expenses);
  const supplierKey = supplierKeyResolver(expenses);
  const groups = new Map<string, { name: string; unit: string; terms: string; service: boolean; family?: string; marking?: string; batches: Map<string, Batch> }>();
  const calendar = purchaseCalendar<Expense>();
  const timelines = new Map<string,string>();
  for (const line of pendingVat) {
    const doc = documents.get(line.expenseId);
    if (!doc) continue;
    const scope = sameSupplier ? supplierKey(doc) ?? 'document:' + doc.id : '';
    calendar.add(JSON.stringify([scope, resolve(line,doc).timeline]), doc);
  }
  for (const line of lines) {
    const doc = documents.get(line.expenseId);
    if (!doc || doc.currency !== 'RUB' || priceExclusion(line, doc) || packIssues.has(line.id) || outlierIssues.has(line.id)) continue;
    const rawUnit = unitName(line.docUnit);
    const serviceUnit = Object.hasOwn(serviceUnits, rawUnit) ? serviceUnits[rawUnit] : undefined;
    const service = line.meta?.service ?? !!serviceUnit;
    if (service && (!serviceUnit || serviceUnit === 'услуга')) continue;
    const info = resolve(line, doc, service);
    const { product, sku, quantity, basis: taxBasis, poultry, raw: comparedName } = info;
    if (!info.name || (!service && linePriceIssue(line, info.linked))) continue;
    const unit = serviceUnit ?? info.unit;
    if (!unit || (!product && !physicalUnits.has(unit) && !serviceUnit)) continue;
    const supplier = supplierKey(doc) ?? 'document:'+doc.id;
    const scope = sameSupplier ? supplier : '';
    const key = service ? JSON.stringify(['service', info.name, unit, taxBasis, sku, sku && supplier]) : info.key;
    const id = scope ? JSON.stringify([scope,key]) : key;
    if (!service) timelines.set(id, JSON.stringify([scope, info.timeline]));
    const family = poultry?.marking
      ? JSON.stringify([poultry.name, poultry.condition, unit, taxBasis, sku || '', sku ? supplier : scope])
      : undefined;
    const pack = packageIdentity(line.rawName, unit);
    const terms = [
      oilUsage(line.rawName),
      product && pack && pack !== packageIdentity(product.name, unit) && (/этикетк|^\d+×\d+мм/u.test(pack) ? line.rawName : packageLabel(pack.replace(/^разм=\S+\s*/u,''))),
      poultry?.condition,
      poultry?.marking,
      poultry?.review ? 'Требует уточнения' : '',
      service ? 'Услуга' : '',
      sku ? 'Арт. ' + sku : '',
      taxBasis === 'net' ? 'До начисления НДС' : '',
    ].filter(Boolean).join(' · ');
    const group = groups.get(id) ?? { name: poultry?.name ?? (product ? variantTitle(product.name,line.rawName) : comparedName.trim()), unit, terms, service, family, marking: poultry?.marking, batches: new Map<string, Batch>() };
    const batch = group.batches.get(doc.id) ?? { doc, lineIds: [] as string[], cents: 0, millis: 0, complete: true, rawNames: new Set<string>(), categories: new Set<string>() };
    if (priceQuantity(quantity) && priceTotal(line.lineTotal) && Math.round(line.lineTotal * 100) > 0) {
      batch.millis += Math.round(quantity * 1000);
      batch.cents += Math.round(line.lineTotal * 100);
    } else batch.complete = false;
    batch.categories.add(classify(line).category ?? uncategorized);
    batch.lineIds.push(line.id);
    batch.rawNames.add(line.rawName.trim());
    group.batches.set(doc.id, batch);
    groups.set(id, group);
  }

  const byDocument = (a: Expense, b: Expense) => a.date.localeCompare(b.date) ||
    a.documentNumber.localeCompare(b.documentNumber, 'ru', { numeric: true }) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const result: PositionHistory[] = [];
  for (const [id, timeline] of timelines) {
    for (const b of groups.get(id)!.batches.values()) if (b.complete && b.cents>0) calendar.add(timeline,b.doc);
  }
  for (const [id, { name, unit, terms, service, family, marking, batches }] of groups) {
    const ordered = [...batches.values()].filter(b => b.complete && b.cents > 0 && Number.isSafeInteger(b.cents) && Number.isSafeInteger(b.millis))
      .sort((a, b) => byDocument(a.doc, b.doc));
    let prev: Totals | undefined;
    let priorDate: string | undefined;
    const timeline = timelines.get(id);
    let day: Totals = {cents:0,millis:0};
    const history = ordered.map(({ doc, cents, millis, rawNames, categories, lineIds }, i) => {
      if (i > 0 && ordered[i-1].doc.date < doc.date) {
        priorDate=ordered[i-1].doc.date;
        prev=day;
        day={cents:0,millis:0};
      }
      day.cents+=cents;
      day.millis+=millis;
      const price = cents * 10 / millis;
      const point = { doc, lineIds, supplierId:supplierKey(doc), category: categories.size === 1 ? [...categories][0] : 'Разные категории', rawNames: [...rawNames], price, total: cents / 100, quantity: millis / 1000 };
      const taxGap=timeline ? calendar.gap(timeline,doc.date,priorDate) : undefined;
      return {...point,...(taxGap && {taxGap}),...movement({cents,millis},taxGap ? undefined : prev)};
    });
    if (history.length) result.push({ id, name, unit, terms, service, family, marking, history });
  }
  return result.sort((a, b) => byDocument(b.history.at(-1)!.doc, a.history.at(-1)!.doc)
    || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id));
}
