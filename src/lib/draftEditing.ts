import type { BaseUnit, DraftLine, PriceTerms, Product } from '../types';
import { lineWarning, packingWarning, parseQuantity, parseVatRate, quantityToInput, validateLine } from './draftLines';
import { baseUnitForDocument, metricConversionQuantity, packingFactor, quantityIssue, unitName, variableWeight } from './packaging';
import { validVatRate, vatCents } from './priceTerms';
import { amountToInput, parseAmount } from './format';
import { toCents, validAmount } from './money';
import { conflictingModels } from './modelIdentity';

export const needsRate = (line: DraftLine) => line.meta?.vat !== 'none' && !validVatRate(line.meta?.vatRate);
export const needsVat = (line: DraftLine) => needsRate(line) || !line.meta?.vat;

/** Только подсказка. Арифметическое совпадение само по себе не доказывает
 * базу НДС. Решение о переносе в черновик принимает человек по оригиналу. */
export function vatAdjustment(lines:DraftLine[],amount:number) {
  const rate=lines[0]?.meta?.vatRate;
  if (!validAmount(amount,1) || !validVatRate(rate) || !rate) return;
  const updated:DraftLine[]=[];
  let subtotal=0, tax=0;
  for (const line of lines) {
    const meta=line.meta;
    const value=parseAmount(line.lineTotal);
    if (!validAmount(value,1) || !meta || meta.vat==='none' || meta.vatRate!==rate ||
        meta.reviewPrice || (line.vatRateInput!==undefined && parseVatRate(line.vatRateInput)!==rate) ||
        (meta.recognized?.priceTerms?.vatRate!==undefined && meta.recognized.priceTerms.vatRate!==rate)) return;
    const net=toCents(value);
    const extra=vatCents(net,rate);
    subtotal+=net;
    tax+=extra;
    updated.push({...line,lineTotal:amountToInput((net+extra)/100),meta:{...meta,vat:'gross'}});
  }
  if (tax && subtotal+tax===toCents(amount)) return {rate,tax:tax/100,updated};
}

/** Обратный случай. Сами суммы уже сходятся. Меняется только указание,
 * включён ли налог. Подходит для одинаково отмеченных строк одного счёта. */
export function inclusiveVatDraft(lines:DraftLine[]) {
  const rate=lines[0]?.meta?.vatRate;
  if (!validVatRate(rate) || !rate || !lines.every(l=>l.meta?.vat==='net' && l.meta.vatRate===rate &&
      !l.meta.reviewPrice && validAmount(parseAmount(l.lineTotal),1) &&
      (l.vatRateInput===undefined || parseVatRate(l.vatRateInput)===rate))) return;
  return {rate,updated:lines.map(l=>({...l,meta:{...l.meta,vat:'gross' as const}}))};
}

export function includedAfterReading(lines:DraftLine[]) {
  let tax=0;
  for (const l of lines) {
    const source=l.meta?.recognized;
    const rate=l.meta?.vatRate;
    if (source?.priceTerms?.vat!=='net' || l.meta?.vat!=='gross' || !validVatRate(rate) ||
        rate!==source.priceTerms.vatRate || !validAmount(source.lineTotal,1)) continue;
    const base=toCents(source.lineTotal);
    const extra=vatCents(base,rate);
    if (base+extra===toCents(parseAmount(l.lineTotal))) tax+=extra;
  }
  return tax/100;
}

export function fillMissingVat(line: DraftLine, vat: PriceTerms['vat'] | '', rate: string): DraftLine {
  const prior = line.meta?.vat;
  if (!needsVat(line) || (vat && prior && prior !== vat)) return line;
  if (vat === 'none' && (validVatRate(line.meta?.vatRate) || line.vatRateInput?.trim())) return line;
  if (line.vatRateInput?.trim() && !validVatRate(line.meta?.vatRate)) return line;
  const parsed = rate.trim() ? parseVatRate(rate) : null;
  if (rate.trim() && (parsed === null || (validVatRate(line.meta?.vatRate) && line.meta?.vatRate !== parsed))) return line;
  const next = prior || vat || undefined;
  const vatRate = next === 'none' ? undefined : line.meta?.vatRate ?? parsed ?? undefined;
  return { ...line, vatRateInput: quantityToInput(vatRate ?? null), meta:{ ...line.meta, vat: next, vatRate } };
}

/** Правка исходных единиц всегда сбрасывает старый коэффициент пересчёта. */
export function quantityPatch(l: DraftLine, unit: BaseUnit | '', docUnit: string, docQuantity: string, reset = false) {
  const count = parseQuantity(docQuantity);
  const same = !!unit && unitName(docUnit) === unit;
  const metric = unit && metricConversionQuantity(count, docUnit, unit);
  const prior = reset || variableWeight(l.rawName, docUnit, unit) || unitName(docUnit) !== unitName(l.docUnit) ? undefined : l.meta?.factor;
  const factor = !unit || same ? undefined : metric ? metric.factor : prior ?? packingFactor(l.rawName, docUnit, unit);
  const computed = count && factor ? count * factor : 0;
  const converted = computed > 0 && Math.abs(Math.round(computed * 1000) / 1000 - computed) < 1e-8
    ? quantityToInput(Math.round(computed * 1000) / 1000) : '';
  return { docUnit, docQuantity, baseQuantity: same ? docQuantity : converted, factorInput: undefined, meta: { ...l.meta, factor } };
}

/** Количество на основной строке совпадает с накладной только при прямой единице без пересчёта. */
export function sameQuantity(line: DraftLine, unit?: BaseUnit | '') {
  return !!unit && !line.meta?.factor && !line.factorInput?.trim() &&
    (unitName(line.docUnit) === unit || (!line.docUnit && !line.meta?.recognized && !line.savedId));
}

export function editMainQuantity(line: DraftLine, unit: BaseUnit | '' | undefined, value: string): Partial<DraftLine> {
  if (variableWeight(line.rawName,line.docUnit,unit)) return {
    baseQuantity:value, factorInput:undefined, meta:{...line.meta, factor:undefined, weightCheck:undefined},
  };
  if (!unit || !sameQuantity(line,unit)) return { baseQuantity:value };
  return { baseQuantity:value, docQuantity:value, docUnit:line.docUnit || unit };
}

export function assignDraftProduct(line: DraftLine, text: string, found?: Product): Partial<DraftLine> {
  if (!found && line.newProduct && !line.productId) {
    return { newProduct: { ...line.newProduct, name: text }, catalogIssue: undefined, candidate: undefined, catalogContext: undefined };
  }
  const unit = found?.unit ?? line.newProduct?.unit ?? baseUnitForDocument(line.docUnit);
  const conversion = quantityPatch(line, unit, line.docUnit, line.docQuantity, found?.id !== line.productId);
  return {
    ...conversion, notGoods: false, productId: found?.id ?? null,
    newProduct: found ? undefined : { name: text, unit },
    candidate: undefined, catalogIssue: undefined, catalogContext: undefined,
    meta: { ...conversion.meta, priceName: undefined, reviewProduct: undefined, confirmed: !!found },
  };
}

export function draftIssue(line: DraftLine, product?: Product) {
  const invalid = validateLine(line);
  if (invalid) {
    const field = invalid.includes('НДС') ? 'vatRate' : invalid.includes('коэффициент') ? 'factor' :
      invalid.includes('в документе') ? 'docQuantity' : invalid.includes('Количество') ? 'baseQuantity' :
        invalid.includes('товара') ? 'product' : invalid.includes('Единица') ? 'docUnit' : line.rawName.trim() ? 'lineTotal' : 'rawName';
    return {field, text:invalid, invalid:true};
  }
  if (line.notGoods) return;
  if (line.meta?.reviewPrice) return {field:'docQuantity', text:line.meta.reviewPrice};
  if (line.catalogIssue) return {field:'product', text:line.catalogIssue};
  if (product && conflictingModels([line.rawName, product.name, ...product.aliases])) {
    return {field:'product', text:'Различаются характеристики товара'};
  }
  const unit = product?.unit || line.newProduct?.unit;
  if (!unit) return {field:line.newProduct?.name.trim() ? 'newUnit' : 'product', text:lineWarning(line) ?? 'Выберите товар'};
  if (!line.docUnit.trim()) return {field:'docUnit', text:'Укажите единицу из документа'};
  if (!line.docQuantity.trim()) return {field:'docQuantity', text:'Укажите количество из документа'};
  const issue = packingWarning(line, unit) ?? quantityIssue({
    ...line, docQuantity:parseQuantity(line.docQuantity), baseQuantity:parseQuantity(line.baseQuantity),
  },unit);
  if (issue) return {field:unitName(line.docUnit) === unit || variableWeight(line.rawName,line.docUnit,unit) ? 'baseQuantity' : 'factor', text:issue};
}
