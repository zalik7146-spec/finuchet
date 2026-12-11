import { parseQuantity, quantityToInput } from './draftLines';
import { priceExclusion } from './priceExclusions';
import { supplierKeyResolver } from './suppliers';
import type { BaseUnit, DraftLine, Expense, ExpenseLine, Product } from '../types';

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

export function matchModelAndQuantity(
  line: DraftLine,
  vendor: string,
  inn: string | undefined,
  products: Product[],
  history: ExpenseLine[],
  expenses: Expense[],
): { product: Product; quantity: number; factor?: number; priceName?: string } | null {
  const name = technicalName(line.rawName);
  const supplierKey = supplierKeyResolver([...expenses, { vendor, vendorInn: inn }]);
  const source = supplierKey({ vendor, vendorInn: inn });
  const owners = new Map(expenses.map((e) => [e.id, supplierKey(e)]));
  const exact = history.filter(
    (l) =>
      l.meta?.confirmed &&
      l.productId &&
      source !== null && owners.get(l.expenseId) === source &&
      ((technicalName(l.rawName) === name && !(line.meta?.sku && l.meta.sku && line.meta.sku !== l.meta.sku)) ||
        (!!line.meta?.sku && l.meta.sku === line.meta.sku && !conflictingModels([line.rawName, l.rawName]))),
  );
  const ids = new Set(exact.map((l) => l.productId));
  const hasAlias = (product: Product) => product.aliases.some((alias) => technicalName(alias) === name);
  const candidates = products.filter((p) => ids.has(p.id) || technicalName(p.name) === name || hasAlias(p));
  if (candidates.length !== 1) return null;
  const p = candidates[0];
  const names = [line.rawName, p.name, ...p.aliases, ...history.filter((l) => l.productId === p.id).map((l) => l.rawName)];
  if (conflictingModels(names)) return null;
  const qty = parseQuantity(line.docQuantity),
    base = parseQuantity(line.baseQuantity);
  const unit = unitName(line.docUnit);
  if (!qty || !unit) return null;
  const approvedNames = new Map(exact
    .filter((l) => l.productId === p.id && unitName(l.docUnit) === unit && technicalName(l.rawName) === name && l.meta?.priceName)
    .map((l) => [technicalName(nameForPrice(l)), nameForPrice(l)]));
  const priceName = approvedNames.size === 1 ? [...approvedNames.values()][0] : undefined;
  if (unit === p.unit && (qty === base || !line.baseQuantity.trim())) return { product: p, quantity: qty, ...(priceName && { priceName }) };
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

function inferredPackingQuantity(line: DraftLine, unit: BaseUnit): number | null {
  if (unit !== 'кг' && unit !== 'л') return null;
  if (!/^(?:меш(?:ок|ка|ки)?|уп(?:ак(?:овка)?)?|кор(?:об(?:ка)?)?|бут(?:ылка)?|шт)\.?(?:\s|$)/iu.test(line.docUnit.trim())) return null;
  const count = parseQuantity(line.docQuantity);
  if (!count) return null;
  const description = line.rawName + ' ' + line.docUnit;
  if (/\d(?:\s*[×xх*–—/-]\s*\d|\s+\d{3}(?!\d))/iu.test(description)) return null;
  const sizes = [...description.matchAll(/(\d+(?:[,.]\d+)?)\s*(кг|г|мл|л)(?![\p{L}\d])/giu)];
  if (sizes.length !== 1) return null;
  const [, size, rawUnit] = sizes[0];
  const metric = rawUnit.toLowerCase();
  if ((metric === 'кг' || metric === 'г') !== (unit === 'кг')) return null;
  const factor = Number(size.replace(',', '.')) / (metric === 'г' || metric === 'мл' ? 1000 : 1);
  if (!Number.isFinite(factor) || factor <= 0) return null;
  const result = Math.round(count * factor * 1000) / 1000;
  return result > 0 ? result : null;
}

function findUniqueProductByName(products: Product[], raw: string): Product | undefined {
  const key = technicalName(raw);
  if (!key) return undefined;
  const matched = products.filter(
    (p) => technicalName(p.name) === key || p.aliases.some((alias) => technicalName(alias) === key),
  );
  return matched.length === 1 ? matched[0] : undefined;
}

const nameWords = (raw: string) => technicalName(raw).match(/[\p{L}\p{N}]{3,}/gu) ?? [];

function findFuzzyProductByWords(products: Product[], raw: string, history: ExpenseLine[]): Product | undefined {
  const rawWords = new Set(nameWords(raw));
  if (!rawWords.size) return undefined;
  const matched = products.filter((p) => {
    const words = nameWords(p.name);
    if (!words.length || !words.every((w) => rawWords.has(w))) return false;
    return !conflictingModels([raw, p.name, ...p.aliases, ...history.filter((l) => l.productId === p.id).map((l) => l.rawName)]);
  });
  return matched.length === 1 ? matched[0] : undefined;
}

/** Применяет точное совпадение модели или неконфликтующую подсказку ИИ к строке распознанного документа. */
export function applyCatalogMatch(
  line: DraftLine,
  vendor: string,
  inn: string | undefined,
  products: Product[],
  history: ExpenseLine[],
  expenses: Expense[],
): DraftLine {
  if (line.notGoods) return line;

  const match = matchModelAndQuantity(line, vendor, inn, products, history, expenses);
  if (match) {
    return {
      ...line,
      productId: match.product.id,
      baseQuantity: quantityToInput(match.quantity),
      candidate: undefined,
      newProduct: undefined,
      meta: { ...line.meta, confirmed: true, factor: match.factor, priceName: match.priceName },
    };
  }

  const byId = new Map(products.map((p) => [p.id, p]));
  const rawKey = technicalName(line.rawName);
  const historyIds = new Set(
    rawKey ? history.filter((l) => l.productId && technicalName(l.rawName) === rawKey).map((l) => l.productId!) : [],
  );
  const suggestion =
    (line.productId ? byId.get(line.productId) : undefined) ??
    findUniqueProductByName(products, line.rawName) ??
    (line.newProduct?.name.trim() ? findUniqueProductByName(products, line.newProduct.name) : undefined) ??
    (historyIds.size === 1 ? byId.get([...historyIds][0]) : undefined) ??
    findFuzzyProductByWords(products, line.rawName, history);

  const docQty = parseQuantity(line.docQuantity);
  const baseQty = parseQuantity(line.baseQuantity);
  const docUnit = unitName(line.docUnit);

  if (suggestion) {
    const existingNames = [
      line.rawName,
      suggestion.name,
      ...suggestion.aliases,
      ...history.filter((l) => l.productId === suggestion.id).map((l) => l.rawName),
    ];
    if (!conflictingModels(existingNames)) {
      let nextBase = line.baseQuantity;
      if (docUnit === suggestion.unit && docQty !== null && (!line.baseQuantity.trim() || (baseQty !== null && Math.round(docQty * 1000) !== Math.round(baseQty * 1000)))) {
        nextBase = quantityToInput(docQty);
      } else if (!line.baseQuantity.trim()) {
        const packed = inferredPackingQuantity(line, suggestion.unit);
        if (packed !== null) nextBase = quantityToInput(packed);
      }
      return {
        ...line,
        productId: suggestion.id,
        baseQuantity: nextBase,
        candidate: undefined,
        newProduct: undefined,
        meta: { ...line.meta, confirmed: false, factor: undefined, priceName: undefined },
      };
    }
  }

  const safeNewProduct =
    line.newProduct?.name.trim() && !conflictingModels([line.rawName, line.newProduct.name]) ? line.newProduct : undefined;
  let nextBase = line.baseQuantity;
  if (safeNewProduct && !line.baseQuantity.trim()) {
    if (docUnit === safeNewProduct.unit && docQty !== null) {
      nextBase = quantityToInput(docQty);
    } else {
      const packed = inferredPackingQuantity(line, safeNewProduct.unit);
      if (packed !== null) nextBase = quantityToInput(packed);
    }
  }

  return {
    ...line,
    productId: null,
    candidate: undefined,
    newProduct: safeNewProduct,
    baseQuantity: nextBase,
    meta: { ...line.meta, confirmed: false, factor: undefined, priceName: undefined },
  };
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
  if (!product) return 'Уточнить товар';
  if (!line.baseQuantity || line.baseQuantity <= 0 || !Number.isFinite(line.baseQuantity)) return 'Уточнить количество';
  const unit = unitName(line.docUnit);
  if (unit && unit !== product.unit) {
    const factor = line.meta?.factor;
    const hasValidFactor =
      factor !== undefined && Number.isFinite(factor) && factor > 0 &&
      line.docQuantity !== null && Math.abs(line.docQuantity * factor - line.baseQuantity) < 0.00051;
    const hasConvertedQuantity =
      line.docQuantity === null || Math.round(line.docQuantity * 1000) !== Math.round(line.baseQuantity * 1000);
    if (!hasValidFactor && !hasConvertedQuantity) return 'Уточнить пересчёт фасовки';
  }
  return null;
}
