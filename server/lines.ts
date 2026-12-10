import type { RecognizedPriceTerms } from '../src/types';
import { validVatRate } from '../src/lib/priceTerms';
import { toCents, validAmount } from '../src/lib/money';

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
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const positive = (v: unknown, digits: number) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  const k = 10 ** digits;
  return Math.round(n * k) / k;
};

/** Разбирает только отметку ставки, отдельно от суммы налога и базы строки. */
function readVat(mark: unknown, basis: unknown): RecognizedPriceTerms {
  const value = str(mark, 100).toLowerCase().replace(/\s+/g, ' ').trim();
  const exempt = /^(?:без ндс|без налога \(ндс\)|(?:ндс )?не облагается(?: ндс)?|не подлежит обложению ндс)[.]?$/.test(value);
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
export function sanitizeLines(raw: unknown, productIds: Set<string>): SanitizedLine[] {
  if (!Array.isArray(raw)) return [];
  const out: SanitizedLine[] = [];
  for (const item of raw.slice(0, 200)) {
    const o = (item ?? {}) as Record<string, unknown>;
    const rawName = str(o.rawName, 300);
    const lineTotal = Math.round(Number(o.lineTotal) * 100) / 100;
    if (!rawName || !validAmount(lineTotal)) continue;
    const notGoods = o.notGoods === true;
    const id = str(o.productId, 80);
    const unit = str(o.suggestedUnit, 5);
    const sku = notGoods ? '' : str(o.sku, 80);
    const priceTerms = readVat(o.vatMark, o.vatBasis);
    if (!notGoods) {
      if (o.freightBasis === 'included' || o.freightBasis === 'excluded' || o.freightBasis === 'none') priceTerms.freight = o.freightBasis;
      if (o.discountBasis === 'applied' || o.discountBasis === 'none') priceTerms.discount = o.discountBasis;
    }
    out.push({
      rawName,
      docQuantity: positive(o.docQuantity, 3),
      docUnit: str(o.docUnit, 20),
      baseQuantity: positive(o.baseQuantity, 3),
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

/** Сумма строк расходится с итогом документа больше чем на 1 ₽. */
export function linesMismatch(lines: SanitizedLine[], amount: number): boolean {
  if (!lines.length) return false;
  const sum = lines.reduce((cents, line) => cents + toCents(line.lineTotal), 0);
  return Math.abs(sum - toCents(amount)) > 100;
}
