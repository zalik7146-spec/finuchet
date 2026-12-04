import type { BaseUnit, Expense, ExpenseLine, Product } from '../types';
import { technicalName, unitName } from './modelIdentity';
import { poultryPriceGroup } from './poultryPrices';
import { supplierKeyResolver } from './suppliers';
import { comparePrices, priceQuantity, priceTotal, type PriceImpact, type PurchasePrice } from './prices';

export interface InvoicePriceImpact extends PriceImpact {
  baselineRows: PurchasePrice[];
  termsUnconfirmed: boolean;
}

/** История цен в единицах накладной. Не выводит НДС, скидку или фасовку из отсутствующих данных. */
export function invoicePriceReport(lines: ExpenseLine[], expenses: Expense[], currentIds: Set<string>) {
  const documents = new Map(expenses.map((e) => [e.id, e]));
  const supplierKey = supplierKeyResolver(expenses);
  const groups = new Map<string, { product: Product; days: Map<string, PurchasePrice[]> }>();
  const eligibleIds = new Set<string>();
  const confirmedTerms = new Set<string>();
  let currentEligibleCount = 0;
  for (const line of lines) {
    const e = documents.get(line.expenseId);
    const name = technicalName(line.rawName);
    const unit = unitName(line.docUnit);
    if (!e || e.currency !== 'RUB' || line.meta?.service || !name || !['кг', 'шт', 'л', 'м'].includes(unit)) continue;
    if (!priceQuantity(line.docQuantity) || !priceTotal(line.lineTotal) || line.lineTotal === 0) continue;
    const vendorId = supplierKey(e);
    if (!vendorId) continue;
    const basis = [line.meta?.vat ?? '', line.meta?.freight ?? ''].join('/');
    const poultry = poultryPriceGroup(name, e.vendor);
    const item = poultry ? [poultry.name, poultry.condition, poultry.marking] : name;
    const displayName = poultry ? [poultry.name, poultry.condition, poultry.marking].filter(Boolean).join(' · ') : line.rawName.trim();
    const id = JSON.stringify([vendorId, item, unit, line.meta?.sku?.trim() ?? '', basis]);
    const group = groups.get(id) ?? {
      product: { id, name: displayName, unit: unit as BaseUnit, aliases: [], createdAt: 0 },
      days: new Map<string, PurchasePrice[]>(),
    };
    const day = group.days.get(e.date) ?? [];
    const quantity = Math.round(line.docQuantity * 1000) / 1000;
    const totalCents = Math.round(line.lineTotal * 100);
    day.push({
      lineId: line.id, rawName: line.rawName, docUnit: line.docUnit, docQuantity: line.docQuantity,
      productId: id, vendor: e.vendor, date: e.date, expenseId: e.id, documentNumber: e.documentNumber,
      quantity, totalCents, unitPrice: totalCents / 100 / quantity, basis,
    });
    eligibleIds.add(line.id);
    if (currentIds.has(e.id)) currentEligibleCount++;
    if (line.meta?.vat && line.meta.freight && line.meta.finalTotal) confirmedTerms.add(line.id);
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
            termsUnconfirmed: !confirmedTerms.has(current.lineId!) || baselineRows.some((row) => !confirmedTerms.has(row.lineId!)),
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
  return { impacts, eligibleIds, currentEligibleCount };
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
