import type { PriceTerms } from '../types';

export const VAT_LABEL = {
  gross: 'Сумма включает НДС',
  net: 'Сумма до начисления НДС',
  none: 'Указано «без НДС»',
} as const;

export const FREIGHT_LABEL = {
  included: 'Доставка входит в сумму строки',
  excluded: 'Доставка оплачивается отдельно',
  none: 'Расходов на доставку нет',
} as const;

export const validVatRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

export function priceTermsIssues(terms?: PriceTerms): string[] {
  const issues: string[] = [];
  if (!terms?.vat || !Object.hasOwn(VAT_LABEL, terms.vat)) issues.push('базу НДС');
  if (terms?.vat !== 'none' && !validVatRate(terms?.vatRate)) issues.push('ставку НДС');
  if (!terms?.freight || !Object.hasOwn(FREIGHT_LABEL, terms.freight)) issues.push('условия доставки');
  if (!terms?.finalTotal) issues.push('итог после скидок');
  return issues;
}

/** Известные разные условия нельзя смешивать в одном ряду цен. */
export function priceBasis(terms?: PriceTerms): string {
  const vat = terms?.vat ?? '';
  const rate = vat !== 'none' && validVatRate(terms?.vatRate) ? `@${terms.vatRate}` : '';
  return `${vat}${rate}/${terms?.freight ?? ''}`;
}

export function vatLabel(terms?: PriceTerms): string {
  const rate = terms?.vat !== 'none' && validVatRate(terms?.vatRate) ? `${terms.vatRate.toLocaleString('ru-RU')}%` : '';
  if (!terms?.vat) return rate ? `НДС ${rate} · уточните, включён ли в сумму` : 'НДС требует уточнения';
  return VAT_LABEL[terms.vat] + (rate ? ' · ' + rate : '');
}

export function freightLabel(terms?: PriceTerms): string {
  return (terms?.freight && FREIGHT_LABEL[terms.freight]) || 'Доставка требует уточнения';
}

export function priceBasisLabel(basis = ''): string {
  const [tax, freight] = basis.split('/');
  const [vat, rate] = tax.split('@');
  const terms: PriceTerms = {
    vat: vat as PriceTerms['vat'],
    vatRate: rate === undefined ? undefined : Number(rate),
    freight: freight as PriceTerms['freight'],
  };
  return `${vatLabel(terms)} · ${freightLabel(terms)}`;
}
