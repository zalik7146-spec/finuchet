import type { RecognizedPriceTerms, UtilitySettlement } from '../src/types';
import { validVatRate, vatCents } from '../src/lib/priceTerms';
import { toCents, validAmount } from '../src/lib/money';
import { printedPriceCheck, unitCodeWarning } from '../src/lib/unitCodes';
import { addedFooterRate, commonVatRate, inclusiveLabel, verifiedLineVat } from './vatEvidence';

export type BaseUnit = 'кг' | 'л' | 'шт' | 'м' | 'уп';
const UNITS = new Set<string>(['кг', 'л', 'шт', 'м', 'уп']);

export interface SanitizedLine {
  rawName: string;
  docQuantity: number | null;
  docUnit: string;
  baseQuantity: number | null;
  /** Сумма строки, которая сверяется с итогом документа. */
  lineTotal: number;
  productId: string | null;
  notGoods: boolean;
  suggestedName: string;
  suggestedUnit: BaseUnit | '';
  sku?: string;
  priceTerms?: RecognizedPriceTerms;
  settlement?: UtilitySettlement;
  printedTotal?: number;
  printedTerms?: RecognizedPriceTerms;
  unitPrice?: number;
  unitPriceBasis?: 'net' | 'gross';
  reviewPrice?: string;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** Не допускаем преобразований true, null и пустых ячеек в суммы или количества. */
export const numericField = (v: unknown, digits: number, allowZero = false) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (!allowZero && !v)) return null;
  const k = 10 ** digits;
  const scaled = Math.round(v * k);
  return Number.isSafeInteger(scaled) && scaled / k === v ? v : null;
};

function checkUnitPrice(o: Record<string, unknown>, qty: number | null, unit: number | null, total: number, terms: RecognizedPriceTerms) {
  if (!qty || !total) return;
  const collision = unitCodeWarning(qty, str(o.docUnit, 20));
  if (unit === null) return collision;
  const netPrice = o.unitPriceBasis === 'net';
  const grossPrice = o.unitPriceBasis === 'gross';
  const {matches, ratio} = printedPriceCheck(qty,unit,total,terms,netPrice ? 'net' : grossPrice ? 'gross' : undefined);
  if (matches) return;
  if (collision) return collision;
  if (ratio >= 5 || ratio <= 0.2 || (o.hasDiscount !== true && (netPrice || grossPrice || terms.vat === 'none')))
    return 'Цена за единицу × количество расходятся с суммой строки';
}

/** Разбирает только отметку ставки, отдельно от суммы налога и базы строки. */
function readVat(mark: unknown, basis: unknown): RecognizedPriceTerms {
  const value = str(mark, 100).toLowerCase().replace(/\s+/g, ' ').trim();
  const exempt = /^(?:без ндс|без налога \(ндс\)|(?:ндс )?не облагается(?: ндс)?|не подлежит обложению ндс)[.]?$/.test(value);
  // Метка «без НДС» требует дословной отметки, как и любая числовая ставка.
  if (exempt) return basis === 'gross' || basis === 'net' ? {} : { vat: 'none' };
  const terms: RecognizedPriceTerms = {};
  if (basis === 'gross' || basis === 'net') terms.vat = basis;
  const match = /^(?:(?:налоговая ставка|ставка(?: ндс)?|ндс)\s*[:=]?\s*)?(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/.exec(value);
  if (match && basis !== 'none') {
    const rate = Number(match[1].replace(',', '.'));
    if (validVatRate(rate)) terms.vatRate = rate;
  }
  return terms;
}

/** Проверяет строки документа из ответа модели: выдуманные id товаров, нулевые количества и мусор отбрасываются. */
export function sanitizeLines(raw: unknown, productIds: Set<string>, document?: { fields:Record<string,unknown>; amount:number }): SanitizedLine[] {
  if (!Array.isArray(raw)) return [];
  const out: SanitizedLine[] = [];
  const rows = raw.map(item => (item ?? {}) as Record<string, unknown>);
  const taxes = rows.map(o => readVat(o.vatMark, o.vatBasis));
  const commonRate = document && commonVatRate(document.fields, document.amount, rows, taxes);
  const addedRate = document && addedFooterRate(document.fields,document.amount,rows,taxes);
  const inclusive = inclusiveLabel(document?.fields.vatSummaryLabel);
  for (const [i,row] of rows.entries()) {
    const o: Record<string,unknown> = addedRate===undefined ? {...row} : {...row,unitPriceBasis:'net'};
    const rawName = str(o.rawName, 300);
    const lineTotal = numericField(o.lineTotal, 2, true);
    if (!rawName || rawName !== String(o.rawName).trim() || lineTotal === null || !validAmount(lineTotal)) continue;
    const docQuantity = numericField(o.docQuantity, 3);
    const unitPrice = numericField(o.unitPrice, 8);
    const notGoods = o.notGoods === true;
    const id = str(o.productId, 80);
    const unit = str(o.suggestedUnit, 5);
    const sku = notGoods ? '' : str(o.sku, 80);
    const sourceTerms:RecognizedPriceTerms = addedRate===undefined ? taxes[i] : {vat:'net',vatRate:addedRate};
    const { terms:priceTerms, warning } = verifiedLineVat(o, lineTotal, sourceTerms, commonRate);
    if (inclusive && commonRate!==undefined && o.unitPriceBasis==='net' && o.vatBasis==='net' &&
        docQuantity && unitPrice && toCents(docQuantity*unitPrice)===toCents(lineTotal)) o.unitPriceBasis='gross';
    const unverifiedSubtotal = (document?.fields.vatSubtotal!=null || inclusive) && addedRate===undefined && priceTerms.vat==='net';
    const reviewPrice = warning || (unverifiedSubtotal ? 'Сверьте сумму до НДС, налог и итог к оплате' :
      checkUnitPrice(o, docQuantity, unitPrice, lineTotal, priceTerms));
    out.push({
      rawName,
      docQuantity,
      ...(unitPrice !== null && { unitPrice }),
      ...(unitPrice !== null && (o.unitPriceBasis === 'net' || o.unitPriceBasis === 'gross') && { unitPriceBasis: o.unitPriceBasis }),
      ...(reviewPrice && { reviewPrice }),
      docUnit: str(o.docUnit, 20),
      baseQuantity: numericField(o.baseQuantity, 3),
      lineTotal,
      productId: !notGoods && productIds.has(id) ? id : null,
      notGoods,
      suggestedName: notGoods ? '' : str(o.suggestedName, 120),
      suggestedUnit: !notGoods && UNITS.has(unit) ? (unit as BaseUnit) : '',
      ...(sku && { sku }),
      ...(Object.keys(priceTerms).length ? { priceTerms } : {}),
    });
  }
  return out;
}

/** Сумма строк расходится с итогом документа хотя бы на копейку. */
export function linesMismatch(lines: SanitizedLine[], amount: number): boolean {
  if (!lines.length) return false;
  const sum = lines.reduce((cents, line) => cents + toCents(line.lineTotal), 0);
  return sum !== toCents(amount);
}

/** Считаем только по явной ставке каждой строки. Никогда не закрываем расхождение распределением. */
export function reconcileVatLines(lines: SanitizedLine[], amount: number): SanitizedLine[] {
  if (!lines.length || !validAmount(amount, 1) || !linesMismatch(lines, amount)) return lines;
  if (lines.some(l => l.reviewPrice || !l.priceTerms?.vat || (l.priceTerms.vat === 'net' && !validVatRate(l.priceTerms.vatRate)))) return lines;
  const changed = lines.map(l => {
    if (l.priceTerms?.vat !== 'net') return l;
    const cents = toCents(l.lineTotal);
    const tax = vatCents(cents, l.priceTerms.vatRate!);
    return {
      ...l, printedTotal: l.lineTotal, printedTerms: l.priceTerms,
      lineTotal: (cents + tax) / 100,
      priceTerms: { ...l.priceTerms, vat: 'gross' as const },
    };
  });
  return linesMismatch(changed, amount) ? lines : changed;
}
