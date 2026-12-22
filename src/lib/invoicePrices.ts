import type { BaseUnit, Expense, ExpenseLine, Product } from '../types';
import {
  priceIdentityResolver,
  inconsistentPackLineIds,
  linePriceIssue,
  outlierPriceLineIds,
} from './modelIdentity';
import { priceExclusion } from './priceExclusions';
import { purchaseCalendar } from './priceTerms';
import { comparePrices, priceChangeAmount, priceQuantity, priceTotal, weightedDay, type PriceImpact, type PurchasePrice } from './prices';

export interface InvoicePriceImpact extends PriceImpact {
  baselineRows: PurchasePrice[];
  termsUnconfirmed: boolean;
  termsToReview: { point: PurchasePrice; issues: string[] }[];
}

/** История цен по поставщикам с группировкой по привязанному товару справочника или наименованию строки. */
export function invoicePriceReport(lines: ExpenseLine[], expenses: Expense[], currentIds: Set<string>, products: Product[] = [], pendingVat: ExpenseLine[] = []) {
  const documents = new Map(expenses.map((e) => [e.id, e]));
  const resolve = priceIdentityResolver(lines, products, expenses);
  const packIssues = inconsistentPackLineIds(lines, products);
  const outlierIssues = outlierPriceLineIds(lines, products, expenses);
  const groups = new Map<string, { product: Product; timeline:string; days: Map<string, PurchasePrice[]> }>();
  const calendar = purchaseCalendar<Expense>();
  // Запоминаем дату, но не публикуем спорную цену и не используем её как базу.
  for (const line of pendingVat) {
    const doc = documents.get(line.expenseId);
    if (!doc) continue;
    const {vendorId, timeline} = resolve(line, doc);
    if (vendorId) calendar.add(JSON.stringify([vendorId,timeline]), doc);
  }
  const eligibleIds = new Set<string>();
  const taxGaps = new Set<string>();
  const exclusions = new Map<string, string>();
  let currentEligibleCount = 0;
  for (const line of lines) {
    const e = documents.get(line.expenseId);
    if (!e) continue;
    const { name, raw: comparedName, unit: effectiveUnit, quantity: effectiveQuantity, vendorId, linked,
      product: linkedProduct, poultry, basis, key, timeline } = resolve(line, e);
    let issue = priceExclusion(line, e);
    if (issue) {
      exclusions.set(line.id, issue);
      continue;
    }

    const hold = linePriceIssue(line, linked);
    if (line.meta?.service) issue = 'Услуга';
    else if (e.currency !== 'RUB') issue = 'Валюта документа требует пересчёта';
    else if (!name) issue = 'Укажите наименование в накладной';
    else if (packIssues.has(line.id) || outlierIssues.has(line.id)) issue = 'Аномальная цена или разный пересчёт фасовки — проверьте количество';
    else if (hold) issue = hold;
    else if (!linkedProduct && !['кг', 'шт', 'л', 'м', 'уп', 'м2', 'м3', 'см2', 'т', 'г', 'мл'].includes(effectiveUnit)) issue = 'Уточните единицу для сравнения по накладным';
    else if (!priceQuantity(effectiveQuantity)) issue = 'Уточните количество в накладной';
    else if (!priceTotal(line.lineTotal) || Math.round(line.lineTotal * 100) === 0) issue = 'Для оценки нужна положительная сумма строки';
    else if (!vendorId) issue = 'Уточните поставщика';
    if (issue || !vendorId || effectiveQuantity === null) {
      if (issue) exclusions.set(line.id, issue);
      continue;
    }
    const id = JSON.stringify([vendorId, key]);
    const displayName = linkedProduct
      ? linkedProduct.name
      : poultry
        ? [poultry.name, poultry.condition, poultry.marking].filter(Boolean).join(' · ')
        : comparedName.trim();
    const group = groups.get(id) ?? {
      timeline: JSON.stringify([vendorId,timeline]),
      product: linkedProduct ?? { id, name: displayName, unit: effectiveUnit as BaseUnit, aliases: [], createdAt: 0 },
      days: new Map<string, PurchasePrice[]>(),
    };
    const day = group.days.get(e.date) ?? [];
    calendar.add(group.timeline,e);
    const quantity = Math.round(effectiveQuantity * 1000) / 1000;
    const totalCents = Math.round(line.lineTotal * 100);
    day.push({
      lineId: line.id, rawName: line.rawName, docUnit: line.docUnit, docQuantity: line.docQuantity,
      productId: id, vendor: e.vendor, date: e.date, expenseId: e.id, documentNumber: e.documentNumber,
      quantity, totalCents, unitPrice: totalCents / 100 / quantity, basis,
    });
    eligibleIds.add(line.id);
    if (currentIds.has(e.id)) currentEligibleCount++;
    group.days.set(e.date, day);
    groups.set(id, group);
  }
  const impacts: InvoicePriceImpact[] = [];
  for (const { product, days, timeline } of groups.values()) {
    let previous: PurchasePrice | undefined;
    let baselineRows: PurchasePrice[] = [];
    for (const date of [...days.keys()].sort()) {
      const rows = days.get(date)!;
      if (calendar.gap(timeline,date,previous?.date)) {
        for (const row of rows) if (row.lineId) taxGaps.add(row.lineId);
      } else if (previous) {
        for (const current of rows) {
          if (!currentIds.has(current.expenseId)) continue;
          impacts.push({
            ...comparePrices(product, current, previous),
            baselineRows,
            termsUnconfirmed: false,
            termsToReview: [],
          });
        }
      }
      previous = weightedDay(rows);
      baselineRows = rows;
    }
  }
  impacts.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.current.date.localeCompare(a.current.date));
  return { impacts, eligibleIds, exclusions, currentEligibleCount, taxGaps };
}

export function priceImpactTimeline(impacts: PriceImpact[]) {
  const days = new Map<string, { date: string; rise: number; fall: number }>();
  for (const impact of impacts) {
    const { current } = impact;
    const amount = priceChangeAmount(impact);
    const day = days.get(current.date) ?? { date: current.date, rise: 0, fall: 0 };
    const cents = Math.round(amount * 100);
    day.rise += Math.max(0, cents);
    day.fall += Math.min(0, cents);
    days.set(current.date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
    .map(({ date, rise, fall }) => ({ date, rise: rise / 100, fall: fall / 100 }));
}

export function invoicePriceHistory(impacts: InvoicePriceImpact[]) {
  const rows = new Map<string, PurchasePrice>();
  for (const { current, baselineRows } of impacts) {
    for (const row of [...baselineRows, current]) rows.set(row.lineId!, row);
  }
  const days = new Map<string, { quantityMillis: number; cents: number }>();
  for (const row of rows.values()) {
    const day = days.get(row.date) ?? { quantityMillis: 0, cents: 0 };
    day.quantityMillis += Math.round(row.quantity * 1000);
    day.cents += row.totalCents;
    days.set(row.date, day);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, day]) => ({ date, unitPrice: day.cents * 10 / day.quantityMillis }));
}
