import { BASE_UNITS, type DraftLine, type Expense, type ExpenseLine, type Product } from '../types';
import { parseQuantity, quantityToInput } from './draftLines';
import { catalogName, conflictingModels, identifyCatalogModel, matchQuantity, unitName } from './modelIdentity';

const tokens = (name: string) => new Set(catalogName(name).match(/[\p{L}\d]+/gu) ?? []);

function relatedNames(a: string, b: string) {
  const first = tokens(a);
  const second = tokens(b);
  const shared = [...first].filter(word => word.length > 2 && second.has(word));
  return shared.length >= 2 || (shared.length === 1 && (first.size === 1 || second.size === 1));
}

export function prefillRecognizedLine(
  line: DraftLine, supplier: Pick<Expense, 'vendor' | 'vendorInn'>,
  products: Product[], history: ExpenseLine[], expenses: Expense[],
): DraftLine {
  if (line.notGoods) return line;
  const { product, exact, candidates } = identifyCatalogModel(line, supplier.vendor, supplier.vendorInn, products, history, expenses);
  const result: DraftLine = {
    ...line, productId: null, newProduct: undefined, candidate: undefined, catalogIssue: undefined,
    meta: { ...line.meta, confirmed: false, factor: undefined, priceName: undefined },
  };
  if (product) {
    const quantity = matchQuantity(line, product, exact);
    return {
      ...result, productId: product.id,
      baseQuantity: quantity ? quantityToInput(quantity.quantity) : '',
      meta: { ...result.meta, confirmed: true, factor: quantity?.factor, priceName: quantity?.priceName },
    };
  }

  const suggestion = products.find(p => p.id === line.productId);
  const proposedName = line.newProduct?.name;
  const nameFromDocument = catalogName(line.rawName);
  const previous = new Set(history.filter(row => catalogName(row.rawName) === nameFromDocument).map(row => row.productId));
  const nearby = candidates.length ? candidates : products.filter(p =>
    previous.has(p.id) || [p.name, ...p.aliases].some(name =>
      relatedNames(line.rawName, name) || (proposedName && catalogName(proposedName) === catalogName(name))),
  );
  // An OCR id alone is a suggestion, even if the spelling or quantities look plausible.
  if (nearby.length || suggestion) {
    const proposed = nearby.length === 1 ? nearby[0] : (nearby.length === 0 ? suggestion : undefined);
    const candidate = proposed && !conflictingModels([line.rawName, proposed.name, ...proposed.aliases]) ? proposed.name : undefined;
    return { ...result, candidate, catalogIssue: nearby.length > 1 ? 'Есть несколько похожих товаров — выберите нужный' : 'Проверьте совпадение со справочником' };
  }

  const name = line.rawName.trim();
  if (!name || /^(?:товары?|покупка|позиция)$/iu.test(name)) {
    return { ...result, catalogIssue: 'Уточните название нового товара' };
  }
  const unit = unitName(line.docUnit);
  const direct = BASE_UNITS.find(candidate => candidate === unit);
  const quantity = parseQuantity(line.docQuantity);
  const quantityAgrees = !line.baseQuantity.trim() || quantity === parseQuantity(line.baseQuantity);
  return {
    ...result,
    newProduct: { name, unit: direct ?? '' },
    baseQuantity: direct && quantityAgrees ? quantityToInput(quantity) : '',
  };
}
