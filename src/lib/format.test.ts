import { expect, test } from 'vitest';
import { changeText, comparedPriceText, displayFileName, documentDay, isValidIsoDate, parseAmount, unitRub, unitPriceText, divisionSymbol, historyPriceText } from './format';

test('цена и разница в долях копейки сохраняются отдельно от рублёвого итога',()=>{
  const old = 41368.80/150, now = 44360.25/150;
  expect([old,now,now-old].map(unitPriceText)).toEqual(['275,792','295,735','19,943']);
  expect(unitPriceText(294.525)).toBe('294,525');
  expect(unitPriceText(781.1000049)).toBe('781,10');
  expect(divisionSymbol(now,150,44360.25)).toBe('=');
  expect(divisionSymbol(10/3,3,10)).toBe('≈');
  expect(divisionSymbol(1111.11,10,11111.1)).toBe('=');
  expect(historyPriceText(1.00001,1,0.00001)).toBe('1,00001');
  expect(historyPriceText(1,1.00001,0.00001)).toBe('1,00');
  expect(historyPriceText(225.18/13,277.15/16,0)).toBe('17,32');
  expect(historyPriceText(277.15/16,225.18/13,0)).toBe('17,32');
  expect(historyPriceText(295.735,295.735,0)).toBe('295,735');
});

test('малые изменения и цены единицы не показываются как ноль', () => {
  expect(unitRub(0.00001)).toBe('0,00001 ₽');
  expect(changeText(0.005)).toBe('+0,005%');
  expect(changeText(-0.005, false)).toBe('0,005%');
  expect(changeText(0)).toBe('0%');
  expect(comparedPriceText(12.345671,12.345672)).not.toBe(comparedPriceText(12.345672,12.345671));
  expect(comparedPriceText(0.00001,0.00001)).toBe('0,00001');
});

test('пробелы разделяют только группы тысяч, знак рубля допустим после суммы', () => {
  for (const raw of ['12 ₽ 34', '1 23', '15\n200', '30\t000', '0,1 0', '2 000 00']) expect(parseAmount(raw)).toBeNaN();
  for (const raw of ['1 000,55 ₽','1\u00a0000.55', '1\u202f000,55']) expect(parseAmount(raw)).toBe(1000.55);
});

test('служебное имя файла (uuid) скрывается', () => {
  expect(displayFileName('9c09d0e9-200d-4c44-a2ff-ac5cde0b0d60.jpg')).toBe('');
  expect(displayFileName('3f2a9b7c1d4e5f60.pdf')).toBe('');
});

test('человеческое имя файла остаётся', () => {
  expect(displayFileName('schet-512.xlsx')).toBe('schet-512.xlsx');
  expect(displayFileName('Счёт Мельница ноябрь.pdf')).toBe('Счёт Мельница ноябрь.pdf');
  expect(displayFileName('')).toBe('');
});

test('проверяет календарную дату и дату документа по МСК', () => {
  expect(isValidIsoDate('2026-02-31')).toBe(false);
  expect(isValidIsoDate('2028-02-29')).toBe(true);
  expect(documentDay(new Date('2026-11-30T21:15:00Z'))).toBe('2026-12-01');
});

test('граница денежного поля совпадает с numeric(14,2)', () => {
  expect(parseAmount('999 999 999 999,99')).toBe(999_999_999_999.99);
  expect(parseAmount('1 000 000 000 000,00')).toBeNaN();
});
