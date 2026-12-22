import { priceText, unitPriceText } from './format';
import { quantityIssue } from './packaging';
import { conflictingProductIds, priceSkuResolver, priceVariant, unitName } from './modelIdentity';
import { priceBasis, purchaseCalendar } from './priceTerms';
import { supplierKeyResolver } from './suppliers';
import { priceExclusion } from './priceExclusions';
import type { Expense, ExpenseLine, Product } from '../types';

export interface PricePoint {
  /** Исходные закупки при объединении нескольких документов за одну дату. */
  sources?: PricePoint[];
  lineId?: string;
  lineIds?: string[];
  variant?: string;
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

/** Одна ссылка на накладную, все исходные строки этой позиции внутри неё. */
export function comparisonDocuments(points: readonly PurchasePrice[]) {
  const documents = new Map<string, { point: PurchasePrice; ids: Set<string> }>();
  for (const point of points) {
    const doc = documents.get(point.expenseId) ?? { point, ids: new Set<string>() };
    if (point.lineId) doc.ids.add(point.lineId);
    for (const id of point.lineIds ?? []) doc.ids.add(id);
    documents.set(point.expenseId, doc);
  }
  return [...documents.values()].map(({ point, ids }) => ({ ...point, lineIds: [...ids] }));
}

export function priceQuantity(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(Math.round(value * 1000)) && Math.round(value * 1000) > 0;
}

export function priceTotal(value: number) {
  return value >= 0 && Number.isSafeInteger(Math.round(value * 100));
}

/** Одна средневзвешенная цена товара на документ. Неполную партию нельзя оценить целиком. */
export function pricePoints(lines: ExpenseLine[], expenses: Expense[], products: Product[] = []): PurchasePrice[] {
  const documents = new Map(expenses.map(e => [e.id, e]));
  const catalog = new Map(products.map(p => [p.id, p]));
  const supplierKey = supplierKeyResolver(expenses);
  const articles = priceSkuResolver(lines,expenses);
  const batches = new Map<string, { point: PurchasePrice; millis: number; complete: boolean }>();
  for (const line of lines) {
    const doc = documents.get(line.expenseId);
    if (!doc || doc.currency !== 'RUB' || !line.productId || line.meta?.service || priceExclusion(line, doc)) continue;
    const product = catalog.get(line.productId);
    const vendorId = supplierKey(doc) ?? 'expense:' + doc.id;
    const variant = priceVariant(line, product?.unit ?? line.docUnit, vendorId, articles.resolve(line,vendorId));
    const basis = priceBasis(line.meta);
    const key = JSON.stringify([doc.id, line.productId, basis, variant]);
    const batch = batches.get(key) ?? {
      point: {
        productId: line.productId, expenseId: doc.id, documentNumber: doc.documentNumber, date: doc.date,
        vendor: doc.vendor, vendorId, basis, variant, lineId: line.id, lineIds: [] as string[],
        rawName: line.rawName, docUnit: line.docUnit, docQuantity: line.docQuantity,
        totalCents: 0, quantity: 0, unitPrice: 0,
      } as PurchasePrice, millis: 0, complete: true,
    };
    const point = batch.point;
    if (point.lineIds!.length) {
      // Не выдаём первую упаковку и её количество за всю покупку.
      point.docUnit = undefined;
      point.docQuantity = undefined;
      point.rawName = undefined;
    }
    point.lineIds!.push(line.id);
    if (!priceQuantity(line.baseQuantity) || !priceTotal(line.lineTotal) || Math.round(line.lineTotal * 100) <= 0 ||
        line.meta?.reviewPrice || line.meta?.reviewProduct || (product && quantityIssue(line, product.unit))) batch.complete = false;
    else {
      batch.millis += Math.round(line.baseQuantity * 1000);
      point.totalCents += Math.round(line.lineTotal * 100);
    }
    batches.set(key, batch);
  }
  const result: PurchasePrice[] = [];
  for (const { point, millis, complete } of batches.values()) {
    if (!complete || !Number.isSafeInteger(millis) || !Number.isSafeInteger(point.totalCents)) continue;
    point.quantity = millis / 1000;
    point.unitPrice = point.totalCents * 10 / millis;
    result.push(point);
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) ||
    a.documentNumber.localeCompare(b.documentNumber, 'ru', { numeric: true }) ||
    documents.get(a.expenseId)!.createdAt - documents.get(b.expenseId)!.createdAt ||
    a.expenseId.localeCompare(b.expenseId) || (a.lineId ?? '').localeCompare(b.lineId ?? ''));
}

export interface PriceImpact {
  product: Product;
  current: PurchasePrice;
  previous: PurchasePrice;
  /** Арифметическая разница, включая возможную копейку округления двух исходных сумм. */
  amount: number;
  percent: number | null;
  roundingOnly?: true;
  /** Накладные предыдущего дня закупки, из которых рассчитана средняя. */
  baselineRows?: PurchasePrice[];
}

export const priceChangeAmount = (row: PriceImpact) => row.roundingOnly ? 0 : row.amount;

export function summarizePriceImpacts(rows: PriceImpact[]) {
  let riseCents = 0;
  let fallCents = 0;
  let unchanged = 0;
  for (const row of rows) {
    const cents = Math.round(priceChangeAmount(row) * 100);
    if (cents > 0) riseCents += cents;
    else if (cents < 0) fallCents += cents;
    else unchanged++;
  }
  return { rise: riseCents / 100, fall: fallCents / 100, net: (riseCents + fallCents) / 100, unchanged };
}

type ComparablePrice = Pick<PurchasePrice,'totalCents'|'quantity'|'unitPrice'>;

/** Разница стоимости текущего объёма. В обоих отчётах и на графике используем
 * суммы в копейках и исходное количество, без округления цены за единицу. */
export function volumeDifference(current:ComparablePrice, previous:ComparablePrice) {
  const priorQuantity = BigInt(Math.round(previous.quantity * 1000));
  const currentQuantity = BigInt(Math.round(current.quantity * 1000));
  const numerator = BigInt(current.totalCents) * priorQuantity - BigInt(previous.totalCents) * currentQuantity;
  const magnitude = numerator < 0n ? -numerator : numerator;
  const cents = (2n * magnitude + priorQuantity) / (2n * priorQuantity);
  // Каждая сумма округлена до копейки. Возможные цены перекрываются, если
  // |S1/Q1 − S2/Q2| < 0,5/Q1 + 0,5/Q2 (S в копейках). Значимые суммы сохраняем.
  const roundingOnly = magnitude > 0n && cents <= 1n && 2n * magnitude < priorQuantity + currentQuantity
    && (cents === 0n || priceText(current.unitPrice) === priceText(previous.unitPrice));
  const difference = roundingOnly ? 0 : Number(numerator);
  return {
    amount: Number(numerator < 0n ? -cents : cents) / 100,
    delta: difference * 10 / Number(currentQuantity) / Number(priorQuantity),
    percent: previous.totalCents > 0 ? difference * 100 / Number(currentQuantity) / previous.totalCents : null,
    ...(roundingOnly ? { roundingOnly: true as const } : {}),
  };
}

export function comparePrices(product: Product, current: PurchasePrice, previous: PurchasePrice): PriceImpact {
  return {product,current,previous,...volumeDifference(current,previous)};
}

/** Общая цена дня взвешена по объёму. Не переносим реквизиты одной накладной на несколько. */
export function weightedDay(rows: PurchasePrice[]): PurchasePrice | undefined {
  if (!rows.length) return;
  if (rows.length === 1) return rows[0];
  const totalCents = rows.reduce((sum, p) => sum + p.totalCents, 0);
  const millis = rows.reduce((sum, p) => sum + Math.round(p.quantity * 1000), 0);
  if (!Number.isSafeInteger(totalCents) || !Number.isSafeInteger(millis) || millis <= 0) return;
  const vendors = new Set(rows.map(r=>r.vendorId ?? r.vendor));
  return {
    ...rows[0], totalCents, quantity: millis / 1000, unitPrice: totalCents * 10 / millis,
    sources:rows, expenseId:'', vendor: vendors.size === 1 ? rows[0].vendor : 'Поставщиков · ' + vendors.size,
    vendorId: vendors.size === 1 ? rows[0].vendorId : undefined,
    documentNumber: '', rawName: undefined, lineId: undefined, lineIds: undefined,
    docQuantity: undefined, docUnit: undefined,
  };
}

/** Номер документа не задаёт время. Берём все сравнимые закупки в последний более ранний день. */
export function priceImpacts(
  points: PurchasePrice[],
  products: Product[],
  currentIds: Set<string>,
  scope: 'company' | 'vendor' = 'company',
): PriceImpact[] {
  return priceComparisonReport(points,products,currentIds,scope).impacts;
}

export function priceComparisonReport(
  points: PurchasePrice[], products: Product[], currentIds: Set<string>, scope: 'company' | 'vendor' = 'company',
  calendarPoints: PurchasePrice[] = points,
) {
  const taxGaps = new Set<string>();
  const catalog = new Map(products.map((p) => [p.id, p]));
  const latest = new Map<string, PurchasePrice[]>();
  const earlier = new Map<string, { previous: PurchasePrice; baselineRows?: PurchasePrice[] }>();
  const calendar = purchaseCalendar<PurchasePrice>();
  const timeline = (p: PurchasePrice) => JSON.stringify([p.productId,p.variant,scope==='vendor' ? p.vendorId ?? p.vendor : null]);
  for (const point of calendarPoints) calendar.add(timeline(point),point);
  const result: PriceImpact[] = [];
  for (const current of points) {
    const key = JSON.stringify([current.productId, current.basis, current.variant, scope === 'vendor' ? (current.vendorId ?? current.vendor) : null]);
    const day = latest.get(key);
    if (day && day[0].date < current.date) {
      const previous = weightedDay(day);
      if (previous) earlier.set(key, { previous, ...((scope === 'vendor' || day.length > 1) && { baselineRows: day }) });
      else earlier.delete(key);
    }
    if (day && day[0].date === current.date) day.push(current);
    else latest.set(key, [current]);
    const base = earlier.get(key);
    const product = catalog.get(current.productId);
    if (!product || !currentIds.has(current.expenseId)) continue;
    if (calendar.gap(timeline(current),current.date,base?.previous.date)) {
      for (const id of current.lineIds ?? [current.lineId]) if (id) taxGaps.add(id);
      continue;
    }
    if (!base) continue;
    result.push({ ...comparePrices(product, current, base.previous), ...base });
  }
  result.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.current.date.localeCompare(a.current.date));
  return {impacts:result,taxGaps};
}

export interface PriceInsight {
  /** Последняя закупка этого товара с датой документа строго раньше текущей. */
  last: PricePoint | null;
  /** Самая низкая цена за 90 дней до даты документа — только если ниже текущей. */
  best90: PricePoint | null;
  /** Изменение к прошлой закупке, %. */
  deltaPct: number | null;
}

function lastPurchaseDay(points: PricePoint[], basis?: string) {
  if (!points.length) return null;
  const last = points.reduce((a, b) => (b.date >= a.date ? b : a));
  const rows = points.filter(p=>p.date === last.date && p.variant === last.variant && (p.basis ?? 'payable') === (basis ?? last.basis ?? 'payable'));
  if (!rows.length) return null;
  if (rows.length === 1) return rows[0];
  if (!rows.every(hasTotals)) return null;
  return weightedDay(rows) ?? null;
}

function hasTotals(p:PricePoint): p is PurchasePrice {
  return 'totalCents' in p && typeof p.totalCents === 'number' && p.totalCents>0 && Number.isSafeInteger(p.totalCents) &&
    'quantity' in p && typeof p.quantity === 'number' && priceQuantity(p.quantity);
}

function changePercent(current:{unitPrice:number; quantity?:number; totalCents?:number},previous:PricePoint) {
  if (current.totalCents !== undefined && Number.isSafeInteger(current.totalCents) &&
      current.quantity !== undefined && priceQuantity(current.quantity) && hasTotals(previous)) {
    return volumeDifference({unitPrice:current.unitPrice,quantity:current.quantity,totalCents:current.totalCents},previous).percent;
  }
  if (previous.unitPrice <= 0) return null;
  return unitPriceText(previous.unitPrice) === unitPriceText(current.unitPrice) ? 0 :
    (current.unitPrice - previous.unitPrice) / previous.unitPrice * 100;
}

export function priceInsight(productId: string, unitPrice: number, date: string, points: PricePoint[], excludeExpenseId?: string,
  volume?: Pick<ComparablePrice,'quantity'|'totalCents'>, basis?:string): PriceInsight {
  const now = parse(date);
  const earlier = points.filter((p) => p.productId === productId && p.expenseId !== excludeExpenseId && p.date < date);
  const last = lastPurchaseDay(earlier,basis);
  if (!last) return { last: null, best90: null, deltaPct: null };
  const recent = earlier.filter((p) => now - parse(p.date) <= 90 * DAY && (p.basis ?? 'payable') === (last.basis ?? 'payable'));
  const cheapest = recent.length ? recent.reduce((a, b) => (b.unitPrice < a.unitPrice ? b : a)) : null;
  const current = { unitPrice, ...volume };
  return {
    last,
    best90: cheapest && (changePercent(current,cheapest) ?? 0)>0 ? cheapest : null,
    deltaPct: changePercent(current,last),
  };
}

export interface ProductSummary {
  product: Product;
  last: PricePoint | null;
  multiplePrices?: {count:number; date:string};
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
  checkedLines?: ReadonlySet<string>,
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
      // Для старых строк без сохранённого коэффициента используем только пересчёт,
      // который уже прошёл проверку в том же наборе цен.
      const converted = priceQuantity(base) && !quantityIssue(line, product.unit) &&
        (checkedLines?.has(line.id) || (line.meta?.confirmed && factor !== undefined));
      const verified = !conflicts.has(product.id) && (!checkedLines || checkedLines.has(line.id));
      if (verified && direct) {
        volume.baseMillis += Math.round(quantity * 1000);
      } else if (verified && converted && base !== null) {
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
    const latestDate = history.at(-1)?.date;
    const variants = new Set(history.filter(p=>p.date === latestDate).map(p=>JSON.stringify([p.variant ?? '',p.basis ?? 'payable'])));
    const multiplePrices = latestDate && variants.size > 1 ? {count:variants.size,date:latestDate} : undefined;
    const last = multiplePrices ? null : lastPurchaseDay(history);
    const prev = last
      ? lastPurchaseDay(companyPoints.filter((point) => point.productId === product.id && point.date < last.date && point.variant === last.variant),last.basis ?? 'payable')
      : null;
    const volume = bought.get(product.id);
    return {
      product,
      last,
      ...(multiplePrices && {multiplePrices}),
      prev,
      changePct: last && prev ? changePercent(last,prev) : null,
      boughtQuantity: (volume?.baseMillis ?? 0) / 1000,
      documentQuantities: Array.from(volume?.documentMillis ?? [], ([unit, millis]) => ({ unit, quantity: millis / 1000 })),
      missingQuantityCount: volume?.missing ?? 0,
      boughtTotal: (volume?.cents ?? 0) / 100,
    };
  });
}
