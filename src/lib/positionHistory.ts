import type { Expense, ExpenseLine, Product } from '../types';
import {
  linePriceIssue,
  priceIdentityResolver,
  inconsistentPackLineIds,
  outlierPriceLineIds,
  unitName,
} from './modelIdentity';
import { priceQuantity, priceTotal } from './prices';
import { packageIdentity } from './packaging';
import { supplierKeyResolver } from './suppliers';
import { priceExclusion } from './priceExclusions';
import { itemClassifier, uncategorized } from './itemCategories';
import { priceText } from './format';

export interface DocumentPrice {
  doc: Expense;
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

const physicalUnits = new Set(['шт', 'кг', 'г', 'л', 'мл', 'м', 'м2', 'м3', 'см2', 'т', 'км', 'квт.ч', 'т.шт']);
const serviceUnits: Record<string, string> = {
  час: 'ч', часа: 'ч', часов: 'ч', ч: 'ч', рейс: 'рейс', рейса: 'рейс', рейсов: 'рейс',
  человек: 'чел', чел: 'чел', место: 'место', мест: 'место',
  усл: 'услуга', услуга: 'услуга', 'усл. ед': 'услуга', смена: 'смена', сутки: 'сутки',
};
type Batch = { categories: Set<string>; rawNames: Set<string>; doc: Expense; cents: number; millis: number; complete: boolean };

export function positionHistories(lines: ExpenseLine[], expenses: Expense[], products: Product[], classify = itemClassifier(products, lines)): PositionHistory[] {
  const documents = new Map(expenses.map(e => [e.id, e]));
  const resolve = priceIdentityResolver(lines, products, expenses);
  const packIssues = inconsistentPackLineIds(lines, products);
  const outlierIssues = outlierPriceLineIds(lines, products, expenses);
  const supplierKey = supplierKeyResolver(expenses);
  const groups = new Map<string, { name: string; unit: string; terms: string; service: boolean; family?: string; marking?: string; batches: Map<string, Batch> }>();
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
    const id = service ? JSON.stringify(['service', info.name, unit, taxBasis, sku, sku && (supplierKey(doc) ?? doc.id)]) : info.key;
    const family = poultry?.marking
      ? JSON.stringify([poultry.name, poultry.condition, unit, taxBasis, sku || '', sku ? supplierKey(doc) ?? doc.id : ''])
      : undefined;
    const pack = packageIdentity(line.rawName, unit);
    const terms = [
      product && pack && pack !== packageIdentity(product.name, unit) && (/этикетк|^\d+×\d+мм/u.test(pack) ? line.rawName : pack.replace(/(\d)(кг|л|шт)/gu, '$1 $2').replace(/(\d)\.(\d)/gu, '$1,$2')),
      poultry?.condition,
      poultry?.marking,
      poultry?.review ? 'Требует уточнения' : '',
      service ? 'Услуга' : '',
      sku ? sku + ' · ' + doc.vendor : '',
      taxBasis === 'net' ? 'До начисления НДС' : '',
    ].filter(Boolean).join(' · ');
    const group = groups.get(id) ?? { name: poultry?.name ?? (product?.name ?? comparedName.trim()), unit, terms, service, family, marking: poultry?.marking, batches: new Map<string, Batch>() };
    const batch = group.batches.get(doc.id) ?? { doc, cents: 0, millis: 0, complete: true, rawNames: new Set<string>(), categories: new Set<string>() };
    if (priceQuantity(quantity) && priceTotal(line.lineTotal) && Math.round(line.lineTotal * 100) > 0) {
      batch.millis += Math.round(quantity * 1000);
      batch.cents += Math.round(line.lineTotal * 100);
    } else batch.complete = false;
    batch.categories.add(classify(line).category ?? uncategorized);
    batch.rawNames.add(line.rawName.trim());
    group.batches.set(doc.id, batch);
    groups.set(id, group);
  }

  const byDocument = (a: Expense, b: Expense) => a.date.localeCompare(b.date) ||
    a.documentNumber.localeCompare(b.documentNumber, 'ru', { numeric: true }) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const result: PositionHistory[] = [];
  for (const [id, { name, unit, terms, service, family, marking, batches }] of groups) {
    const ordered = [...batches.values()].filter(b => b.complete && b.cents > 0 && Number.isSafeInteger(b.cents) && Number.isSafeInteger(b.millis))
      .sort((a, b) => byDocument(a.doc, b.doc));
    const history = ordered.map(({ doc, cents, millis, rawNames, categories }, i) => {
      const prev = ordered[i - 1];
      const price = cents * 10 / millis;
      const point = { doc, category: categories.size === 1 ? [...categories][0] : 'Разные категории', rawNames: [...rawNames], price, total: cents / 100, quantity: millis / 1000 };
      if (!prev) return { ...point, delta: null, percent: null };
      if (priceText(price) === priceText(prev.cents * 10 / prev.millis)) return { ...point, delta: 0, percent: 0 };
      const difference = Number(BigInt(cents) * BigInt(prev.millis) - BigInt(prev.cents) * BigInt(millis));
      return { ...point, delta: difference * 10 / millis / prev.millis, percent: difference * 100 / millis / prev.cents };
    });
    if (history.length) result.push({ id, name, unit, terms, service, family, marking, history });
  }
  return result.sort((a, b) => byDocument(b.history.at(-1)!.doc, a.history.at(-1)!.doc)
    || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id));
}
