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

test('сохранение плана покупок сохраняет прежние записи поездок в демо', async () => {
  installStorage();
  const key = 'finuchet-demo-v1';
  const trips = [{ id: 'legacy', title: 'На склад', date: null, stops: [], revision: 'v1' }];
  localStorage.setItem(key, JSON.stringify({ seeded: true, trips }));
  const store = createLocalStore();

  await store.addPlannedPurchase({ title: 'Мука', group: 'Сырьё', tags: [], dueDate: null });

  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    trips,
    plannedPurchases: [{ title: 'Мука', ordered: false }],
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
