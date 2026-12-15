import type { Expense, ExpenseLine } from '../types';
import { isShipmentCharge, shipmentPriceReason } from './shipmentCharges';

type Item = Pick<ExpenseLine, 'rawName' | 'docUnit' | 'meta'>;
type Direction = Pick<Expense, 'categoryId' | 'categoryName'>;
export function isUtility(line: Item, document?: Direction): boolean {
  const name = line.rawName.toLowerCase().replace(/ё/gu, 'е').replace(/[.,:;()«»/]+/gu, ' ').trim().replace(/\s+/gu, ' ');
  const unit = line.docUnit.toLowerCase().replace(/[\s·.*⋅×]/gu, '');
  const utilities = /^коммунальн/iu.test(document?.categoryName?.trim() ?? '') ||
    /^(?:квтч|мвтч|kwh|гкал)$/u.test(unit) ||
    /^(?:(?:услуг[аи] по|плата за|оплата за|объем|поставка|потребление|стоимость)\s+)?(?:передач[аеу] (?:электрической энергии|электроэнергии)|хвс|гвс|эл энергия|эл энергии|электро энергия|коммунальные услуги|обращение с твердыми коммунальными отходами|канализация|водоотведение)(?:\s|$)/u.test(name) ||
    (/^(?:м3|м³|куб\.?м|тыс(?:м3|м³))$/u.test(unit) && /^(?:холодная вода|горячая вода|вода (?:питьевая|холодная|горячая)|газ (?:природный|горючий природный)|природный газ|сточные воды|сброс сточных вод)(?:\s|$)/u.test(name)) ||
    /^(?:(?:услуг[аи]|плата|оплата|расчеты|поставка|потребление|передача|снабжение|стоимость)\s+(?:(?:за|по)\s+)?)?(?:(?:активн|реактивн|питьев|холодн|горяч)[а-я]+\s+)?(?:электроэнерги[а-я]+|электрическ[а-я]+\s+энерги[а-я]+|электроснабжени[а-я]+|водоснабжени[а-я]+|водоотведени[а-я]+|теплоснабжени[а-я]+|теплов[а-я]+\s+энерги[а-я]+|газоснабжени[а-я]+|отоплени[а-я]+|вывоз[ау]?\s+(?:жбо|тко|тбо|мусора)|обращени[ею]\s+с\s+тко)(?:\s|$)/u.test(name);
  return utilities;
}

export function priceExclusion(line: Item, document?: Direction): string | null {
  const name = line.rawName.toLowerCase().replace(/ё/gu, 'е').replace(/[.,:;()«»/]+/gu, ' ').trim().replace(/\s+/gu, ' ');
  if (isUtility(line, document)) return 'Коммунальные расходы учитываются отдельно от закупочных цен';
  if (isShipmentCharge(line, document)) return shipmentPriceReason;
  if (/^(?:ремонт|монтаж|экспертиза документов|услуга по|услуги по|по договору)(?:\s|$)/u.test(name))
    return 'Стоимость зависит от объёма услуги';
  if (/^(?:аванс|предоплата|доплата|частичная оплата|оплата по (?:договору|счету)|оплата за|аренда|арендная плата|возмещение расходов|скидка|возврат|корректировка)(?:\s|$)/u.test(name))
    return 'Платёж не задаёт цену единицы товара';
  if (name === 'зелень в ассортименте' && !line.meta?.sku?.trim()) return 'Состав ассортимента не указан';
  return null;
}
