import { expect,test } from 'vitest';
import { categoryByName, itemClassifier, uncategorized } from './itemCategories';
import { allocateDocuments } from './allocation';
import { priceExclusion } from './priceExclusions';
import { poultryPriceGroup } from './poultryPrices';
import { exp } from './test-helpers';
import type { ExpenseLine } from '../types';

const row = (rawName:string, props:Partial<ExpenseLine> = {}):ExpenseLine => ({
  id:rawName, expenseId:'e1', rawName, productId:null, docQuantity:1, docUnit:'шт', lineTotal:10, position:0, baseQuantity:1, ...props,
});

test.each([
  ['Кабель ВВГнг(А)-LS 5x16','Электроматериалы'],
  ['КВТ Наконечник ТМ 95-12-15 (уп.25)','Электроматериалы'],
  ['Наконечник луженый медный ТМЛ 240-16-24 опрес. КВТ','Электроматериалы'],
  ['IEK Лоток перфорированный 50х100х3000х0,55','Электроматериалы'],
  ['IEK Кронштейн настенный осн.100 мм.','Электроматериалы'],
  ['Лоток пищевой 500 мл','Упаковка'],
  ['Лоток кабельный 50х100','Электроматериалы'],
  ['Масло сливочное 82,5%', 'Молочные продукты'],
  ['Рукавицы защитные Тест-37', 'Спецодежда и защита'],
  ['Масло подсолнечное','Масла растительные'],
  ['Жировой продукт маргарин','Маргарины'],
  ['Жир хлебопекарный','Хлебопекарные жиры'],
  ['Этикетка масло сливочное','Этикетки и печать'],
  ['70х210мм, продукт «Масло сливочное»','Этикетки и печать'],
  ['Упаковка груза в коробку','Доставка и логистика'],
  ['Организация авиаперевозки груза','Доставка и логистика'],
  ['Короб 240×210×100','Упаковка'],
  ['Плата за отопление','Коммунальные расходы'],
  ['Ковролин в рулонах','Материалы для ремонта'],
  ['Оплата за поставку газа за март по договору','Коммунальные расходы'],
  ['Плата за природный газ за февраль','Коммунальные расходы'],
  ['По договору за ветеринарные услуги','Работы и услуги'],
  ['Доплата за машину для резки','Авансы и доплаты'],
  ['КПД Полибиом','Специи и добавки'],
  ['КПД Полибиом Light S','Специи и добавки'],
  ['Комплексная пищевая добавка','Специи и добавки'],
  ['Лопатка силиконовая 28 см','Кухонный инвентарь'],
  ['Лопатка говядины','Мясо и мясные изделия'],
  ['Мука пшеничная в/с','Мука и смеси для выпечки'],
  ['Филе ЦБ малое','Птица'],
  ['Тушка цыплёнка-бройлера замороженная','Птица'],
  ['Тележка для расстойки теста','Оборудование и запчасти'],
  ['Тележка-чан 200 л','Оборудование и запчасти'],
  ['Блоки из мяса говяжьи замороженные','Мясо и мясные изделия'],
  ['Печень говяжья','Мясо и мясные изделия'],
  ['Карбонад свиной охлажденный','Мясо и мясные изделия'],
  ['Окорок свиной в вакууме','Мясо и мясные изделия'],
  ['Кнопка смыва матовая','Материалы для ремонта'],
  ['Сифон для мойки','Материалы для ремонта'],
  ['Филе сельди','Рыба и морепродукты'],
  ['Кофе зерновой','Бакалея'],
  ['Перец сладкий меланж','Овощи, зелень и грибы'],
  ['Меланж яичный','Яичные продукты'],
  ['Бекон нарезка','Мясо и мясные изделия'],
])('категория позиции %s', (rawName, category) => expect(categoryByName(row(rawName))).toBe(category));

test('состав набора берём из привязанной карточки, не из названия блюда', () => {
  const item = row('Набор для шаурмы из тушки ФС (зам.)',{productId:'p'});
  expect(categoryByName(item)).toBeUndefined();
  expect(itemClassifier([{id:'p', name:'Тушка цыпленка‑бройлера бескостная', aliases:[], unit:'кг',createdAt:0}],[])(item).category).toBe('Птица');
  expect(poultryPriceGroup(item.rawName,'София')).toBeUndefined();
  expect(categoryByName(row('Набор для шаурмы из говядины'))).toBe('Мясо и мясные изделия');
});

test('штраф, пеня и неустойка не образуют цену даже при ошибочной единице шт', () => {
  for (const name of ['Штраф за недопоставку молока','Уплата пеней','Неустойка за простой','Штрафные санкции по договору']) {
    const charge = row(name,{meta:{category:'Работы и услуги',categorySource:'rule',service:true}});
    expect(itemClassifier([],[])(charge).category).toBe('Штрафы и пени');
    expect(priceExclusion(row(name))).toContain('Штрафы');
  }
  for (const name of ['Пенне 400 г','Пенистое средство','Этикетка «Штраф»']) expect(priceExclusion(row(name))).toBeNull();
});

test('категория услуги в черновике не меняется после сохранения', () => {
  const service = row('Обработка по заявке');
  const classify = itemClassifier([],[]);
  expect(classify({...service,notGoods:true}).category).toBe('Работы и услуги');
  expect(classify({...service,meta:{service:true}}).category).toBe('Работы и услуги');
  expect(classify({...service,notGoods:false}).category).toBeUndefined();
});

test('кубометры воды и энергии отделяем от питьевой воды в бутылках и от технических газов', () => {
  for (const [name,unit] of [['Вода питьевая','м³'],['Тариф СН2','кВт·ч'],['Потребление','Гкал'],['Газ природный','куб. м']]) {
    const item = row(name,{docUnit:unit});
    expect(categoryByName(item)).toBe('Коммунальные расходы');
    expect(priceExclusion(item)).toContain('Коммунальные');
  }
  for (const [name,unit,category] of [['Вода питьевая 19 л','шт','Вода и напитки'],['Аргон технический','м³','Технические газы'],['Банка стеклянная','шт','Упаковка']]) {
    const item = row(name,{docUnit:unit});
    expect(categoryByName(item)).toBe(category);
    expect(priceExclusion(item)).toBeNull();
  }
});

test('ручной выбор приоритетнее истории и правил, неоднозначная история не копируется', () => {
  const historical = row('ТМ Альфа',{productId:'s', meta:{category:'Сырьё А'}});
  const another = row('ТМ Бета',{productId:'s', meta:{category:'Сырьё Б'}});
  const item = row('ТМ Ассорти',{productId:'s'});
  expect(itemClassifier([], [historical])(item)).toEqual({category:'Сырьё А', categorySource:'history'});
  expect(itemClassifier([], [historical])(another).category).toBe('Сырьё Б');
  expect(itemClassifier([], [historical,another])(item).category).toBeUndefined();
  expect(item.meta).toBeUndefined();
});

test('аббревиатура сама по себе не доказывает тип товара, платёж по договору не обязательно аванс', () => {
  for (const name of ['КПД двигателя', 'Оплата по договору', 'Поставка газа аргон', 'Газ в баллонах 40 л']) {
    expect(categoryByName(row(name))).toBeUndefined();
  }
});

test('распределение смешанной накладной не меняет ни сумму, ни направление', () => {
  const docs = [exp({amount: 30, categoryName:'Производство'})];
  const rows = allocateDocuments(docs,[row('Мука'), row('Доставка'),row('А-80')]);
  expect(rows.map(r=>r.category)).toEqual(['Мука и смеси для выпечки','Доставка и логистика',uncategorized]);
  expect(rows.reduce((s,r)=>s+r.cents,0)).toEqual(3000);
  expect(docs[0].categoryName).toBe('Производство');
});
