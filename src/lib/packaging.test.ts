import { expect, test } from 'vitest';
import { packingFactor, quantityIssue, unitName, weightSignature } from './packaging';
import { editMainQuantity } from './draftEditing';
import { matchQuantity } from './modelIdentity';
import { emptyLine } from './extract';
import { prefillRecognizedLine } from './recognitionCatalog';
import type { Product } from '../types';

const vinegar = 'Уксус столовый 9% 1л пл/б 1кор/12шт';
const oil = 'Масло подсолнечное рафинированное дез.розлив.5л.';
const sauce = 'Соус 500 мл 6 шт./кор.';
const product: Product = { id:'vinegar', name:'Уксус', unit:'л', aliases:[vinegar], createdAt:0 };
const draft = { ...emptyLine(), rawName:vinegar, docUnit:'кор', docQuantity:'3', lineTotal:'1224' };

test('масса круга сыра не доказывает вес партии и не переходит из истории', () => {
  const rawName = 'Сыр твёрдый, круг 8 кг';
  const cheese = {...product,name:'Сыр',unit:'кг' as const};
  const row = {rawName, docUnit:'шт', docQuantity:16, baseQuantity:128,meta:{factor:8,confirmed:true}};
  const line = {...draft,rawName,docUnit:'шт',docQuantity:'16',baseQuantity:'128',meta:row.meta};
  expect(packingFactor(rawName,'шт','кг')).toBeUndefined();
  expect(quantityIssue(row,'кг')).toContain('фактический вес');
  expect(matchQuantity(line,cheese,[{...row,productId:cheese.id,id:'old',expenseId:'doc',position:0,lineTotal:800}])).toBeNull();
  const manual = editMainQuantity(line,'кг','122,55');
  expect(manual.meta?.factor).toBeUndefined();
  const checked = {...row, baseQuantity:122.55,meta:{weightCheck:weightSignature(rawName,'шт',16,122.55)}};
  expect(quantityIssue(checked,'кг')).toBeNull();
  expect(quantityIssue({...checked,docQuantity:17},'кг')).toContain('фактический вес');
  expect(quantityIssue({...checked,baseQuantity:100},'кг')).toContain('фактический вес');
  expect(quantityIssue({...row,docUnit:'кг',docQuantity:128,meta:{}},'кг')).toBeNull();
  expect(packingFactor('Сыр в пачках 250 г','шт','кг')).toBe(0.25);
  expect(packingFactor('Рыба весовая 1 кг','шт','кг')).toBeUndefined();
  expect(packingFactor('Тележка-чан 200 л','шт','л')).toBeUndefined();
});

test('в пересчёте имеет значение купленная единица — штука, бутылка или короб', () => {
  for (const [source, unit, value] of [[vinegar,'коробка',12],[vinegar,'бут.',1],[sauce,'кор',3],[sauce,'шт.',0.5],[oil,'бут',5]] as const) {
    expect(packingFactor(source,unit,'л')).toBe(value);
  }
  expect(packingFactor('Лук жареный 1кг 7шт/кор','шт','кг')).toBe(1);
  expect(packingFactor(vinegar,'л','л')).toBeUndefined();
  expect(packingFactor('Полотенца (100шт./рул.) (12)','рул','шт')).toBe(100);
  expect(packingFactor('Пакеты 10шт/рул','рул','шт')).toBe(10);
  expect(packingFactor('Пакеты 10шт/рул','рул','л')).toBeUndefined();
  expect(unitName('ящиков')).toBe('ящ');
});

test('новая и сохранённая строки требуют одинаковых оснований для трёх коробов по 12 бутылок', () => {
  const match = matchQuantity(draft,product,[]);
  expect(match).toMatchObject({quantity:36, factor:12});
  expect(prefillRecognizedLine(draft, {vendor:'Поставка'},[product],[],[])).toMatchObject({productId:product.id,baseQuantity:'36',meta:{factor:12}});
  const qty = {rawName:vinegar, docQuantity:3, docUnit:'кор', baseQuantity:36};
  expect(quantityIssue(qty,'л')).toBeNull();
  expect(quantityIssue({...qty,baseQuantity:3},'л')).toMatch(/фасовк/);
  expect(matchQuantity({...draft,baseQuantity:'3'},product,[])).toBeNull();
  expect(matchQuantity({...draft,docQuantity:'36',docUnit:'л'},product,[])).toMatchObject({quantity:36});
});

test('неоднозначная тара, альтернативные размеры и объём пустой упаковки требуют уточнения', () => {
  for (const title of ['Вода 1л 1кор/12шт 6шт/кор','Сок 1л 6шт/уп','Сок 1л 0шт/кор','Сок 1000 мл 1х6','Сок 1л + 500 мл',
    'Сок 6 × 1л','Соус 1000 мл 6 шт','Сок 1 л 1кор/6шт вес коробки', 'Контейнер 1 л', 'Бутылка ПЭТ 5л']) {
    expect(packingFactor(title,'кор','л'),title).toBeUndefined();
  }
  expect(packingFactor('Вода .5л', 'бут', 'л')).toBeUndefined();
  expect(packingFactor('Шампиньоны 3000г (2,840г) 1кор/6шт','кор','кг')).toBeUndefined();
  expect(packingFactor('Сок 1л 1кор/12шт','кор','шт')).toBe(12);
});

test('фасовка поштучного товара и коэффициент из миллилитров не теряют точность', () => {
  const sample = {...draft, rawName:'Губки 24 шт/кор', docQuantity:'2'};
  expect(prefillRecognizedLine(sample, {vendor:'Опт'}, [], [], [])).toMatchObject({
    newProduct:{name:sample.rawName,unit:'шт'},baseQuantity:'48',meta:{factor:24},
  });
  expect(packingFactor('Сироп 100 мл 3 шт/кор','кор','л')).toBe(0.3);
  for (const rawName of ['Сок 1 л 12 шт/кор + 2шт', 'Сок 1 л 6 шт/уп 3 уп/кор', 'Сок 1 л 6 штук', 'Насос 45 л/мин', 'Вода 10 л/кор 12шт/кор']) {
    expect(packingFactor(rawName,'кор','л'),rawName).toBeUndefined();
  }
  expect(packingFactor('Мука 5 кг брутто','меш','кг')).toBeUndefined();
});

test('артикул и ГОСТ в названии не образуют количество с соседним столбцом шт', () => {
  for (const rawName of ['Мыло 5 л 673821', 'Вода 5 л ВД-05', 'Средство 5л М-07-3с']) {
    expect(packingFactor(rawName,'шт','л')).toBe(5);
    expect(quantityIssue({rawName,docUnit:'шт',docQuantity:10,baseQuantity:50},'л')).toBeNull();
    expect(quantityIssue({rawName,docUnit:'шт',docQuantity:10,baseQuantity:5},'л')).toContain('фасовк');
  }
  expect(packingFactor('Крупа 3 кг ГОСТ 1234-56','шт','кг')).toBe(3);
  expect(packingFactor('Пряности','мешок (25 кг)','кг')).toBe(25);
  for (const title of ['Крупа 2-3 кг ГОСТ 1234-56','Морковь 1/2 кг','Сок 5 л (2 шт)','Сок 5 л 1х6','Сок 5 л 6','Сок 5 л ×12']) {
    expect(packingFactor(title,'шт',title.includes('кг')?'кг':'л')).toBeUndefined();
  }
});
