import type { ExpenseLine, PriceTerms } from '../types';

export const VAT_LABEL = {
  gross: 'Сумма включает НДС',
  net: 'Сумма до начисления НДС',
  none: 'Указано «без НДС»',
} as const;

export const validVatRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

/** Только для уже установленной ставки и неотрицательной суммы в копейках. */
export function vatCents(cents:number, rate:number, included=false) {
  const scale = BigInt(Math.round(rate*100));
  const divisor = included ? 10000n+scale : 10000n;
  return Number((BigInt(cents)*scale + divisor/2n)/divisor);
}

export function vatGaps(lines: ExpenseLine[], reconciliations?: ReadonlyMap<string, {status: string}>) {
  const byDocument = new Map<string,{count:number;first:string;position:number}>();
  for (const line of lines) {
    if (reconciliations?.get(line.expenseId)?.status === 'settlement') continue;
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

/** Последний день покупки того же исполнения, включая строки с другой базой
 * НДС. Сначала определяем дату, потом проверяем сопоставимость цены. */
export function purchaseCalendar<T extends {date:string}>() {
  const days = new Map<string, Map<string,T>>();
  const previous = new Map<string, Map<string,T>>();
  function add(key:string, doc:T) {
    const group = days.get(key) ?? new Map<string,T>();
    group.set(doc.date,doc);
    days.set(key,group);
    previous.delete(key);
  }
  function gap(key:string, date:string, comparedDate?:string) {
    let index=previous.get(key);
    if (!index) {
      const group=days.get(key);
      if (!group || group.size<2) return;
      index=new Map<string,T>();
      const dates=[...group.keys()].sort();
      for (let i=1;i<dates.length;i++) index.set(dates[i],group.get(dates[i-1])!);
      previous.set(key,index);
    }
    const last=index.get(date);
    return last && last.date!==comparedDate ? last : undefined;
  }
  return {add,gap};
}

export function vatLabel(terms?: PriceTerms): string {
  const rate = terms?.vat !== 'none' && validVatRate(terms?.vatRate) ? `${terms.vatRate.toLocaleString('ru-RU')}%` : '';
  if (!terms?.vat) return rate ? `НДС ${rate} · уточните, включён ли в сумму` : 'НДС требует уточнения';
  return VAT_LABEL[terms.vat] + (rate ? ' · ' + rate : '');
}

export function priceBasisLabel(basis = ''): string {
  return basis === 'net' ? 'До начисления НДС' : 'Цена по счёту';
}
