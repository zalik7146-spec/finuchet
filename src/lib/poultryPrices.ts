import { supplierName } from './suppliers';

export interface PoultryPriceGroup {
  name: string;
  condition: string;
  marking?: string;
  review?: boolean;
}

const suppliers = new Set(['софия', 'м-торг']);
const signature = (words: string[]) => [...words].sort().join(' ');
const names = new Map<string, string>();
function aliases(name: string, variants: string[]) {
  for (const variant of variants) names.set(signature(variant.split(' ')), name);
}
aliases('Куриная грудка, филе', ['филе цб', 'филе курицы', 'куриное филе', 'филе грудки цб', 'филе куриной грудки']);
aliases('Филе окорочка без кожи', ['филе окорочка цб без кожи', 'окорочок цб бескостный без кожи']);
aliases('Крыло куриное, 2 фаланги', ['крыло цб деликатесное 2 фаланги', 'крылья цб']);
aliases('Куриная кожа', ['кожа грудки кур цб', 'кожа грудки цб', 'кожа грудки курицы']);
const trim = 'Куриная обрезь / шаурма';
aliases(trim, ['мясо цб шаурма', 'тушка цб бескостная набор для шаурмы']);

export function poultryPriceGroup(raw: string, vendor: string): PoultryPriceGroup | undefined {
  const words = raw.toLowerCase().normalize('NFKC').replace(/ё/g, 'е')
    .replace(/(?<![а-я])с\s*\/\s*м(?![а-я])/g, 'зам').match(/[а-яa-z0-9]+/g) ?? [];
  const parts: string[] = [];
  const states = new Set<string>();
  const marks = new Set<string>();
  for (const w of words) {
    if (/^(зам|замор|замороженн(ое|ая|ый|ые)|заморозка)$/.test(w)) states.add('Замороженное');
    else if (/^(охл|охлажд|охлажденн(ое|ая|ый|ые)|охлажденка)$/.test(w)) states.add('Охлаждённое');
    else if (w === 'оф' || w === 'фб') marks.add(w.toUpperCase());
    else if (w !== 'фс') parts.push(w);
  }
  if (states.size > 1 || marks.size > 1) return;
  const condition = [...states][0] ?? 'Состояние не указано';
  if (parts.includes('механической') && parts.includes('обвалки') && parts.includes('птицы')) {
    return { name: raw.trim(), condition, review: true };
  }
  if (!suppliers.has(supplierName(vendor).replace(/[‐‑–—]/g, '-'))) return;
  const name = names.get(signature(parts));
  if (!name) return;
  // ОФ on the approved breast, wing and leg aliases is comparable to the unmarked supplier.
  // A new ФБ variant of those cuts has not been confirmed.
  if (name !== trim && marks.has('ФБ')) return;
  return { name, condition, marking: name === trim ? [...marks][0] ?? 'Без маркировки' : undefined };
}
