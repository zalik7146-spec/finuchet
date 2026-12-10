import type { Expense, ExpenseLine, Product } from '../types';
import { comparisonIssue, conflictingProductIds, nameForPrice, technicalName, unitName } from './modelIdentity';
import { priceQuantity, priceTotal } from './prices';
import { poultryPriceGroup } from './poultryPrices';
import { freightLabel, priceBasis, vatLabel } from './priceTerms';
import { supplierKeyResolver } from './suppliers';
import { priceExclusion } from './priceExclusions';
import { priceText } from './format';

export interface DocumentPrice {
  doc: Expense;
  rawNames: string[];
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
type Batch = { rawNames: Set<string>; doc: Expense; cents: number; millis: number; complete: boolean };

export function positionHistories(lines: ExpenseLine[], expenses: Expense[], products: Product[]): PositionHistory[] {
  const documents = new Map(expenses.map(e => [e.id, e]));
  const catalog = new Map(products.map(p => [p.id, p]));
  const conflicts = conflictingProductIds(lines, products);
  // Only an unambiguous exact catalogue name/alias can bridge legacy and confirmed rows.
  const owners = new Map<string, Set<string>>();
  for (const product of products) {
    for (const name of [product.name, ...product.aliases]) {
      const key = technicalName(name);
      const ids = owners.get(key) ?? new Set<string>();
      ids.add(product.id);
      owners.set(key, ids);
    }
  }
  const supplierKey = supplierKeyResolver(expenses);
  const groups = new Map<string, { name: string; unit: string; terms: string; family?: string; marking?: string; batches: Map<string, Batch> }>();
  for (const line of lines) {
    const doc = documents.get(line.expenseId);
    const comparedName = nameForPrice(line);
    const raw = technicalName(comparedName);
    if (!doc || doc.currency !== 'RUB' || !raw || priceExclusion(line, doc)) continue;
    const rawUnit = unitName(line.docUnit);
    const serviceUnit = Object.hasOwn(serviceUnits, rawUnit) ? serviceUnits[rawUnit] : undefined;
    const docUnit = serviceUnit ?? (rawUnit === 'куб' ? 'м3' : rawUnit === 'тн' ? 'т' : rawUnit);
    const service = line.meta?.service ?? !!serviceUnit;
    const namedIds = owners.get(raw);
    const namedId = namedIds?.size === 1 ? [...namedIds][0] : undefined;
    const product = !service ? catalog.get(line.productId ?? namedId ?? '') : undefined;
    const verified = product && !comparisonIssue(line, product, conflicts);
    const unit = verified ? product.unit : docUnit;
    if (!unit || (!verified && !physicalUnits.has(unit) && !serviceUnit)) continue;
    const sku = line.meta?.sku?.trim();
    const linked = product && !conflicts.has(product.id) && (verified || (unit === product.unit && namedId === product.id && !sku));
    const poultry = !service ? poultryPriceGroup(raw, doc.vendor) : undefined;
    const identity = poultry ? ['poultry', poultry.name, poultry.condition, poultry.marking, sku || '', sku ? supplierKey(doc) ?? doc.id : ''] : linked ? ['product', product.id] : ['raw', raw, sku || '', sku ? supplierKey(doc) ?? doc.id : ''];
    const basis = priceBasis(line.meta);
    const id = JSON.stringify([service, identity, unit, basis]);
    const family = poultry?.marking ? JSON.stringify([poultry.name, poultry.condition, unit, basis, sku || '', sku ? supplierKey(doc) ?? doc.id : '']) : undefined;
    const terms = [
      poultry?.condition, poultry?.marking, poultry?.review ? 'Требует уточнения' : '',
      service ? 'Услуга' : '', sku && (!linked || poultry) ? sku + ' · ' + doc.vendor : '',
      line.meta?.vat ? vatLabel(line.meta) : '',
      line.meta?.freight ? freightLabel(line.meta) : '',
    ].filter(Boolean).join(' · ');
    const group = groups.get(id) ?? { name: poultry?.name ?? (linked ? product.name : comparedName.trim()), unit, terms, family, marking: poultry?.marking, batches: new Map<string, Batch>() };
    const batch = group.batches.get(doc.id) ?? { doc, cents: 0, millis: 0, complete: true, rawNames: new Set<string>() };
    const quantity = verified ? line.baseQuantity : line.docQuantity;
    if (priceQuantity(quantity) && priceTotal(line.lineTotal) && Math.round(line.lineTotal * 100) > 0) {
      batch.millis += Math.round(quantity * 1000);
      batch.cents += Math.round(line.lineTotal * 100);
    } else batch.complete = false;
    batch.rawNames.add(line.rawName.trim());
    group.batches.set(doc.id, batch);
    groups.set(id, group);
  }

  const byDocument = (a: Expense, b: Expense) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const result: PositionHistory[] = [];
  for (const [id, { name, unit, terms, family, marking, batches }] of groups) {
    const ordered = [...batches.values()].filter(b => b.complete && b.cents > 0 && Number.isSafeInteger(b.cents) && Number.isSafeInteger(b.millis))
      .sort((a, b) => byDocument(a.doc, b.doc));
    const history = ordered.map(({ doc, cents, millis, rawNames }, i) => {
      const prev = ordered[i - 1];
      const price = cents * 10 / millis;
      const point = { doc, rawNames: [...rawNames], price, total: cents / 100, quantity: millis / 1000 };
      if (!prev) return { ...point, delta: null, percent: null };
      if (priceText(price) === priceText(prev.cents * 10 / prev.millis)) return { ...point, delta: 0, percent: 0 };
      const difference = Number(BigInt(cents) * BigInt(prev.millis) - BigInt(prev.cents) * BigInt(millis));
      return { ...point, delta: difference * 10 / millis / prev.millis, percent: difference * 100 / millis / prev.cents };
    });
    if (history.length) result.push({ id, name, unit, terms, family, marking, history });
  }
  return result.sort((a, b) => byDocument(b.history.at(-1)!.doc, a.history.at(-1)!.doc)
    || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id));
}
