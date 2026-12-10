import type { Expense, ExpenseLine } from '../types';

export const shipmentPriceReason = 'Стоимость зависит от конкретного отправления';

// These captions describe work on a shipment, even in old imports with the unit «шт».
const shipmentCaptions = [
  /^(?:доставка|перевозка|грузоперевозка|экспедирование|фрахт)(?:\s|$)/u,
  /^(?:услуг[аи]\s+(?:по\s+)?(?:организации\s+)?)?(?:доставк[еи]|перевозк[еи]|экспедированию|транспортировке)(?:\s|$)/u,
  /^(?:транспортные|транспортно[- ]экспедиционные|курьерские) услуги(?:\s|$)/u,
  /^(?:страхование|страховка|упаковка|погрузка|разгрузка|хранение|обреш[её]тка) (?:сборного )?груза(?:\s|$)/u,
  /^информирование о (?:статусе|местонахождении) .*груза(?:\s|$)/u,
  /^терминальная обработка (?:специального )?груза(?:\s|$)/u,
];

export function isShipmentCharge(line: ExpenseLine, document?: Pick<Expense, 'categoryId' | 'categoryName'>) {
  const logistics = document?.categoryId === 'default-logistics' || document?.categoryName === 'Логистика и транспорт';
  if (logistics && (line.meta?.service || /^(?:усл\.?|услуга|рейс[а-я]*)$/iu.test(line.docUnit.trim()))) return true;
  const name = line.rawName.toLowerCase().trim().replace(/\s+/gu, ' ');
  return shipmentCaptions.some(pattern => pattern.test(name)) ||
    (logistics && /^сбор за оформление (?:транспортной )?накладной(?:\s|$)/u.test(name));
}
