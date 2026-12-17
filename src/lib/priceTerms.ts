import type { ExpenseLine, PriceTerms } from '../types';

export const VAT_LABEL = {
  gross: 'Сумма включает НДС',
  net: 'Сумма до начисления НДС',
  none: 'Указано «без НДС»',
} as const;

export const validVatRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

export function vatGaps(lines: ExpenseLine[]) {
  const byDocument = new Map<string,{count:number;first:string;position:number}>();
  for (const line of lines) {
    const terms = line.meta;
    if (terms?.vat === 'none' || terms?.vat && validVatRate(terms.vatRate)) continue;
    const doc = byDocument.get(line.expenseId);
    if (!doc || line.position < doc.position) {
      byDocument.set(line.expenseId,{count:(doc?.count ?? 0)+1,first:line.id,position:line.position});
    } else doc.count++;
  }
  return byDocument;
}

export function priceTermsIssues(_terms?: PriceTerms): string[] {
  return [];
}

/** Разделяем только суммы до начисления НДС и итоговые суммы к оплате. */
export function priceBasis(terms?: PriceTerms): string {
  return terms?.vat === 'net' ? 'net' : 'payable';
}

export function vatLabel(terms?: PriceTerms): string {
  const rate = terms?.vat !== 'none' && validVatRate(terms?.vatRate) ? `${terms.vatRate.toLocaleString('ru-RU')}%` : '';
  if (!terms?.vat) return rate ? `НДС ${rate} · уточните, включён ли в сумму` : 'НДС требует уточнения';
  return VAT_LABEL[terms.vat] + (rate ? ' · ' + rate : '');
}

export function priceBasisLabel(basis = ''): string {
  return basis === 'net' ? 'До начисления НДС' : 'Цена по счёту';
}
