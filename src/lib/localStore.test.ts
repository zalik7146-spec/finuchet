import { afterEach, expect, test, vi } from 'vitest';
import { createLocalStore } from './localStore';
import { exp } from './test-helpers';

afterEach(() => vi.unstubAllGlobals());

function installStorage() {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  vi.stubGlobal('window', new EventTarget());
}

test('две локальные копии сохраняют оба изменения, отсутствующая цель слияния не удаляет товар', async () => {
  installStorage();
  const first = createLocalStore();
  const second = createLocalStore();
  await Promise.all([first.init(), second.init()]);
  const flour = await first.addProduct({ name: 'Мука', unit: 'кг' });
  await second.addProduct({ name: 'Сахар', unit: 'кг' });
  await expect(first.mergeProducts(flour.id, 'missing')).rejects.toThrow('отсутствует');
  const items = await new Promise<string[]>((resolve) => first.subscribeProducts((products) => resolve(products.map((p) => p.name)), () => {}));
  expect(items).toEqual(['Мука', 'Сахар']);
});

test('архив не теряет документ и позиции, устаревшие правки отклоняются', async () => {
  installStorage();
  const store = createLocalStore();
  await store.init();
  const category = await new Promise<string>((resolve) => store.subscribeCategories((categories) => resolve(categories[0].id), () => {}));
  await store.addExpenses([exp({ id: undefined, categoryId: category, description: 'Первый' })]);
  const original = await new Promise<ReturnType<typeof exp>>((resolve) => store.subscribeExpenses((expenses) => resolve(expenses[0]), () => {}));
  await store.updateExpense(original.id, { description: 'Обновлён' }, { expectedVersion: original.version });
  await expect(store.updateExpense(original.id, { description: 'Старый' }, { expectedVersion: original.version })).rejects.toThrow('изменён');
  await store.setExpenseArchived(original.id, true);
  expect(await store.listArchivedExpenses()).toMatchObject([{ id: original.id, description: 'Обновлён' }]);
  await store.setExpenseArchived(original.id, false);
  expect(await store.listArchivedExpenses()).toEqual([]);
});

test('обновление справочника сохраняет прежние записи поездок в демо', async () => {
  installStorage();
  const key = 'finuchet-demo-v1';
  const trips = [{ id: 'legacy', title: 'На склад', date: null, stops: [], revision: 'v1' }];
  localStorage.setItem(key, JSON.stringify({ seeded: true, trips }));
  const store = createLocalStore();

  await store.addProduct({ name: 'Мука', unit: 'кг' });

  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    trips,
    products: [{ name: 'Мука', unit: 'кг' }],
  });
});

test('hasArchivedProductLines определяет привязку товара к архивному документу', async () => {
  installStorage();
  const store = createLocalStore();
  await store.init();
  const category = await new Promise<string>((resolve) => store.subscribeCategories((categories) => resolve(categories[0].id), () => {}));
  const product = await store.addProduct({ name: 'Тара архивная', unit: 'шт' });
  await store.addExpenses([
    exp({
      id: undefined,
      categoryId: category,
      lines: [{ position: 0, rawName: 'Тара архивная', productId: product.id, docQuantity: 10, docUnit: 'шт', baseQuantity: 10, lineTotal: 100 }],
    }),
  ]);
  const saved = await new Promise<ReturnType<typeof exp>>((resolve) => store.subscribeExpenses((expenses) => resolve(expenses[0]), () => {}));
  expect(await store.hasArchivedProductLines(product.id)).toBe(false);
  await store.setExpenseArchived(saved.id, true);
  expect(await store.hasArchivedProductLines(product.id)).toBe(true);
  await store.setExpenseArchived(saved.id, false);
  expect(await store.hasArchivedProductLines(product.id)).toBe(false);
});

test('appendProductAliases сохраняет алиасы без потери конкурентных добавлений и без дублей', async () => {
  installStorage();
  const first = createLocalStore();
  const second = createLocalStore();
  await Promise.all([first.init(), second.init()]);
  const flour = await first.addProduct({ name: 'Мука в/с', unit: 'кг', aliases: ['Мука хлебопекарная'] });

  await first.appendProductAliases(flour.id, ['МУКА ХЛЕБОПЕКАРНАЯ', 'Мука в/с', 'Мука мешок 50 кг']);
  await second.appendProductAliases(flour.id, ['Мука мешок 50 кг', 'Мука высший сорт']);

  const saved = await new Promise<string[]>((resolve) =>
    first.subscribeProducts((products) => resolve(products[0].aliases), () => {}),
  );
  expect(saved).toEqual(['Мука хлебопекарная', 'Мука мешок 50 кг', 'Мука высший сорт']);
});

test('отмена переноса привязок не откатывает более позднее исправление количества и суммы', async () => {
  installStorage();
  const store = createLocalStore();
  await store.init();
  const product = await store.addProduct({name:'Мука',unit:'кг'});
  const categoryId = await new Promise<string>(resolve => store.subscribeCategories(c => resolve(c[0].id), () => {}));
  const line = {id:'item',rawName:'Мука пшеничная',position:0,productId:product.id, docUnit:'кг',docQuantity:10,baseQuantity:10,lineTotal:100};
  await store.addExpenses([{...exp({categoryId}),lines:[line]}]);
  const read = () => new Promise<import('../types').ExpenseLine>(resolve => store.subscribeLines(l => resolve(l[0]), () => {}));
  const move = {op:'a',src:product.id,dest:'m',title:'Мука высшего сорта',ids:['item']};
  await store.splitModel(move);
  await store.undoSplit(move.op);
  expect((await read()).productId).toBe(product.id);
  await store.splitModel({...move,op:'b'});
  const edited = await read();
  await store.updateExpense(edited.expenseId, {amount:200,lines:[{...edited, lineTotal:200, baseQuantity:20, docQuantity:20}]});
  await expect(store.undoSplit('b')).rejects.toThrow(/изменились/);
  expect(await read()).toMatchObject({productId:'m',lineTotal:200,baseQuantity:20});
});
