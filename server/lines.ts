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
    const priceTerms = readVat(o.vatMark, o.vatBasis);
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

const STANDARD_VAT_RATES = [5, 7, 10, 20, 22] as const;

/** Если итог документа отличается от суммы строк ровно на стандартную ставку НДС, распределяет НДС по строкам до копейки. */
export function reconcileVatLines(lines: SanitizedLine[], amount: number): SanitizedLine[] {
  if (!lines.length || !validAmount(amount, 1)) return lines;
  if (lines.some((l) => l.priceTerms?.vat === 'gross')) return lines;
  const amountCents = toCents(amount);
  const lineCents = lines.map((l) => toCents(l.lineTotal));
  const sumCents = lineCents.reduce((s, c) => s + c, 0);
  if (sumCents <= 0 || sumCents >= amountCents) return lines;

  const matchedRate = STANDARD_VAT_RATES.find((rate) => {
    const ratio = amountCents / sumCents;
    const expected = 1 + rate / 100;
    return (
      Math.abs(ratio - expected) <= 0.0025 &&
      Math.abs(Math.round(sumCents * expected) - amountCents) <= Math.max(200, lines.length * 2)
    );
  });
  if (matchedRate === undefined) return lines;

  const shares = lineCents.map((cents, index) => {
    const exact = (cents * amountCents) / sumCents;
    const floor = Math.floor(exact);
    return { index, floor, rem: exact - floor };
  });
  let leftover = amountCents - shares.reduce((s, x) => s + x.floor, 0);
  for (const share of [...shares].sort((a, b) => b.rem - a.rem || a.index - b.index)) {
    if (leftover <= 0) break;
    share.floor += 1;
    leftover -= 1;
  }

  return lines.map((l, i) => ({
    ...l,
    lineTotal: shares[i].floor / 100,
    priceTerms: { ...l.priceTerms, vat: 'gross', vatRate: matchedRate },
  }));
}
