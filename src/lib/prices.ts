import { conflictingProductIds, unitName } from './modelIdentity';
import { priceBasis } from './priceTerms';
import { supplierKeyResolver } from './suppliers';
import { isShipmentCharge } from './shipmentCharges';
import type { Expense, ExpenseLine, Product } from '../types';

export interface PricePoint {
  lineId?: string;
  rawName?: string;
  docUnit?: string;
  docQuantity?: number | null;
  basis?: string;
  vendorId?: string;
  expenseId: string;
  productId: string;
  vendor: string;
  date: string;
  documentNumber: string;
  /** Цена за базовую единицу на указанной основе расчёта. */
  unitPrice: number;
}

const DAY = 86_400_000;
const parse = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

export interface PurchasePrice extends PricePoint {
  quantity: number;
  totalCents: number;
}

export function priceQuantity(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(Math.round(value * 1000)) && Math.round(value * 1000) > 0;
}

export function priceTotal(value: number) {
  return value >= 0 && Number.isSafeInteger(Math.round(value * 100));
}

/** Одна средневзвешенная цена товара на документ. Неполную партию нельзя оценить целиком. */
export function pricePoints(lines: ExpenseLine[], expenses: Expense[]): PurchasePrice[] {
  type Batch = { quantityMillis: number; totalCents: number; complete: boolean };
  const verified: PurchasePrice[] = [];
  const documents = new Map(expenses.map((e) => [e.id, e]));
  const supplierKey = supplierKeyResolver(expenses);
  const batches = new Map<string, Map<string, Batch>>();
  for (const line of lines) {
    if (!line.productId) continue;
    const e = documents.get(line.expenseId);
    if (!e || isShipmentCharge(line, e)) continue;
    if (line.meta) {
      if (!priceQuantity(line.baseQuantity) || !priceTotal(line.lineTotal)) continue;
      verified.push({
        productId: line.productId,
        lineId: line.id,
        rawName: line.rawName,
        docUnit: line.docUnit,
        docQuantity: line.docQuantity,
        vendorId: supplierKey(e) ?? 'expense:' + e.id,
        basis: priceBasis(line.meta),
        date: e.date,
        expenseId: e.id,
        vendor: e.vendor,
        documentNumber: e.documentNumber,
        quantity: line.baseQuantity,
        unitPrice: line.lineTotal / line.baseQuantity,
        totalCents: Math.round(line.lineTotal * 100),
      });
      continue;
    }
    const products = batches.get(line.expenseId) ?? new Map<string, Batch>();
    const batch = products.get(line.productId) ?? { quantityMillis: 0, totalCents: 0, complete: true };
    if (priceQuantity(line.baseQuantity) && priceTotal(line.lineTotal)) {
      batch.quantityMillis += Math.round(line.baseQuantity * 1000);
      batch.totalCents += Math.round(line.lineTotal * 100);
    } else {
      batch.complete = false;
    }
    products.set(line.productId, batch);
    batches.set(line.expenseId, products);
  }
  const result: PurchasePrice[] = [];
  const ordered = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  for (const expense of ordered) {
    for (const [productId, batch] of batches.get(expense.id) ?? []) {
      if (!batch.complete || !Number.isSafeInteger(batch.quantityMillis) || !Number.isSafeInteger(batch.totalCents)) continue;
      const quantity = batch.quantityMillis / 1000;
      result.push({
        expenseId: expense.id,
        date: expense.date,
        documentNumber: expense.documentNumber,
        vendor: expense.vendor,
        vendorId: supplierKey(expense) ?? 'expense:' + expense.id,
        productId,
        quantity,
        totalCents: batch.totalCents,
        unitPrice: batch.totalCents / 100 / quantity,
      });
    }
  }
  return [...result, ...verified].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.documentNumber.localeCompare(b.documentNumber, 'ru', { numeric: true }) ||
      a.expenseId.localeCompare(b.expenseId) ||
      (a.lineId ?? '').localeCompare(b.lineId ?? ''),
  );
}

export interface PriceImpact {
  product: Product;
  current: PurchasePrice;
  previous: PurchasePrice;
  amount: number;
  percent: number | null;
}

export function summarizePriceImpacts(rows: PriceImpact[]) {
  let riseCents = 0;
  let fallCents = 0;
  let unchanged = 0;
  for (const row of rows) {
    const cents = Math.round(row.amount * 100);
    if (cents > 0) riseCents += cents;
    else if (cents < 0) fallCents += cents;
    else unchanged++;
  }
  return { rise: riseCents / 100, fall: fallCents / 100, net: (riseCents + fallCents) / 100, unchanged };
}

export function comparePrices(product: Product, current: PurchasePrice, previous: PurchasePrice): PriceImpact {
  const priorQuantity = BigInt(Math.round(previous.quantity * 1000));
  const currentQuantity = BigInt(Math.round(current.quantity * 1000));
  const numerator = BigInt(current.totalCents) * priorQuantity - BigInt(previous.totalCents) * currentQuantity;
  const magnitude = numerator < 0n ? -numerator : numerator;
  const cents = (2n * magnitude + priorQuantity) / (2n * priorQuantity);
  return {
    product,
    current,
    previous,
    amount: Number(numerator < 0n ? -cents : cents) / 100,
    percent: previous.unitPrice > 0 ? ((current.unitPrice - previous.unitPrice) / previous.unitPrice) * 100 : null,
  };
}

/** Цены передаются в порядке документов. Для всех счетов одного дня база — последний счёт более ранней даты. */
export function priceImpacts(
  points: PurchasePrice[],
  products: Product[],
  currentIds: Set<string>,
  scope: 'company' | 'vendor' = 'company',
): PriceImpact[] {
  const catalog = new Map(products.map((p) => [p.id, p]));
  const latest = new Map<string, PurchasePrice>();
  const earlier = new Map<string, PurchasePrice>();
  const result: PriceImpact[] = [];
  for (const current of points) {
    const key = JSON.stringify([current.productId, current.basis, scope === 'vendor' ? (current.vendorId ?? current.vendor) : null]);
    const last = latest.get(key);
    if (last && last.date < current.date) earlier.set(key, last);
    latest.set(key, current);
    const previous = earlier.get(key);
    const product = catalog.get(current.productId);
    if (!previous || !product || !currentIds.has(current.expenseId)) continue;
    result.push(comparePrices(product, current, previous));
  }
  return result.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.current.date.localeCompare(a.current.date));
}

export interface PriceInsight {
  /** Последняя закупка этого товара с датой документа строго раньше текущей. */
  last: PricePoint | null;
  /** Самая низкая цена за 90 дней до даты документа — только если ниже текущей. */
  best90: PricePoint | null;
  /** Изменение к прошлой закупке, %. */
  deltaPct: number | null;
}

export function priceInsight(productId: string, unitPrice: number, date: string, points: PricePoint[], excludeExpenseId?: string): PriceInsight {
  const now = parse(date);
  const earlier = points.filter((p) => p.productId === productId && p.expenseId !== excludeExpenseId && p.date < date);
  if (!earlier.length) return { last: null, best90: null, deltaPct: null };
  const last = earlier.reduce((a, b) => (b.date >= a.date ? b : a));
  const recent = earlier.filter((p) => now - parse(p.date) <= 90 * DAY);
  const cheapest = recent.length ? recent.reduce((a, b) => (b.unitPrice < a.unitPrice ? b : a)) : null;
  return {
    last,
    best90: cheapest && cheapest.unitPrice < unitPrice ? cheapest : null,
    deltaPct: last.unitPrice > 0 ? ((unitPrice - last.unitPrice) / last.unitPrice) * 100 : null,
  };
}

export interface ProductSummary {
  product: Product;
  last: PricePoint | null;
  /** Предыдущая закупка — для «было → стало». */
  prev: PricePoint | null;
  /** Последняя цена к предыдущей закупке, %. */
  changePct: number | null;
  /** Количество, которое можно выразить в базовой единице товара. */
  boughtQuantity: number;
  /** Количества в единицах документа, ожидающие проверки пересчёта или привязки. */
  documentQuantities: Array<{ unit: string; quantity: number }>;
  /** Строки, в которых отсутствует количество или единица документа. */
  missingQuantityCount: number;
  boughtTotal: number;
}

/** Сводка по справочнику: последняя цена, её изменение и объём закупок за период (пустые границы — без ограничения). */
export function productSummaries(
  products: Product[],
  points: PricePoint[],
  lines: ExpenseLine[],
  expenses: Expense[],
  from: string,
  to: string,
  companyPoints: PricePoint[] = points,
): ProductSummary[] {
  const dateById = new Map(expenses.map((e) => [e.id, e.date]));
  const byProduct = new Map<string, PricePoint[]>();
  // «Последняя» и «предыдущая» цены — на конец периода: более поздние закупки в прошлый период не попадают
  for (const point of points) {
    if (to && point.date > to) continue;
    const history = byProduct.get(point.productId) ?? [];
    history.push(point);
    byProduct.set(point.productId, history);
  }
  const catalog = new Map(products.map((product) => [product.id, product]));
  const conflicts = conflictingProductIds(lines, products);
  type Volume = { baseMillis: number; cents: number; documentMillis: Map<string, number>; missing: number };
  const bought = new Map<string, Volume>();
  for (const line of lines) {
    const date = dateById.get(line.expenseId);
    const product = line.productId ? catalog.get(line.productId) : undefined;
    if (!product || !date || line.meta?.service || (from && date < from) || (to && date > to)) continue;
    const volume = bought.get(product.id) ?? { baseMillis: 0, cents: 0, documentMillis: new Map<string, number>(), missing: 0 };
    volume.cents += Math.round(line.lineTotal * 100);
    const unit = unitName(line.docUnit);
    const quantity = line.docQuantity;
    const base = line.baseQuantity;
    if (!unit || !priceQuantity(quantity)) {
      volume.missing++;
    } else {
      const factor = line.meta?.factor;
      const direct = unit === product.unit && (base === null || base === quantity);
      const converted = line.meta?.confirmed && factor !== undefined && Number.isFinite(factor) && factor > 0
        && priceQuantity(base) && Math.abs(quantity * factor - base) < 0.00051;
      if (!conflicts.has(product.id) && direct) {
        volume.baseMillis += Math.round(quantity * 1000);
      } else if (!conflicts.has(product.id) && converted && base !== null) {
        volume.baseMillis += Math.round(base * 1000);
      } else {
        const originalUnit = line.docUnit.trim();
        volume.documentMillis.set(originalUnit, (volume.documentMillis.get(originalUnit) ?? 0) + Math.round(quantity * 1000));
      }
    }
    bought.set(product.id, volume);
  }
  return products.map((product) => {
    const history = [...(byProduct.get(product.id) ?? [])].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));
    const last = history.at(-1) ?? null;
    const prev = last
      ? (companyPoints.filter((point) => point.productId === product.id && point.date < last.date && point.basis === last.basis).at(-1) ?? null)
      : null;
    const volume = bought.get(product.id);
    return {
      product,
      last,
      prev,
      changePct: last && prev && prev.unitPrice > 0 ? ((last.unitPrice - prev.unitPrice) / prev.unitPrice) * 100 : null,
      boughtQuantity: (volume?.baseMillis ?? 0) / 1000,
      documentQuantities: Array.from(volume?.documentMillis ?? [], ([unit, millis]) => ({ unit, quantity: millis / 1000 })),
      missingQuantityCount: volume?.missing ?? 0,
      boughtTotal: (volume?.cents ?? 0) / 100,
    };
  });
}
