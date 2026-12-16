import type { RecognizedPriceTerms } from '../src/types';
import { validVatRate } from '../src/lib/priceTerms';
import { toCents, validAmount } from '../src/lib/money';
import { unitCodeWarning } from '../src/lib/unitCodes';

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
  printedTotal?: number;
  printedTerms?: RecognizedPriceTerms;
  unitPrice?: number;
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
  const rate = terms.vatRate;
  let amount = qty * unit;
  // Если цена указана до налога, сравниваем с суммой на той же основе.
  if (netPrice && terms.vat === 'gross' && rate !== undefined) amount *= 1 + rate / 100;
  if (grossPrice && terms.vat === 'net' && rate !== undefined) amount /= 1 + rate / 100;
  const gap = Math.abs(toCents(amount) - toCents(total));
  // Цена за единицу может быть округлена до копеек. Это не оправдывает ошибку в разряде.
  const rounding = Math.max(1, Math.ceil(qty * 0.5 * (netPrice ? 1 + (rate ?? 0) / 100 : 1)));
  if (gap <= rounding && (gap <= 1 || gap <= toCents(total) * 0.01)) return;
  if (collision) return collision;
  const ratio = amount / total;
  if (ratio >= 5 || ratio <= 0.2 || (o.hasDiscount !== true && (netPrice || grossPrice || terms.vat === 'none')))
    return 'Цена за единицу × количество расходятся с суммой строки';
}

/** Разбирает только отметку ставки, отдельно от суммы налога и базы строки. */
function readVat(mark: unknown, basis: unknown): RecognizedPriceTerms {
  const value = str(mark, 100).toLowerCase().replace(/\s+/g, ' ').trim();
  const exempt = /^(?:без ндс|без налога \(ндс\)|(?:ндс )?не облагается(?: ндс)?|не подлежит обложению ндс)[.]?$/.test(value);
  if (exempt || (basis === 'none' && !value)) return basis === 'gross' || basis === 'net' ? {} : { vat: 'none' };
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
export function sanitizeLines(raw: unknown, productIds: Set<string>): SanitizedLine[] {
  if (!Array.isArray(raw)) return [];
  const out: SanitizedLine[] = [];
  for (const item of raw) {
    const o = (item ?? {}) as Record<string, unknown>;
    const rawName = str(o.rawName, 300);
    const lineTotal = numericField(o.lineTotal, 2, true);
    if (!rawName || rawName !== String(o.rawName).trim() || lineTotal === null || !validAmount(lineTotal)) continue;
    const docQuantity = numericField(o.docQuantity, 3);
    const unitPrice = numericField(o.unitPrice, 8);
    const notGoods = o.notGoods === true;
    const id = str(o.productId, 80);
    const unit = str(o.suggestedUnit, 5);
    const sku = notGoods ? '' : str(o.sku, 80);
    const priceTerms = readVat(o.vatMark, o.vatBasis);
    const reviewPrice = checkUnitPrice(o, docQuantity, unitPrice, lineTotal, priceTerms);
    out.push({
      rawName,
      docQuantity,
      ...(unitPrice !== null && { unitPrice }),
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
  if (lines.some(l => !l.priceTerms?.vat || (l.priceTerms.vat === 'net' && !validVatRate(l.priceTerms.vatRate)))) return lines;
  const changed = lines.map(l => {
    if (l.priceTerms?.vat !== 'net') return l;
    const cents = BigInt(toCents(l.lineTotal));
    const rate = BigInt(Math.round(l.priceTerms.vatRate! * 100));
    const tax = (cents * rate + 5000n) / 10000n;
    return {
      ...l, printedTotal: l.lineTotal, printedTerms: l.priceTerms,
      lineTotal: Number(cents + tax) / 100,
      priceTerms: { ...l.priceTerms, vat: 'gross' as const },
    };
  });
  return linesMismatch(changed, amount) ? lines : changed;
}
