import type { Draft, DraftLine, Product } from '../types';
import { isValidIsoDate, parseAmount } from './format';
import { parseQuantity, quantityToInput } from './draftLines';
import { needsVat, sameQuantity } from './draftEditing';
import { supplierName } from './suppliers';
import { toCents } from './money';
import { unitName } from './packaging';
import { validVatRate, vatLabel } from './priceTerms';
import { printedPriceCheck, unitCodeWarning } from './unitCodes';

export type SourceEntry = {
  index: number;
  name: string;
  details: string[];
  proposed?: DraftLine;
};
export type SourceReview = { problem?: string; entries: SourceEntry[]; matched: number };

const normalize = (s: string) => s.normalize('NFC').toLowerCase().replace(/ё/g,'е').trim().replace(/\s+/gu,' ');
const number = (s: string) => normalize(s).replace(/^[№#]\s*/,'');
const lineKey = (line: DraftLine) => JSON.stringify([normalize(line.rawName), unitName(line.docUnit), toCents(parseAmount(line.lineTotal))]);
const balanced = (d: Draft) => d.lines.length > 0 && parseAmount(d.amount) > 0 &&
  d.lines.reduce((n,l) => n + toCents(parseAmount(l.lineTotal)), 0) === toCents(parseAmount(d.amount));

function sameSeller(a: Draft, b: Draft) {
  if (a.vendorInn && b.vendorInn) return a.vendorInn === b.vendorInn;
  const name = supplierName(a.vendor);
  return name && name === supplierName(b.vendor);
}

function reviewEntry(before: DraftLine, found: DraftLine, index: number, product?: Product): SourceEntry {
  const details: string[] = [];
  const entry = {index, name:before.rawName, details};
  const stop = (reason: string) => ({...entry, details:[reason]});
  if (before.meta?.sku && found.meta?.sku && normalize(before.meta.sku) !== normalize(found.meta.sku)) return stop('Разные артикулы');
  if (found.meta?.reviewPrice) return stop(found.meta.reviewPrice);
  const a = before.meta, b = found.meta;
  if (a?.vat && b?.vat && a.vat !== b.vat ||
      a?.vatRate !== undefined && (b?.vat === 'none' || b?.vatRate !== undefined && a.vatRate !== b.vatRate) ||
      a?.vat === 'none' && b?.vatRate !== undefined) {
    return stop('Разные условия НДС. В файле · ' + vatLabel(b));
  }
  const quantity = parseQuantity(found.docQuantity);
  const saved = parseQuantity(before.docQuantity);
  let next = before;
  if (saved !== quantity) {
    const print = b?.recognized;
    // Пересчёт упаковок и цены со скидками требуют отдельной сверки человеком.
    if (!quantity || !product || before.notGoods || !sameQuantity(before, product.unit) ||
        saved !== parseQuantity(before.baseQuantity) || a?.quantityCheck || a?.factor || before.catalogIssue ||
        unitCodeWarning(quantity, found.docUnit) || !print?.unitPrice || print.docQuantity !== quantity ||
        !printedPriceCheck(quantity, print.unitPrice, print.lineTotal, print.priceTerms, print.unitPriceBasis).matches) {
      return stop('Количество отличается. В файле · ' + (found.docQuantity || '—') + ' ' + found.docUnit);
    }
    const value = quantityToInput(quantity);
    details.push('Количество · ' + (before.docQuantity || '—') + ' → ' + value + ' ' + before.docUnit);
    next = {...before, docQuantity:value, baseQuantity:value, meta:{...a,reviewPrice:undefined}};
  }
  if (needsVat(before)) {
    if (!b?.vat || (b.vat !== 'none' && !validVatRate(b.vatRate))) return stop('В файле не удалось однозначно определить НДС');
    if (before.vatRateInput !== undefined) return stop('Ставка НДС изменена вручную');
    details.push(vatLabel(b));
    next = {...next, meta:{...next.meta, vat:b.vat, vatRate:b.vat === 'none' ? undefined : b.vatRate}};
  } else if (needsVat(found)) return stop('В файле не удалось подтвердить НДС');
  if (!quantity && !before.notGoods) return stop('Нет количества для сверки');
  if (before.meta?.reviewPrice && saved === quantity) return stop('Сверьте исходную цену и количество вручную');
  return {...entry, proposed:before === next ? undefined : next};
}

/** Оригинал уже проверен по SHA-256. Результаты нового распознавания — только предложения к черновику. */
export function compareSource(draft: Draft, recognized: Draft[], products: Product[]): SourceReview {
  const reject = (problem: string) => ({problem, entries:[], matched:0});
  if (recognized.length !== 1) return reject('В файле несколько документов или не найден документ. Проверьте вручную.');
  const doc = recognized[0];
  if (!isValidIsoDate(doc.date) || doc.date !== draft.date || !sameSeller(draft,doc)) {
    return reject('Не совпали поставщик или дата. Сверьте реквизиты вручную.');
  }
  if (!number(doc.documentNumber) || number(draft.documentNumber) !== number(doc.documentNumber)) {
    return reject('Не совпал номер документа. В файле · ' + (doc.documentNumber || 'номер не прочитан'));
  }
  if (parseAmount(doc.amount) !== parseAmount(draft.amount) || !balanced(draft) || !balanced(doc) ||
      doc.lines.length !== draft.lines.length) {
    return reject('Различаются суммы или состав строк. Проверьте все страницы документа.');
  }
  if (doc.aiConfidence === 'low' && !doc.fromCells) return reject('Низкая уверенность распознавания. Сверьте оригинал вручную.');
  const orders = new Map<string, DraftLine[]>();
  const counts = new Map<string, number>();
  const catalog = new Map(products.map(p => [p.id, p]));
  for (const line of doc.lines) {
    const key = lineKey(line);
    orders.set(key,[...(orders.get(key) ?? []),line]);
  }
  const entries: SourceEntry[] = [];
  let matched = 0;
  for (const line of draft.lines) counts.set(lineKey(line),(counts.get(lineKey(line)) ?? 0) + 1);
  for (const [key, count] of counts) {
    if (orders.get(key)?.length !== count) return reject('Не совпали названия, единицы или суммы строк. Сверьте оригинал вручную.');
  }
  draft.lines.forEach((line,index) => {
    const list = orders.get(lineKey(line))!;
    if (list.length > 1 || !line.rawName.trim()) {
      entries.push({index, name:line.rawName, details:['Нельзя однозначно сопоставить строку']});
      return;
    }
    const entry = reviewEntry(line,list[0],index,catalog.get(line.productId ?? ''));
    if (entry.details.length) entries.push(entry);
    else matched++;
  });
  return {entries, matched};
}
