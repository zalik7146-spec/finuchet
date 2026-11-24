import type { Expense } from '../types';

type Supplier = Pick<Expense, 'vendor' | 'vendorInn'>;
const LEGAL_FORM = [
  'общество с (?:ограниченной|дополнительной) ответственностью',
  '(?:(?:непубличное|публичное|открытое|закрытое) )?акционерное общество',
  'индивидуальный предприниматель',
  String.raw`крестьянское (?:\(фермерское\)|фермерское) хозяйство`,
  '(?:(?:федеральное )?государственное |муниципальное )унитарное предприятие',
  'производственный кооператив',
  'ооо|одо|ао|оао|зао|пао|нао|ип|кфх|фгуп|гуп|муп|спк',
].join('|');
const LEADING_FORM = new RegExp('^(?:' + LEGAL_FORM + ')(?:[\\s.,]+|$)');
const TRAILING_FORM = new RegExp('[\\s,]+(?:' + LEGAL_FORM + ')\\.?$');

export function supplierDisplayName(value: string) {
  return value.replace(/\\+(?=["'«»„“”‘’])/g, '');
}

export function supplierName(value: string) {
  const name = supplierDisplayName(value.normalize('NFC'))
    .toLowerCase().replace(/["'«»„“”‘’]/g, ' ').replace(/\s+/g, ' ').trim();
  return name.replace(LEADING_FORM, '').replace(TRAILING_FORM, '').trim();
}

/** Имя без ИНН связывается с единственным известным ИНН этого поставщика. */
export function supplierKeyResolver(documents: Supplier[]) {
  const inns = new Map<string, Set<string>>();
  for (const { vendor, vendorInn } of documents) {
    const name = supplierName(vendor);
    if (!vendorInn || !name) continue;
    const known = inns.get(name) ?? new Set<string>();
    known.add(vendorInn);
    inns.set(name, known);
  }
  return ({ vendor, vendorInn }: Supplier): string | null => {
    if (vendorInn) return 'inn:' + vendorInn;
    const name = supplierName(vendor);
    const known = inns.get(name);
    if (!name || (known && known.size > 1)) return null;
    return known ? 'inn:' + known.values().next().value : 'name:' + name;
  };
}
