import { parseQuantity } from './draftLines';
import { priceTermsIssues } from './priceTerms';
import { priceExclusion } from './priceExclusions';
import { supplierKeyResolver } from './suppliers';
import type { DraftLine, Expense, ExpenseLine, Product } from '../types';

const grades = [
  /(?<![\p{L}\d])(?:в\s*\/\s*с|высш(?:ий|его|ему|им|ем)?(?:\.?\s+сорт(?:а|у|ом|е)?)?)(?![\p{L}\d])/gu,
  /(?<![\p{L}\d])(?:(?:1|перв(?:ый|ого|ому|ым|ом))\s+сорт(?:а|у|ом|е)?|1\s*\/\s*с)(?![\p{L}\d])/gu,
  /(?<![\p{L}\d])(?:(?:2|втор(?:ой|ого|ому|ым|ом))\s+сорт(?:а|у|ом|е)?|2\s*\/\s*с)(?![\p{L}\d])/gu,
];

export function technicalName(value: string) {
  const name = value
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
  return grades.reduce((name, pattern, index) => name.replace(pattern, `сорт:${index}`), name);
}
function characteristics(raw: string): string[] {
  const s = technicalName(raw);
  return [
    s.match(/\d+(?:×\d+){1,2}[а-яa-z]*/u)?.[0] ?? '',
    s.match(/\d+\s*секц/u)?.[0] ?? '',
    s.match(/(?:pp|pe|pet|пп|пэт)(?:\/(?:pp|pe|pet|map))*/u)?.[0] ?? '',
    s.match(/прозрачн|салатов|черн|чёрн|белый/u)?.[0] ?? '',
    s.match(/\d+(?:\.\d+)?\s*%/u)?.[0] ?? '',
    s.match(/сорт:[012]/u)?.[0] ?? '',
    s.match(/охлажд|заморож/u)?.[0] ?? '',
    s.match(/говядин|свинин|индейк|куриц|бройлер/u)?.[0] ?? '',
    s.match(/филе|бедро|грудка|голень|четверть|тушка/u)?.[0] ?? '',
    s.match(/(?:^|\s)модел[ьи]\s+([\p{L}\d][\p{L}\d./-]*)/u)?.[1] ?? '',
  ];
}
export function conflictingModels(names: string[]) {
  const known: string[] = [];
  for (const name of names) {
    for (const [index, value] of characteristics(name).entries()) {
      if (!value) continue;
      if (known[index] && known[index] !== value) return true;
      known[index] = value;
    }
  }
  return false;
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

export function nameForPrice(line: Pick<ExpenseLine, 'rawName' | 'productId' | 'meta'>) {
  const corrected = line.meta?.priceName?.trim();
  return corrected && line.productId && line.meta?.confirmed && !conflictingModels([line.rawName, corrected])
    ? corrected
    : line.rawName;
}

export function catalogName(value: string) {
  return technicalName(value).replace(/[«»"'“”]/gu, '').replace(/\s+/gu, ' ').trim();
}

export function identifyCatalogModel(
  line: DraftLine,
  vendor: string,
  inn: string | undefined,
  products: Product[],
  history: ExpenseLine[],
  expenses: Expense[],
) {
  const name = catalogName(line.rawName);
  const supplierKey = supplierKeyResolver([...expenses, { vendor, vendorInn: inn }]);
  const source = supplierKey({ vendor, vendorInn: inn });
  const owners = new Map(expenses.map((e) => [e.id, supplierKey(e)]));
  const sameSupplier = history.filter(l =>
    l.meta?.confirmed && l.productId && !l.meta.service && source !== null && owners.get(l.expenseId) === source,
  );
  const sku = line.meta?.sku?.trim();
  const skuMatches = (l: ExpenseLine) => !!sku && l.meta?.sku?.trim() === sku;
  const sameName = sameSupplier.filter(l => catalogName(l.rawName) === name);
  const matchingSku = sameSupplier.filter(skuMatches);
  const exact = [...new Set([
    ...sameName.filter(l => !sku || !l.meta?.sku || skuMatches(l)),
    ...matchingSku.filter(l => !conflictingModels([line.rawName, l.rawName])),
  ])];
  const ids = new Set(exact.map((l) => l.productId));
  const hasAlias = (product: Product) => product.aliases.some((alias) => catalogName(alias) === name);
  const candidates = products.filter((p) => ids.has(p.id) || catalogName(p.name) === name || hasAlias(p));
  if (candidates.length !== 1) return { candidates, exact };
  const p = candidates[0];
  const names = [line.rawName, p.name, ...p.aliases, ...history.filter((l) => l.productId === p.id).map((l) => l.rawName)];
  const generic = /^(?:мука|сыр|масло|продукты|товар|зелень в ассортименте)$/u.test(name);
  const skuConflict = !!sku && sameName.some(l => l.meta?.sku && !skuMatches(l)) && !exact.some(skuMatches);
  const clear = (!generic || exact.some(skuMatches)) && !skuConflict && !conflictingModels(names);
  return { candidates, exact, product: clear ? p : undefined };
}

export function matchModelAndQuantity(
  line: DraftLine,
  vendor: string,
  inn: string | undefined,
  products: Product[],
  history: ExpenseLine[],
  expenses: Expense[],
): { product: Product; quantity: number; factor?: number; priceName?: string } | null {
  const { product, exact } = identifyCatalogModel(line, vendor, inn, products, history, expenses);
  return product ? matchQuantity(line, product, exact) : null;
}

export function matchQuantity(line: DraftLine, p: Product, exact: ExpenseLine[]): {
  product: Product; quantity: number; factor?: number; priceName?: string;
} | null {
  const name = catalogName(line.rawName);
  const qty = parseQuantity(line.docQuantity),
    base = parseQuantity(line.baseQuantity);
  const unit = unitName(line.docUnit);
  if (!qty || !unit) return null;
  const approvedNames = new Map(exact
    .filter((l) => l.productId === p.id && unitName(l.docUnit) === unit && catalogName(l.rawName) === name && l.meta?.priceName)
    .map((l) => [technicalName(nameForPrice(l)), nameForPrice(l)]));
  const priceName = approvedNames.size === 1 ? [...approvedNames.values()][0] : undefined;
  if (unit === p.unit && (qty === base || !line.baseQuantity.trim())) return { product: p, quantity: qty, ...(priceName && { priceName }) };
  if (unit === p.unit) return null;
  const factors = new Set(
    exact
      .filter((l) => l.productId === p.id && unitName(l.docUnit) === unit)
      .map((l) => l.meta?.factor)
      .filter((factor): factor is number => factor !== undefined && Number.isFinite(factor) && factor > 0),
  );
  if (factors.size !== 1) return null;
  const factor = [...factors][0];
  const quantityMillis = Math.round(qty * factor * 1000);
  if (!Number.isSafeInteger(quantityMillis) || quantityMillis <= 0) return null;
  if (line.baseQuantity.trim() && (base === null || Math.abs(qty * factor - base) >= 0.00051)) return null;
  return { product: p, quantity: base ?? quantityMillis / 1000, factor, ...(priceName && { priceName }) };
}

export function matchingModel(...args: Parameters<typeof matchModelAndQuantity>) {
  return matchModelAndQuantity(...args)?.product ?? null;
}

export function conflictingProductIds(lines: ExpenseLine[], products: Product[]) {
  const names = new Map(products.map((p) => [p.id, [p.name, ...p.aliases]]));
  for (const l of lines) if (l.productId) names.get(l.productId)?.push(l.rawName, nameForPrice(l));
  return new Set([...names].filter(([, variants]) => conflictingModels(variants)).map(([id]) => id));
}

export function inconsistentQuantity(line: ExpenseLine, product?: Product): boolean {
  return !!product && !line.meta?.service && unitName(line.docUnit) === product.unit
    && line.docQuantity !== null && line.baseQuantity !== null
    && Math.round(line.docQuantity * 1000) !== Math.round(line.baseQuantity * 1000);
}

export function comparisonIssue(line: ExpenseLine, product?: Product, conflicts?: Set<string>, document?: Pick<Expense, 'categoryId' | 'categoryName'>): string | null {
  const exclusion = priceExclusion(line, document);
  if (exclusion) return exclusion;
  if (line.meta?.service) return 'Услуга';
  if (inconsistentQuantity(line, product)) return 'Расходится количество в одной единице измерения';
  if (product && (conflicts?.has(product.id) || conflictingModels([line.rawName, nameForPrice(line), product.name, ...product.aliases])))
    return 'Конфликт характеристик — разделите товар';
  if (!product || !line.meta?.confirmed) return 'Уточнить товар';
  if (!line.baseQuantity || line.baseQuantity < 0 || !Number.isFinite(line.baseQuantity)
    || !line.docQuantity || line.docQuantity < 0 || !Number.isFinite(line.docQuantity)) return 'Уточнить количество';
  const unit = unitName(line.docUnit);
  if (unit !== product.unit || line.docQuantity !== line.baseQuantity) {
    const factor = line.meta.factor;
    if (!factor || factor < 0 || !Number.isFinite(factor) || !unit || Math.abs(line.docQuantity * factor - line.baseQuantity) >= 0.00051)
      return 'Подтвердить коэффициент пересчёта';
  }
  const terms = priceTermsIssues(line.meta);
  if (terms.length) return 'Проверьте ' + terms.join(', ');
  return null;
}
