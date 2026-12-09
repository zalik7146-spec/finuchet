import type { BaseUnit, Expense, ExpenseLine, Product } from '../types';
import { nameForPrice, technicalName, unitName } from './modelIdentity';
import { poultryPriceGroup } from './poultryPrices';
import { priceBasis, priceTermsIssues } from './priceTerms';
import { supplierKeyResolver } from './suppliers';
import { isShipmentCharge, shipmentPriceReason } from './shipmentCharges';
import { comparePrices, priceQuantity, priceTotal, type PriceImpact, type PurchasePrice } from './prices';

export interface InvoicePriceImpact extends PriceImpact {
  baselineRows: PurchasePrice[];
  termsUnconfirmed: boolean;
  termsToReview: { point: PurchasePrice; issues: string[] }[];
}

/** История цен в единицах накладной. Не выводит НДС, скидку или фасовку из отсутствующих данных. */
export function invoicePriceReport(lines: ExpenseLine[], expenses: Expense[], currentIds: Set<string>) {
  const documents = new Map(expenses.map((e) => [e.id, e]));
  const supplierKey = supplierKeyResolver(expenses);
  const groups = new Map<string, { product: Product; days: Map<string, PurchasePrice[]> }>();
  const eligibleIds = new Set<string>();
  const exclusions = new Map<string, string>();
  const termsByLine = new Map<string, string[]>();
  let currentEligibleCount = 0;
  for (const line of lines) {
    const e = documents.get(line.expenseId);
    if (!e) continue;
    const comparedName = nameForPrice(line);
    const name = technicalName(comparedName);
    const unit = unitName(line.docUnit);
    const docQuantity = line.docQuantity;
    const vendorId = supplierKey(e);
    let issue: string | null = null;
    if (isShipmentCharge(line, e)) issue = shipmentPriceReason;
    else if (line.meta?.service) issue = 'Услуга';
    else if (e.currency !== 'RUB') issue = 'Валюта документа требует пересчёта';
    else if (!name) issue = 'Укажите наименование в накладной';
    else if (!['кг', 'шт', 'л', 'м'].includes(unit)) issue = 'Уточните единицу для сравнения по накладным';
    else if (!priceQuantity(docQuantity)) issue = 'Уточните количество в накладной';
    else if (!priceTotal(line.lineTotal) || Math.round(line.lineTotal * 100) === 0) issue = 'Для оценки нужна положительная сумма строки';
    else if (!vendorId) issue = 'Уточните поставщика';
    if (issue || !vendorId || docQuantity === null) {
      if (issue) exclusions.set(line.id, issue);
      continue;
    }
    const basis = priceBasis(line.meta);
    const poultry = poultryPriceGroup(name, e.vendor);
    const item = poultry ? [poultry.name, poultry.condition, poultry.marking] : name;
    const displayName = poultry ? [poultry.name, poultry.condition, poultry.marking].filter(Boolean).join(' · ') : comparedName.trim();
    const id = JSON.stringify([vendorId, item, unit, line.meta?.sku?.trim() ?? '', basis]);
    const group = groups.get(id) ?? {
      product: { id, name: displayName, unit: unit as BaseUnit, aliases: [], createdAt: 0 },
      days: new Map<string, PurchasePrice[]>(),
    };
    const day = group.days.get(e.date) ?? [];
    const quantity = Math.round(docQuantity * 1000) / 1000;
    const totalCents = Math.round(line.lineTotal * 100);
    day.push({
      lineId: line.id, rawName: line.rawName, docUnit: line.docUnit, docQuantity: line.docQuantity,
      productId: id, vendor: e.vendor, date: e.date, expenseId: e.id, documentNumber: e.documentNumber,
      quantity, totalCents, unitPrice: totalCents / 100 / quantity, basis,
    });
    eligibleIds.add(line.id);
    if (currentIds.has(e.id)) currentEligibleCount++;
    termsByLine.set(line.id, priceTermsIssues(line.meta));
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
          const termsToReview = [current, ...baselineRows].flatMap((point) => {
            const issues = termsByLine.get(point.lineId!) ?? [];
            return issues.length ? [{ point, issues }] : [];
          });
          impacts.push({
            ...comparePrices(product, current, previous),
            baselineRows,
            termsUnconfirmed: termsToReview.length > 0,
            termsToReview,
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
