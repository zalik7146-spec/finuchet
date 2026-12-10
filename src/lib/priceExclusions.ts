import type { Expense, ExpenseLine } from '../types';
import { isShipmentCharge, shipmentPriceReason } from './shipmentCharges';

export function priceExclusion(line: ExpenseLine, document?: Pick<Expense, 'categoryId' | 'categoryName'>): string | null {
  const name = line.rawName.toLowerCase().trim().replace(/\s+/gu, ' ');
  const utilities = document?.categoryName.trim().toLowerCase() === 'коммунальные услуги' ||
    /^(?:(?:активная|реактивная)\s+)?электроэнергия(?:\s|$)|^(?:питьевое\s+)?водоснабжение(?:\s|$)|^водоотведение(?:\s|$)|^вывоз жбо(?:\s|$)|^услуги по обращению с тко(?:\s|$)/u.test(name);
  if (utilities) return 'Коммунальные расходы учитываются отдельно от закупочных цен';
  if (isShipmentCharge(line, document)) return shipmentPriceReason;
  if (/^ремонт(?:\s|$)/u.test(name)) return 'Стоимость зависит от объёма ремонта';
  if (name === 'зелень в ассортименте' && !line.meta?.sku?.trim()) return 'Состав ассортимента не указан';
  return null;
}
