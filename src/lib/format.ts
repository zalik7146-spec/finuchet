import type { Confidence, SourceType } from '../types';
import { toCents, validAmount } from './money';

const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyShort = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });

export const priceText = (n: number) => Math.abs(n) > 0 && Math.abs(n) < 0.01
  ? n.toLocaleString('ru-RU', { maximumSignificantDigits: 2 })
  : money.format(n);

export const unitRub = (price: number) => priceText(price) + ' ₽';
export const changeText = (percent: number, signed = true) => {
  const magnitude = Math.abs(percent);
  const number = magnitude > 0 && magnitude < 0.1
    ? magnitude.toLocaleString('ru-RU', { maximumSignificantDigits: 2 })
    : magnitude.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  return (signed && percent !== 0 ? (percent > 0 ? '+' : '−') : '') + number + '%';
};

/** В рублёвом расчёте малые разницы могут быть существенны на большом объёме. */
export function comparedPriceText(price: number, other: number) {
  const normal = (n: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const label = normal(price);
  if ((price > 0 && price < 0.0001) || (price !== other && label === normal(other))) {
    const precise = (n: number) => n.toLocaleString('ru-RU', { maximumSignificantDigits: 12, minimumSignificantDigits: 2 });
    if (price !== other && precise(price) === precise(other)) return price.toString().replace('.', ',');
    return price === other ? priceText(price) : precise(price);
  }
  return label;
}

export const formatRub = (n: number) => `${money.format(n)} ₽`;
export const formatSignedRub = (n: number) => (n > 0 ? '+' : '') + formatRub(n);
export const formatRubShort = (n: number) => moneyShort.format(n);

/** YYYY-MM-DD → ДД.ММ.ГГГГ */
export const formatDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
};

const pad = (n: number) => String(n).padStart(2, '0');
export const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => toIso(new Date());
const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' });
export const documentDay = (now = new Date()) => moscowDate.format(now);

export const isValidIsoDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

/** Убираем только разделители тысяч. Два вставленных числа не должны склеиваться. */
export function decimalInput(input: string) {
  const text = input.trim();
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?$/u.test(text)) return '';
  return text.replace(/[ \u00a0\u202f]/gu, '').replace(',', '.');
}

/** «4 500,50» → 4500.5; NaN, если не число. */
export const parseAmount = (s: string) => {
  const cleaned = decimalInput(s.trim().replace(/₽$/u, ''));
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
  const amount = Number(cleaned);
  return validAmount(amount) ? toCents(amount) / 100 : NaN;
};

export const amountToInput = (n: number) => n.toFixed(2).replace('.', ',');

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: 'высокая',
  medium: 'средняя',
  low: 'низкая',
};

export const SOURCE_LABEL: Record<SourceType, string> = {
  pdf: 'PDF',
  image: 'Скан',
  text: 'Текст',
  excel: 'Excel',
  manual: 'Вручную',
};

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
/** «2026-11» → «ноя 2026», «2026-11-14» → «14.11» */
export const formatBucket = (key: string) => {
  const p = key.split('-');
  return p.length === 2 ? `${MONTHS[Number(p[1]) - 1]} ${p[0]}` : `${p[2]}.${p[1]}`;
};

/** Имя файла для показа: служебные имена (uuid, хэши от мессенджеров) не несут смысла — скрываем. */
export const displayFileName = (name: string) => {
  const base = name.replace(/\.[^.]+$/, '');
  return /^[0-9a-f-]{16,}$/i.test(base) ? '' : name;
};
