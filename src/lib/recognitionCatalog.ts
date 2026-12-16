import { baseUnitForDocument, metricConversionQuantity, packingFactor } from './packaging';
import type { DraftLine, Expense, ExpenseLine, Product } from '../types';
import { parseQuantity, quantityToInput } from './draftLines';
import { catalogName, catalogMatcher, conflictingModels, matchQuantity, unitName } from './modelIdentity';
import { supplierName } from './suppliers';

type Supplier = Pick<Expense, 'vendor' | 'vendorInn'>;
const contextFor = (supplier: Supplier, line: DraftLine) => JSON.stringify([
  supplierName(supplier.vendor), supplier.vendorInn?.trim() || '', line.meta?.sku?.trim().toLowerCase() || '', line.rawName,
]);

/** Re-evaluate only automatic choices. Never carry a supplier's packing factor into another supplier's line. */
export function createLineRefresh(supplier: Supplier, products: Product[], history: ExpenseLine[], expenses: Expense[]) {
  let prefill: ReturnType<typeof createLinePrefill> | undefined;
  return (line: DraftLine) => {
    if (line.notGoods || !line.catalogContext || line.catalogContext === contextFor(supplier, line)) return line;
    prefill ??= createLinePrefill(supplier, products, history, expenses);
    const original = line.meta?.recognized;
    const match = prefill({
      ...line, baseQuantity: quantityToInput(original?.baseQuantity ?? null), factorInput: undefined,
    });
    if (line.productId && !match.productId && match.newProduct) {
      return { ...match, newProduct:undefined, baseQuantity:'', catalogIssue:'Поставщик или артикул изменился. Уточните товар' };
    }
    return match;
  };
}

const tokens = (name: string) => new Set(catalogName(name).match(/[\p{L}\d]+/gu) ?? []);

function relatedNames(first: Set<string>, second: Set<string>) {
  const shared = [...first].filter(word => word.length > 2 && second.has(word));
  return shared.length >= 2 || (shared.length === 1 && (first.size === 1 || second.size === 1));
}

export function createLinePrefill(
  supplier: Supplier,
  products: Product[], history: ExpenseLine[], expenses: Expense[],
) {
  const identify = catalogMatcher(supplier.vendor, supplier.vendorInn, products, history, expenses);
  const byId = new Map(products.map(p => [p.id, p]));
  const catalogTokens = new Map<string, Set<string>>();
  function getTokens(name: string) {
    const previous = catalogTokens.get(name);
    if (previous) return previous;
    const value = tokens(name);
    catalogTokens.set(name, value);
    return value;
  }
  let prior: Map<string, Set<string>> | undefined;
  const previousProducts = (name: string) => {
    if (!prior) {
      prior = new Map();
      for (const row of history) {
        if (!row.productId || row.meta?.service) continue;
        const key = catalogName(row.rawName);
        const ids = prior.get(key) ?? new Set<string>();
        ids.add(row.productId);
        prior.set(key, ids);
      }
    }
    return prior.get(name);
  };
  return (line: DraftLine): DraftLine => {
    if (line.notGoods) return line;
    const { product, exact, candidates, skuMismatch } = identify(line);
    const result: DraftLine = {
      ...line, productId: null, newProduct: undefined, candidate: undefined, catalogIssue: undefined,
      catalogContext: contextFor(supplier, line),
      meta: { ...line.meta, confirmed: false, factor: undefined, priceName: undefined },
    };
    if (skuMismatch) return { ...result, baseQuantity: '', catalogIssue: 'Артикул встречался с другим названием или фасовкой' };
    if (product) {
      const quantity = matchQuantity(line, product, exact);
      return {
        ...result, productId: product.id,
        baseQuantity: quantity ? quantityToInput(quantity.quantity) : '',
        meta: { ...result.meta, confirmed: true, factor: quantity?.factor, priceName: quantity?.priceName },
      };
    }

    const suggestion = byId.get(line.productId ?? '');
    const proposedName = line.newProduct?.name && catalogName(line.newProduct.name);
    const words = tokens(line.rawName);
    const nameFromDocument = catalogName(line.rawName);
    const previous = !candidates.length ? previousProducts(nameFromDocument) : undefined;
    const nearby = candidates.length ? candidates : products.filter(p =>
      previous?.has(p.id) || [p.name, ...p.aliases].some(name =>
        relatedNames(words, getTokens(name)) || (proposedName && proposedName === catalogName(name))),
    );
    // An OCR id alone is a suggestion, even if the spelling or quantities look plausible.
    if (nearby.length || suggestion) {
      const proposed = nearby.length === 1 ? nearby[0] : (nearby.length === 0 ? suggestion : undefined);
      const candidate = proposed && !conflictingModels([line.rawName, proposed.name, ...proposed.aliases]) ? proposed.name : undefined;
      return { ...result, baseQuantity: '', candidate, catalogIssue: nearby.length > 1 ? 'Есть несколько похожих товаров — выберите нужный' : 'Проверьте совпадение со справочником' };
    }

    const name = line.rawName.trim();
    if (name.length > 120 || !/\p{L}/u.test(name)) return { ...result, catalogIssue: 'Уточните краткое название товара для справочника' };
    if (!name || /^(?:товары?|покупка|позиция)$/iu.test(name)) {
      return { ...result, catalogIssue: 'Уточните название нового товара' };
    }
    const unit = unitName(line.docUnit);
    const doc = parseQuantity(line.docQuantity);
    const known = baseUnitForDocument(unit);
    const byWeight = packingFactor(name, line.docUnit, 'кг');
    const byVolume = packingFactor(name, line.docUnit, 'л');
    const byPiece = !known && !byWeight && !byVolume ? packingFactor(name, line.docUnit, 'шт') : undefined;
    const target = known || (byWeight ? 'кг' : byVolume ? 'л' : byPiece ? 'шт' : '');
    const metric = target && metricConversionQuantity(doc, unit, target);
    const factor = metric ? metric.factor : !known ? (byWeight ?? byVolume ?? byPiece) : undefined;
    const quantity = doc && target && (unit === target || factor) ? doc * (factor ?? 1) : null;
    const rounded = quantity ? Math.round(quantity * 1000) / 1000 : null;
    const agrees = rounded && quantity && Math.abs(rounded - quantity) < 1e-8 &&
      (!line.baseQuantity.trim() || rounded === parseQuantity(line.baseQuantity));
    return {
      ...result,
      newProduct: { name, unit: target },
      baseQuantity: agrees ? quantityToInput(rounded) : '',
      meta: { ...result.meta, factor: agrees ? factor : undefined },
    };
  };
}

export function prefillRecognizedLine(line: DraftLine, ...args: Parameters<typeof createLinePrefill>) {
  return createLinePrefill(...args)(line);
}
