import type { RecognizedPriceTerms } from '../src/types';
import { toCents, validAmount } from '../src/lib/money';
import { validVatRate, vatCents as roundedTax } from '../src/lib/priceTerms';

type Field = Record<string, unknown>;

/** В подвале должна быть буквально указана ставка в процентах. Сумма налога сама по себе ставку не задаёт. */
export function printedFooterRate(label: unknown): number | undefined {
  if (typeof label !== 'string' || label.length > 100) return;
  const text = label.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim().replace(/[:.]$/u,'').trim();
  const match = /^(?:(?:в том числе|в т\.? ?ч\.?|включая|сумма|итого|всего)\s+)?ндс\s*(?:по ставке\s*)?(?:(\d{1,3}(?:[.,]\d{1,2})?)\s*%|\(\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%\s*\))$/u.exec(text);
  if (!match) return;
  const value = Number((match[1] ?? match[2]).replace(',','.'));
  if (validVatRate(value)) return value;
}

function money(value: unknown) {
  if (typeof value !== 'number' || !validAmount(value) || toCents(value)/100 !== value) return;
  return toCents(value);
}

/** НДС начислен после таблицы. Требуются напечатанные подытог, ставка,
 * сумма налога и итог к оплате. Расхождения даже на копейку не распределяем. */
export function addedFooterRate(doc:Field, amount:number, lines:Field[], terms:RecognizedPriceTerms[]) {
  const subtotal=money(doc.vatSubtotal);
  const tax=money(doc.vatSummaryAmount);
  const rate=printedFooterRate(doc.vatSummaryLabel);
  if (!subtotal || !tax || !rate || doc.vatSummarySingle!==true ||
      !/^(?:(?:сумма|итого|всего)\s+)?ндс/iu.test(String(doc.vatSummaryLabel).normalize('NFKC').trim()) ||
      subtotal+tax!==money(amount) || (doc.vatTotal!=null && money(doc.vatTotal)!==tax)) return;
  let sum=0, sumTax=0;
  for (const [i,row] of lines.entries()) {
    const base=money(row.lineTotal);
    const t=terms[i];
    if (!base || !t || row.vatBasis==='none' || t.vat==='none' || row.hasDiscount===true ||
        (String(row.vatMark??'').trim() && t.vatRate!==rate) ||
        (row.netAmount!=null && money(row.netAmount)!==base)) return;
    const lineTax=roundedTax(base,rate,false);
    if (row.vatAmount!=null && money(row.vatAmount)!==lineTax) return;
    sum+=base;
    sumTax+=lineTax;
  }
  if (sum===subtotal && sumTax===tax) return rate;
}

/** Проверяем две формы округления — налог от всего счёта либо сумма налогов по строкам. */
export function footerMatches(lines: Field[], amount: number, rate: number, vat: unknown) {
  const total = money(amount);
  const tax = money(vat);
  if (total === undefined || !total || tax === undefined || !validVatRate(rate) || !lines.length) return false;
  let sum = 0, lineTax = 0;
  for (const row of lines) {
    const cents = money(row?.lineTotal);
    if (cents === undefined) return false;
    sum += cents;
    lineTax += roundedTax(cents,rate,true);
  }
  return sum === total && (roundedTax(total,rate,true) === tax || lineTax === tax);
}

export function inclusiveLabel(label: unknown) {
  return typeof label==='string' && /^(?:в том числе|в т\.? ?ч\.?|включая)\s+ндс(?:\s|\(|\d|$)/iu
    .test(label.normalize('NFKC').trim().replace(/\s+/gu,' '));
}

export function commonVatRate(doc: Field, amount: number, lines: Field[], terms: RecognizedPriceTerms[]) {
  const rate = printedFooterRate(doc.vatSummaryLabel);
  if (rate === undefined || doc.vatSummarySingle !== true ||
      !footerMatches(lines,amount,rate,doc.vatSummaryAmount)) return;
  if (doc.vatTotal != null && money(doc.vatTotal) !== money(doc.vatSummaryAmount)) return;
  // Если строка распознана «до НДС», поменять базу можно только по
  // прямой подписи «В том числе», сверенной с общей суммой и налогом.
  const included = inclusiveLabel(doc.vatSummaryLabel) && doc.vatSubtotal==null;
  for (const [i,row] of lines.entries()) {
    const t = terms[i];
    if (t.vat === 'none' || (t.vat === 'net' && !included) || row.vatBasis === 'none' ||
        (t.vatRate !== undefined && t.vatRate !== rate) ||
        (String(row.vatMark ?? '').trim() && t.vatRate === undefined)) return;
    const tax = money(row.vatAmount);
    if (included && row.netAmount!=null) {
      const net = money(row.netAmount), gross=money(row.lineTotal)!;
      if (net===undefined || Math.abs(net+(tax ?? roundedTax(gross,rate,true))-gross)>1) return;
    }
    if (tax !== undefined && Math.abs(roundedTax(money(row.lineTotal)!,rate,true)-tax)>1) return;
  }
  return rate;
}

/** Колонки 5 и 8 подтверждают базу суммы в колонке 9. Сами цены и итоги здесь не пересчитываем. */
export function verifiedLineVat(
  row: Field, total: number, original: RecognizedPriceTerms, commonRate?: number,
): { terms: RecognizedPriceTerms; warning?: string } {
  const terms: RecognizedPriceTerms = commonRate === undefined ? {...original} : {vat:'gross',vatRate:commonRate};
  const net = money(row.netAmount);
  const tax = money(row.vatAmount);
  const amount = toCents(total);
  const invalid = {terms:{},warning:'Суммы с НДС и без НДС расходятся. Сверьте строку с оригиналом'};
  if (tax === undefined) return {terms};
  if (tax > 0 && (terms.vat === 'none' || row.vatBasis === 'none')) return invalid;
  if (net === undefined) {
    if (terms.vat === 'gross' && tax > amount) return invalid;
    if (terms.vat && validVatRate(terms.vatRate) &&
        Math.abs(roundedTax(amount,terms.vatRate,terms.vat === 'gross')-tax)>1) delete terms.vatRate;
    return {terms};
  }
  if (!net && !tax) return {terms};
  const gross = net + tax;
  if (amount !== gross && amount !== net) return invalid;
  if (tax > 0) {
    const basis = amount === gross ? 'gross' : 'net';
    if (terms.vat && terms.vat !== basis) return invalid;
    terms.vat = basis;
  }
  if (validVatRate(terms.vatRate) && Math.abs(roundedTax(net,terms.vatRate,false)-tax)>1) {
    // При расхождении оставляем подтверждённую базу, процент запрашиваем у человека.
    delete terms.vatRate;
  }
  return {terms};
}
