import type { BaseUnit, Expense, ExpenseLine, Product } from '../types';
import {
  conflictingModels,
  conflictingProductIds,
  inconsistentPackLineIds,
  inconsistentQuantity,
  nameForPrice,
  outlierPriceLineIds,
  technicalName,
  unitName,
} from './modelIdentity';
import { poultryPriceGroup } from './poultryPrices';
import { priceBasis } from './priceTerms';
import { supplierKeyResolver } from './suppliers';
import { priceExclusion } from './priceExclusions';
import { comparePrices, priceQuantity, priceTotal, type PriceImpact, type PurchasePrice } from './prices';

export interface InvoicePriceImpact extends PriceImpact {
  baselineRows: PurchasePrice[];
  termsUnconfirmed: boolean;
  termsToReview: { point: PurchasePrice; issues: string[] }[];
}

/** История цен по поставщикам с группировкой по привязанному товару справочника или наименованию строки. */
export function invoicePriceReport(lines: ExpenseLine[], expenses: Expense[], currentIds: Set<string>, products: Product[] = []) {
  const documents = new Map(expenses.map((e) => [e.id, e]));
  const catalog = new Map(products.map((p) => [p.id, p]));
  const conflicts = conflictingProductIds(lines, products);
  const packIssues = inconsistentPackLineIds(lines, products);
  const outlierIssues = outlierPriceLineIds(lines, products);
  const supplierKey = supplierKeyResolver(expenses);
  const groups = new Map<string, { product: Product; days: Map<string, PurchasePrice[]> }>();
  const eligibleIds = new Set<string>();
  const exclusions = new Map<string, string>();
  let currentEligibleCount = 0;
  for (const line of lines) {
    const e = documents.get(line.expenseId);
    if (!e) continue;
    const comparedName = nameForPrice(line);
    const name = technicalName(comparedName);
    const rawUnit = unitName(line.docUnit);
    const unit = rawUnit === 'куб' ? 'м3' : rawUnit;
    const docQuantity = line.docQuantity;
    const vendorId = supplierKey(e);
    let issue = priceExclusion(line, e);
    if (issue) {
      exclusions.set(line.id, issue);
      continue;
    }

    const linkedProduct = line.productId ? catalog.get(line.productId) : undefined;
    const productSafe = Boolean(
      linkedProduct &&
      !conflicts.has(linkedProduct.id) &&
      !conflictingModels([line.rawName, comparedName, linkedProduct.name, ...linkedProduct.aliases]) &&
      !inconsistentQuantity(line, linkedProduct) &&
      !packIssues.has(line.id) &&
      !outlierIssues.has(line.id),
    );
    const hasConvertedBase = Boolean(
      linkedProduct &&
      priceQuantity(line.baseQuantity) &&
      (
        unit === linkedProduct.unit ||
        (line.meta?.factor !== undefined && Number.isFinite(line.meta.factor) && line.meta.factor > 0 &&
          docQuantity !== null && Math.abs(docQuantity * line.meta.factor - line.baseQuantity) < 0.00051) ||
        docQuantity === null ||
        Math.round(line.baseQuantity * 1000) !== Math.round(docQuantity * 1000)
      ),
    );
    const catalogLinked = Boolean(productSafe && linkedProduct && (unit === linkedProduct.unit || hasConvertedBase));
    const effectiveUnit = catalogLinked && linkedProduct ? linkedProduct.unit : unit;
    const effectiveQuantity =
      catalogLinked && linkedProduct
        ? (unit === linkedProduct.unit ? (line.baseQuantity ?? docQuantity) : line.baseQuantity)
        : docQuantity;

    if (line.meta?.service) issue = 'Услуга';
    else if (e.currency !== 'RUB') issue = 'Валюта документа требует пересчёта';
    else if (!name) issue = 'Укажите наименование в накладной';
    else if (packIssues.has(line.id) || outlierIssues.has(line.id)) issue = 'Аномальная цена или разный пересчёт фасовки — проверьте количество';
    else if (productSafe && linkedProduct && !catalogLinked) issue = 'Уточните пересчёт фасовки в единицу товара';
    else if (!catalogLinked && !['кг', 'шт', 'л', 'м', 'уп', 'м2', 'м3', 'см2', 'т', 'г', 'мл'].includes(effectiveUnit)) issue = 'Уточните единицу для сравнения по накладным';
    else if (!priceQuantity(effectiveQuantity)) issue = 'Уточните количество в накладной';
    else if (!priceTotal(line.lineTotal) || Math.round(line.lineTotal * 100) === 0) issue = 'Для оценки нужна положительная сумма строки';
    else if (!vendorId) issue = 'Уточните поставщика';
    if (issue || !vendorId || effectiveQuantity === null) {
      if (issue) exclusions.set(line.id, issue);
      continue;
    }
    const basis = priceBasis(line.meta);
    const poultry = poultryPriceGroup(name, e.vendor);
    const id = poultry
      ? JSON.stringify([vendorId, 'raw', [poultry.name, poultry.condition, poultry.marking], effectiveUnit, line.meta?.sku?.trim() ?? '', basis])
      : catalogLinked && linkedProduct
        ? JSON.stringify([vendorId, 'product', linkedProduct.id, linkedProduct.unit, basis])
        : JSON.stringify([vendorId, 'raw', name, effectiveUnit, line.meta?.sku?.trim() ?? '', basis]);
    const displayName = catalogLinked && linkedProduct
      ? linkedProduct.name
      : poultry
        ? [poultry.name, poultry.condition, poultry.marking].filter(Boolean).join(' · ')
        : comparedName.trim();
    const group = groups.get(id) ?? {
      product: catalogLinked && linkedProduct ? linkedProduct : { id, name: displayName, unit: effectiveUnit as BaseUnit, aliases: [], createdAt: 0 },
      days: new Map<string, PurchasePrice[]>(),
    };
    const day = group.days.get(e.date) ?? [];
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
  for (const { product, days } of groups.values()) {
    let previous: PurchasePrice | undefined;
    let baselineRows: PurchasePrice[] = [];
    for (const date of [...days.keys()].sort()) {
      const rows = days.get(date)!;
      if (previous) {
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
      const totalCents = rows.reduce((sum, row) => sum + row.totalCents, 0);
      const quantityMillis = rows.reduce((sum, row) => sum + Math.round(row.quantity * 1000), 0);
      const quantity = quantityMillis / 1000;
      previous = { ...rows[0], totalCents, quantity, unitPrice: totalCents / 100 / quantity };
      baselineRows = rows;
    }
  }
  impacts.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.current.date.localeCompare(a.current.date));
  return { impacts, eligibleIds, exclusions, currentEligibleCount };
}

export function priceImpactTimeline(impacts: PriceImpact[]) {
  const days = new Map<string, { date: string; rise: number; fall: number }>();
  for (const { current, amount } of impacts) {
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
