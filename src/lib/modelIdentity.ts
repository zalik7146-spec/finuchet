import { parseQuantity, quantityToInput } from './draftLines';
import { unitName, metricConversionQuantity, packageIdentity, packingFactor, quantityIssue, sameQuantity, variableWeight } from './packaging';
import { priceBasis } from './priceTerms';
import { priceExclusion } from './priceExclusions';
import { poultryPriceGroup } from './poultryPrices';
import { electricalPart } from './electrical';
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
    .replace(/ё/gu, 'е')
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
function poultryCut(s: string): string {
  const n = s.replace(/ё/g, 'е');
  if (/окороч/u.test(n)) {
    if (/бескост|филе/u.test(n)) return /без\s+кож/u.test(n) ? 'окорочок:бк-бкож' : 'окорочок:бк-скож';
    return 'окорочок:кость';
  }
  if (/бедр/u.test(n)) return /без\s+кож/u.test(n) ? 'бедро:бкож' : 'бедро';
  if (/грудк|филе/u.test(n)) return /(?<![\p{L}\d])мал(?:ое|ый|ая)(?![\p{L}\d])/u.test(n) ? 'филе:малое' : 'филе:основное';
  if (/крыл/u.test(n)) return 'крыло';
  if (/голен/u.test(n)) return 'голень';
  if (/четверт/u.test(n)) return 'четверть';
  if (/тушк/u.test(n)) return /бескост|шаурм/u.test(n) ? 'тушка:бк' : 'тушка';
  return '';
}

function preservationState(s: string): string {
  const n = s.replace(/ё/g, 'е');
  if (/(?<![\p{L}\d])(?:ж\/б|консерв[\p{L}]*|маринов[\p{L}]*)(?![\p{L}\d])/u.test(n)) return 'консерв';
  if (/(?<![\p{L}\d])(?:быстрозаморож[\p{L}]*|заморож[\p{L}]*|зам|с\/м)(?![\p{L}\d])/u.test(n)) return 'заморож';
  if (/(?<![\p{L}\d])(?:охлажд[\p{L}]*|охл)(?![\p{L}\d])/u.test(n)) return 'охлажд';
  if (/(?<![\p{L}\d])сушен[\p{L}]*(?![\p{L}\d])/u.test(n)) return 'сушен';
  return '';
}

function characteristics(raw: string): string[] {
  const s = technicalName(raw);
  const isLabel = /этикетк|\d+(?:×\d+)+\s*мм/u.test(s);
  return [
    s.match(/\d+(?:×\d+){1,2}[а-яa-z]*/u)?.[0] ?? '',
    s.match(/\d+\s*секц/u)?.[0] ?? '',
    s.match(/(?:pp|pe|pet|пп|пэт)(?:\/(?:pp|pe|pet|map))*/u)?.[0] ?? '',
    s.match(/прозрачн|салатов|черн|чёрн|белый/u)?.[0] ?? '',
    s.match(/\d+(?:\.\d+)?\s*%/u)?.[0] ?? '',
    s.match(/сорт:[012]/u)?.[0] ?? '',
    preservationState(s),
    electricalPart(raw),
    isLabel ? '' : (s.match(/говядин|свинин|индейк|куриц|бройлер/u)?.[0] ?? ''),
    isLabel ? '' : poultryCut(s),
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
export { unitName, metricConversionQuantity } from './packaging';

export function nameForPrice(line: Pick<ExpenseLine, 'rawName' | 'productId' | 'meta'>) {
  const corrected = line.meta?.priceName?.trim();
  return corrected && line.productId && line.meta?.confirmed && !conflictingModels([line.rawName, corrected])
    ? corrected
    : line.rawName;
}

export function catalogName(value: string) {
  return technicalName(value).replace(/[«»"'“”]/gu, '').replace(/\s+/gu, ' ').trim();
}

/** Артикул рассматриваем только вместе с названием. Повтор кода у продавца не меняет товар. */
function skuNameMatches(a: string, b: string) {
  const tokens = (s: string) => catalogName(s).replace(/сорт:\d/gu, '')
    .replace(/\d+(?:[.,]\d+)?\s*(?:кг|гр|г|мл|л|шт)(?!\p{L})/gu, '')
    .match(/[\p{L}\d]{2,}/gu)?.filter(w => !['товар', 'мешок', 'упаковка', 'коробка', 'пачка', 'короб', 'фасовка'].includes(w)) ?? [];
  const left = tokens(a);
  const right = tokens(b);
  return left.length > 0 && right.length > 0 && left[0] === right[0] &&
    (left.every(t => right.includes(t)) || right.every(t => left.includes(t)));
}

function comparableName(s: string) {
  return catalogName(s)
    .replace(/\s+\(?\s*(?:(?:мешок|меш|фасовка|короб(?:ка)?|пачка|упаковка|пакет|бутылка|по)\.?\s+)?\d+(?:[.,]\d+)?\s*(?:кг|гр|г|мл|л)\s*\)?$/u, '')
    .replace(/^(мука пшеничная) хлебопекарная(?= сорт:[012]$)/u, '$1')
    .trim();
}

/** Готовим указатели один раз на накладную, а не просматриваем все документы для каждой строки. */
export function catalogMatcher(
  vendor: string,
  inn: string | undefined,
  products: Product[],
  history: ExpenseLine[],
  expenses: Expense[],
) {
  const supplierKey = supplierKeyResolver([...expenses, { vendor, vendorInn: inn }]);
  const source = supplierKey({ vendor, vendorInn: inn });
  const owners = new Map(expenses.map((e) => [e.id, supplierKey(e)]));
  const catalog = new Map(products.map(p => [p.id, p]));
  const mainNames = new Map<string, Product[]>();
  const aliases = new Map<string, Product[]>();
  const bulkNames = new Map<string, Product[]>();
  const byName = new Map<string, ExpenseLine[]>();
  const bySku = new Map<string, ExpenseLine[]>();
  const previous = new Map<string, Set<string>>();
  function add<T>(map: Map<string, T[]>, key: string, value: T) {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key,[value]);
  }
  for (const p of products) {
    add(mainNames, catalogName(p.name), p);
    for (const alias of p.aliases) add(aliases, catalogName(alias), p);
    if (p.unit === 'кг' || p.unit === 'л') {
      for (const n of [p.name,...p.aliases]) add(bulkNames, comparableName(n), p);
    }
  }
  for (const row of history) {
    if (!row.productId || row.meta?.service || row.meta?.reviewPrice || row.meta?.reviewProduct) continue;
    const names = previous.get(row.productId) ?? new Set<string>();
    names.add(row.rawName);
    previous.set(row.productId,names);
    if (!row.meta?.confirmed || source === null || owners.get(row.expenseId) !== source) continue;
    add(byName, catalogName(row.rawName), row);
    add(bySku, row.meta.sku?.trim().toLowerCase() || '', row);
  }
  return (line: DraftLine) => {
    const name = catalogName(line.rawName);
    const sku = line.meta?.sku?.trim().toLowerCase();
    const skuMatches = (l: ExpenseLine) => !!sku && l.meta?.sku?.trim().toLowerCase() === sku;
    const sameName = byName.get(name) ?? [];
    const matchingSku = sku ? bySku.get(sku) ?? [] : [];
    const skuMismatch = matchingSku.some(l => {
      const unit = catalog.get(l.productId ?? '')?.unit ?? unitName(l.docUnit);
      return !skuNameMatches(line.rawName, l.rawName) || conflictingModels([line.rawName, l.rawName]) ||
        packageIdentity(line.rawName, unit) !== packageIdentity(l.rawName, unit);
    });
    const exact = [...new Set([
      ...sameName.filter(l => !sku || !l.meta?.sku || skuMatches(l)),
      ...matchingSku.filter(l => !skuMismatch),
    ])];
    const ids = new Set(exact.map((l) => l.productId));
    const compact = comparableName(line.rawName);
    // A verified supplier can disambiguate a shared alias. A conflicting primary name always needs review.
    const full = new Set(mainNames.get(name));
    for (const id of ids) {
      const product = id && catalog.get(id);
      if (product) full.add(product);
    }
    if (ids.size !== 1) for (const p of aliases.get(name) ?? []) full.add(p);
    const candidates = full.size || !compact || !/\p{L}/u.test(compact) ? [...full] : [...new Set(bulkNames.get(compact))];
    if (candidates.length !== 1 || skuMismatch) return { candidates, exact, skuMismatch };
    const p = candidates[0];
    const names = [line.rawName, p.name, ...p.aliases, ...(previous.get(p.id) ?? [])];
    const generic = /^(?:мука|сыр|масло|продукты|товар|зелень в ассортименте)$/u.test(compact);
    const skuConflict = !!sku && sameName.some(l => l.meta?.sku && !skuMatches(l)) && !exact.some(skuMatches);
    const size = packageIdentity(line.rawName, p.unit);
    const sizeConflict = Boolean(packageIdentity(p.name, p.unit)) && packageIdentity(p.name, p.unit) !== size;
    const clear = (!generic || (exact.length > 0 && ids.size === 1)) && !sizeConflict && !skuConflict && !conflictingModels(names);
    return { candidates, exact, product: clear ? p : undefined };
  };
}

export function identifyCatalogModel(line: DraftLine, ...args: Parameters<typeof catalogMatcher>) {
  return catalogMatcher(...args)(line);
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
  const metric = metricConversionQuantity(qty, line.docUnit, p.unit);
  if (metric && (!line.baseQuantity.trim() || (base !== null && Math.abs(metric.quantity - base) < 0.00051))) {
    return { product: p, quantity: metric.quantity, factor: metric.factor, ...(priceName && { priceName }) };
  }
  if (metric || ['г', 'кг', 'т', 'л', 'мл', 'м', 'т.шт'].includes(unit)) return null;
  if (variableWeight(line.rawName,line.docUnit,p.unit)) return null;
  const printed = packingFactor(line.rawName, line.docUnit, p.unit);
  const source = exact.filter(l => l.productId === p.id && unitName(l.docUnit) === unit);
  if (source.some(l => l.meta?.factor !== undefined && quantityIssue(l, p.unit))) return null;
  const factors = new Set(
    source
      .map((l) => l.meta?.factor)
      .filter((factor): factor is number => factor !== undefined && Number.isFinite(factor) && factor > 0),
  );
  if (printed !== undefined) factors.add(printed);
  if (factors.size !== 1) return null;
  const factor = [...factors][0];
  const quantityMillis = Math.round(qty * factor * 1000);
  if (!Number.isSafeInteger(quantityMillis) || quantityMillis <= 0 || Math.abs(qty * factor - quantityMillis / 1000) > 1e-8) return null;
  if (line.baseQuantity.trim() && (base === null || Math.abs(qty * factor - base) >= 0.00051)) return null;
  return { product: p, quantity: base ?? quantityMillis / 1000, factor, ...(priceName && { priceName }) };
}

export function matchingModel(...args: Parameters<typeof matchModelAndQuantity>) {
  return matchModelAndQuantity(...args)?.product ?? null;
}

function inferredPackingQuantity(line: DraftLine, unit: BaseUnit): number | null {
  const count = parseQuantity(line.docQuantity);
  const factor = packingFactor(line.rawName, line.docUnit, unit);
  if (!count || !factor) return null;
  const value = Math.round(count * factor * 1000) / 1000;
  return value > 0 && Math.abs(value - count * factor) < 1e-8 ? value : null;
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
      let nextFactor: number | undefined;
      if (docUnit === suggestion.unit && docQty !== null && (!line.baseQuantity.trim() || (baseQty !== null && Math.round(docQty * 1000) !== Math.round(baseQty * 1000)))) {
        nextBase = quantityToInput(docQty);
      } else {
        const metric = metricConversionQuantity(docQty, line.docUnit, suggestion.unit);
        if (metric && (!line.baseQuantity.trim() || (baseQty !== null && docQty !== null && Math.round(docQty * 1000) === Math.round(baseQty * 1000)))) {
          nextBase = quantityToInput(metric.quantity);
          nextFactor = metric.factor;
        } else if (!line.baseQuantity.trim()) {
          const packed = inferredPackingQuantity(line, suggestion.unit);
          if (packed !== null) nextBase = quantityToInput(packed);
        }
      }
      return {
        ...line,
        productId: suggestion.id,
        baseQuantity: nextBase,
        candidate: undefined,
        newProduct: undefined,
        meta: { ...line.meta, confirmed: false, factor: nextFactor, priceName: undefined },
      };
    }
  }

  const safeNewProduct =
    line.newProduct?.name.trim() && !conflictingModels([line.rawName, line.newProduct.name]) ? line.newProduct : undefined;
  let nextBase = line.baseQuantity;
  if (safeNewProduct?.unit && !line.baseQuantity.trim()) {
    if (docUnit === safeNewProduct.unit && docQty !== null) {
      nextBase = quantityToInput(docQty);
    } else {
      const metric = metricConversionQuantity(docQty, line.docUnit, safeNewProduct.unit);
      if (metric) {
        nextBase = quantityToInput(metric.quantity);
      } else {
        const packed = inferredPackingQuantity(line, safeNewProduct.unit);
        if (packed !== null) nextBase = quantityToInput(packed);
      }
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
  const names = new Map(products.map((p) => [p.id, new Set([p.name, ...p.aliases])]));
  for (const l of lines) if (l.productId) names.get(l.productId)?.add(l.rawName).add(nameForPrice(l));
  return new Set([...names].filter(([, variants]) => conflictingModels([...variants])).map(([id]) => id));
}

export function inconsistentQuantity(line: ExpenseLine, product?: Product): boolean {
  return !!product && !line.meta?.service && unitName(line.docUnit) === product.unit
    && line.docQuantity !== null && line.baseQuantity !== null
    && !sameQuantity(line.docQuantity, line.baseQuantity);
}

const hasConfirmedFactor = (line: ExpenseLine) => {
  const factor = line.meta?.factor;
  return Boolean(
    line.meta?.confirmed &&
    factor !== undefined &&
    Number.isFinite(factor) &&
    factor > 0 &&
    line.docQuantity !== null &&
    Math.abs(line.docQuantity * factor - (line.baseQuantity ?? 0)) < 0.00051,
  );
};

/** Строки одного и того же товара и фасовки с противоречащими коэффициентами пересчёта. */
export function inconsistentPackLineIds(lines: ExpenseLine[], products: Product[]): Set<string> {
  const catalog = new Map(products.map((p) => [p.id, p]));
  const groups = new Map<string, Array<{ line: ExpenseLine; factor: number }>>();
  for (const l of lines) {
    const p = l.productId ? catalog.get(l.productId) : undefined;
    const u = unitName(l.docUnit);
    if (!p || l.meta?.service || !u || u === p.unit || inconsistentQuantity(l, p) || variableWeight(l.rawName,u,p.unit)) continue;
    if (!l.docQuantity || l.docQuantity <= 0 || !l.baseQuantity || l.baseQuantity <= 0) continue;
    const k = JSON.stringify([p.id, technicalName(nameForPrice(l)), u]);
    const list = groups.get(k) ?? [];
    list.push({ line: l, factor: l.baseQuantity / l.docQuantity });
    groups.set(k, list);
  }
  const bad = new Set<string>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const factors = list.map((x) => x.factor);
    const min = Math.min(...factors);
    const max = Math.max(...factors);
    if (min <= 0 || max / min <= 1.02) continue;
    const confirmedFactors = list.filter((x) => hasConfirmedFactor(x.line)).map((x) => x.factor);
    const confirmedUnique = confirmedFactors.length > 0 && Math.max(...confirmedFactors) / Math.min(...confirmedFactors) <= 1.02;
    for (const { line } of list) {
      if (!confirmedUnique || !hasConfirmedFactor(line)) bad.add(line.id);
    }
  }
  return bad;
}

/** Назначение, явно заявленное на одной упаковке, нельзя переносить на все поставки масла. */
export function oilUsage(name: string) {
  const text = technicalName(name);
  if (!/(?:масл[оа]|жир|фритюрн)/u.test(text)) return '';
  return [
    /фритюр/u.test(text) && 'Для фритюра',
    /нерафинир/u.test(text) && 'Нерафинированное',
    /высокоолеин/u.test(text) && 'Высокоолеиновое',
  ].filter(Boolean).join(' · ');
}

type PricedItem = Pick<ExpenseLine, 'rawName' | 'meta' | 'productId' | 'docUnit'>;
const supplierArticle = (line: PricedItem) => line.meta?.sku?.normalize('NFKC').trim() || '';

/** У ранних сканов мог отсутствовать артикул. Связываем только идентичную подробную
 * строку в том же справочнике, у одного поставщика и при однозначном соответствии
 * в обе стороны. Результат служит ключом расчёта, исходные реквизиты не меняются. */
export function priceSkuResolver(lines: ExpenseLine[], expenses: Expense[]) {
  const supplier = supplierKeyResolver(expenses);
  const owners = new Map(expenses.map(doc=>[doc.id, supplier(doc)]));
  const byName = new Map<string,string|null>();
  const bySku = new Map<string,string|null>();
  const documentKey = (line: PricedItem, owner:string) => {
    if (!line.productId || !line.docUnit || !owner || line.meta?.service || line.meta?.reviewPrice || line.meta?.reviewProduct) return;
    const name = technicalName(line.rawName);
    if (name.length < 16 || new Set(name.match(/[\p{L}\d]{2,}/gu)).size < 4) return;
    if (!preservationState(name) && !packageIdentity(name,'уп') && !/сорт:[012]|\d%|\d×\d/u.test(name)) return;
    return JSON.stringify([owner,line.productId,unitName(line.docUnit),name]);
  };
  const codeKey = (owner:string,code:string) => JSON.stringify([owner,code.toLowerCase()]);
  for (const line of lines) {
    const sku = supplierArticle(line);
    const owner = owners.get(line.expenseId);
    if (!owner || !sku) continue;
    const key = documentKey(line,owner);
    const code = codeKey(owner,sku);
    if (!bySku.has(code)) bySku.set(code,key ?? null);
    else if (bySku.get(code) !== key) bySku.set(code,null);
    if (!key) continue;
    if (!byName.has(key)) byName.set(key,sku);
    else if (byName.get(key)?.toLowerCase() !== sku.toLowerCase()) byName.set(key,null);
  }
  function resolve(line:PricedItem, owner?:string|null) {
    const sku = supplierArticle(line);
    if (sku || !owner || !byName.size) return sku;
    const key = documentKey(line,owner);
    const article = key && byName.get(key);
    return article && bySku.get(codeKey(owner,article)) === key ? article : '';
  }
  function firstArticle(line:PricedItem,owner:string, prior:{rawName?:string;docUnit?:string}) {
    const sku = supplierArticle(line);
    if (!sku || !prior.rawName || !prior.docUnit || bySku.has(codeKey(owner,sku))) return false;
    const key = documentKey(line,owner);
    return !!key && !byName.has(key) && unitName(prior.docUnit) === unitName(line.docUnit) &&
      technicalName(prior.rawName) === technicalName(line.rawName);
  }
  return {resolve,firstArticle};
}

/** Стоимость упаковки сравнима только для той же фасовки и артикула поставщика. */
export function priceVariant(line: Pick<ExpenseLine, 'rawName' | 'meta'>, unit: string, supplier = '', article = line.meta?.sku) {
  const sku = article?.normalize('NFKC').trim().toLowerCase() || '';
  const size = electricalPart(line.rawName) || packageIdentity(line.rawName, unit);
  const usage = oilUsage(line.rawName);
  return size || sku || usage ? JSON.stringify([size, sku, sku && supplier, usage]) : '';
}

/** Связанная строка не имеет права подменять отсутствующее количество цифрой из другой колонки. */
export function linePriceIssue(line: ExpenseLine, product?: Product): string | null {
  if (line.meta?.reviewProduct || line.meta?.reviewPrice) return line.meta.reviewProduct || line.meta.reviewPrice || null;
  if (!line.productId) return null;
  if (!product) return 'Уточнить товар';
  return quantityIssue(line, product.unit);
}

/** Одна идентификация для графика, сравнения у поставщика и поиска выбросов.
 * Старые позиции без привязки соединяем только по точному однозначному имени в той же единице. */
export function priceIdentityResolver(lines: ExpenseLine[], products: Product[], expenses: Expense[]) {
  const catalog = new Map(products.map(p => [p.id, p]));
  const conflicts = conflictingProductIds(lines, products);
  const supplier = supplierKeyResolver(expenses);
  const articles = priceSkuResolver(lines,expenses);
  const owners = new Map<string, Product | null>();
  for (const product of products) {
    for (const name of [product.name, ...product.aliases]) {
      const key = technicalName(name);
      if (key) owners.set(key, owners.has(key) && owners.get(key)?.id !== product.id ? null : product);
    }
  }
  return (line: ExpenseLine, doc?: Expense, service = false) => {
    const raw = nameForPrice(line);
    const name = technicalName(raw);
    const rawUnit = unitName(line.docUnit);
    const docUnit = rawUnit === 'куб' ? 'м3' : rawUnit === 'тн' ? 'т' : rawUnit;
    const vendorId = doc ? supplier(doc) : null;
    const sku = articles.resolve(line,vendorId);
    const linked = line.productId ? catalog.get(line.productId) : undefined;
    const candidate = line.productId || sku ? linked : owners.get(name);
    const product = !service && !line.meta?.service && candidate && !conflicts.has(candidate.id)
      && (linked || docUnit === candidate.unit)
      && (linked || !conflictingModels([line.rawName, raw, candidate.name, ...candidate.aliases])) ? candidate : undefined;
    const unit = product?.unit ?? docUnit;
    const quantity = product && line.productId ? line.baseQuantity : line.docQuantity;
    const variant = priceVariant(line, unit, vendorId ?? doc?.id ?? '',sku);
    const poultry = !service && doc ? poultryPriceGroup(name, doc.vendor) : undefined;
    const identity = poultry
      ? ['poultry', poultry.name, poultry.condition, poultry.marking]
      : product ? ['product', product.id] : ['raw', name];
    const basis = priceBasis(line.meta);
    const key = JSON.stringify([identity, unit, basis, variant]);
    const timeline = JSON.stringify([identity, unit, variant]);
    return { key, timeline, product, linked, poultry, name, raw, unit, quantity, vendorId, sku, basis };
  };
}

/** Сравниваем только цены с одинаковой базой. Без большинства перепроверяем обе группы. */
export function outlierPriceLineIds(lines: ExpenseLine[], products: Product[], expenses: Expense[] = []): Set<string> {
  const documents = new Map(expenses.map(doc => [doc.id, doc]));
  const resolve = priceIdentityResolver(lines, products, expenses);
  const byProduct = new Map<string, Array<{ id: string; price: number }>>();
  for (const l of lines) {
    const doc = documents.get(l.expenseId);
    if (l.meta?.service || priceExclusion(l, doc) || (doc && doc.currency !== 'RUB')) continue;
    const { key, linked, unit, quantity: qty } = resolve(l, doc);
    if (linePriceIssue(l, linked)) continue;
    if (!qty || qty <= 0 || !Number.isFinite(qty) || !unit || !Number.isFinite(l.lineTotal) || l.lineTotal <= 0) continue;
    const list = byProduct.get(key) ?? [];
    list.push({ id: l.id, price: l.lineTotal / qty });
    byProduct.set(key, list);
  }
  const bad = new Set<string>();
  for (const list of byProduct.values()) {
    if (list.length < 2) continue;
    const sorted = list.sort((a, b) => a.price - b.price);
    const low = sorted[Math.floor((list.length - 1) / 2)].price;
    const high = sorted[Math.floor(list.length / 2)].price;
    for (const item of sorted) {
      if (item.price >= 10 * low || high >= 10 * item.price) bad.add(item.id);
    }
  }
  return bad;
}

export function comparisonIssue(line: ExpenseLine, product?: Product, conflicts?: Set<string>, document?: Pick<Expense, 'categoryId' | 'categoryName'>): string | null {
  const exclusion = priceExclusion(line, document);
  if (exclusion) return exclusion;
  if (line.meta?.service) return 'Услуга';
  if (!product) return 'Уточнить товар';
  if (conflicts?.has(product.id) || conflictingModels([line.rawName, nameForPrice(line), product.name, ...product.aliases]))
    return 'Конфликт характеристик — разделите товар';
  if (!Number.isSafeInteger(Math.round(line.lineTotal * 100)) || Math.round(line.lineTotal * 100) <= 0) return 'Нужна положительная сумма строки';
  return linePriceIssue(line, product);
}
