import { parseQuantity } from './draftLines';
import type { DraftLine, Expense, ExpenseLine, Product } from '../types';

export function technicalName(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/(\d)\s*[хx×]\s*(?=\d)/gu, '$1×')
    .replace(/([а-яa-z])\s+(?=\d+×)/gu, '$1')
    .replace(/(\d),(?=\d)/g, '$1.')
    .replace(/\s*%/g, '%')
    .replace(/(\d)\s*(кг|мл|мм|см|шт|л)(?![а-я])/gu, '$1 $2')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ');
}
export function supplierName(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\\*["«»„“”]/g, '').trim().replace(/\s+/g, ' ');
}

export function supplierKey(vendor: string, inn?: string) {
  return inn ? 'inn:' + inn : 'name:' + supplierName(vendor);
}

function characteristics(raw: string): string[] {
  const s = technicalName(raw);
  return [
    s.match(/\d+(?:×\d+){1,2}[а-яa-z]*/u)?.[0] ?? '',
    s.match(/\d+\s*секц/u)?.[0] ?? '',
    s.match(/(?:pp|pe|pet|пп|пэт)(?:\/(?:pp|pe|pet|map))*/u)?.[0] ?? '',
    s.match(/прозрачн|салатов|черн|чёрн|белый/u)?.[0] ?? '',
    s.match(/\d+(?:\.\d+)?\s*%/u)?.[0] ?? '',
    s.match(/высш|перв(?:ый|ого) сорт|втор(?:ой|ого) сорт|в\/с|[12] сорт/u)?.[0] ?? '',
    s.match(/охлажд|заморож/u)?.[0] ?? '',
    s.match(/говядин|свинин|индейк|куриц|бройлер/u)?.[0] ?? '',
    s.match(/филе|бедро|грудка|голень|четверть|тушка/u)?.[0] ?? '',
  ];
}
export function conflictingModels(names: string[]) {
  const values = names.map(characteristics);
  return values.some((row) => row.some((v, i) => v && values.some((other) => other[i] && other[i] !== v)));
}
export function unitName(name: string) {
  const u = technicalName(name).replace(/\.$/, '');
  return (
    (
      { килограмм: 'кг', килограммы: 'кг', штука: 'шт', штук: 'шт', штуки: 'шт', литр: 'л', литры: 'л', коробка: 'кор', короб: 'кор' } as Record<
        string,
        string
      >
    )[u] ?? u
  );
}
export function matchingModel(
  line: DraftLine,
  vendor: string,
  inn: string | undefined,
  products: Product[],
  history: ExpenseLine[],
  expenses: Expense[],
) {
  const name = technicalName(line.rawName);
  const source = supplierKey(vendor, inn);
  const owners = new Map(expenses.map((e) => [e.id, supplierKey(e.vendor, e.vendorInn)]));
  const exact = history.filter(
    (l) =>
      l.meta?.confirmed &&
      l.productId &&
      owners.get(l.expenseId) === source &&
      ((technicalName(l.rawName) === name && !(line.meta?.sku && l.meta.sku && line.meta.sku !== l.meta.sku)) ||
        (!!line.meta?.sku && l.meta.sku === line.meta.sku && !conflictingModels([line.rawName, l.rawName]))),
  );
  const ids = new Set(exact.map((l) => l.productId));
  const candidates = products.filter((p) => ids.has(p.id) || technicalName(p.name) === name);
  if (candidates.length !== 1) return null;
  const p = candidates[0];
  const names = [line.rawName, p.name, ...p.aliases, ...history.filter((l) => l.productId === p.id).map((l) => l.rawName)];
  if (conflictingModels(names) || (!exact.length && !characteristics(name).some(Boolean))) return null;
  const qty = parseQuantity(line.docQuantity),
    base = parseQuantity(line.baseQuantity);
  if (!qty || !base) return null;
  if (unitName(line.docUnit) === p.unit && qty === base) return p;
  const factors = new Set(
    exact
      .filter((l) => unitName(l.docUnit) === unitName(line.docUnit))
      .map((l) => l.meta?.factor)
      .filter(Boolean),
  );
  return factors.size === 1 && Math.abs(qty * Number([...factors][0]) - base) < 0.00051 ? p : null;
}

export function conflictingProductIds(lines: ExpenseLine[], products: Product[]) {
  const names = new Map(products.map((p) => [p.id, [p.name, ...p.aliases]]));
  for (const l of lines) if (l.productId) names.get(l.productId)?.push(l.rawName);
  return new Set([...names].filter(([, variants]) => conflictingModels(variants)).map(([id]) => id));
}

export function comparisonIssue(line: ExpenseLine, product?: Product, conflicts?: Set<string>): string | null {
  if (line.meta?.service) return 'Услуга';
  if (product && (conflicts?.has(product.id) || conflictingModels([line.rawName, product.name, ...product.aliases])))
    return 'Конфликт характеристик — разделите товар';
  if (!product || !line.meta?.confirmed) return 'Уточнить товар';
  if (!line.baseQuantity || !line.docQuantity) return 'Уточнить количество';
  const unit = unitName(line.docUnit);
  if (unit !== product.unit || line.docQuantity !== line.baseQuantity) {
    if (!line.meta.factor || !unit || Math.abs(line.docQuantity * line.meta.factor - line.baseQuantity) > 0.00051)
      return 'Подтвердить коэффициент пересчёта';
  }
  if (!line.meta.vat || !line.meta.freight || !line.meta.finalTotal) return 'Уточнить НДС, доставку и итог после скидки';
  return null;
}
