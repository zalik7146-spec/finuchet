import { lineSplitSuffix } from './splitExpense';
import type { Category, DataStore, Expense, ExpenseLine, ExpenseLineInput, NewInvoiceProduct, PlannedPurchase, Product, PurchaseComment, Trip } from '../types';
import { DEFAULT_CATEGORIES } from './defaults';
import { pairKey } from './duplicates';
import { TRIP_CONFLICT } from './planner';

const KEY = 'finuchet-demo-v1';

interface Move {
  id: string;
  actor: string;
  moved_at: string;
  undone?: boolean;
  src: string;
  dest: string;
  rows: ExpenseLine[];
  before: Product[];
  after: Product[];
}
interface State {
  moves: Move[];
  categories: Category[];
  expenses: Expense[];
  dismissals: string[];
  products: Product[];
  lines: ExpenseLine[];
  plannedPurchases: PlannedPurchase[];
  purchaseComments: PurchaseComment[];
  trips: Trip[];
  seeded: boolean;
}

/** Дополняет сохранённое состояние полями, появившимися в новых версиях. */
function normalize(raw: Partial<State>): State {
  return {
    moves: raw.moves ?? [],
    categories: raw.categories ?? [],
    // Записи, сохранённые до появления статуса покупки, получают значения по умолчанию
    expenses: (raw.expenses ?? []).map((e: Partial<Expense>) => ({
      ...(e as Expense),
      isPurchase: e.isPurchase ?? false,
      receivedAt: e.receivedAt ?? null,
      receivedByEmail: e.receivedByEmail ?? '',
      version: e.version ?? String(e.updatedAt),
    })),
    dismissals: raw.dismissals ?? [],
    products: raw.products ?? [],
    lines: raw.lines ?? [],
    plannedPurchases: (raw.plannedPurchases ?? []).map((item) => ({
      ...item,
      group: item.group ?? '',
      tags: item.tags ?? [],
      dueDate: item.dueDate ?? null,
    })),
    purchaseComments: raw.purchaseComments ?? [],
    trips: raw.trips ?? [],
    seeded: raw.seeded ?? false,
  };
}

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalize(JSON.parse(raw) as Partial<State>);
  } catch {
    // повреждённые данные — начинаем заново
  }
  return normalize({});
}

const uid = () => crypto.randomUUID();

/** Подписчики одного среза состояния. */
function channel<T>(read: (s: State) => T) {
  const subs = new Set<(v: T) => void>();
  return {
    add(cb: (v: T) => void, s: State) {
      subs.add(cb);
      cb(read(s));
      return () => {
        subs.delete(cb);
      };
    },
    emit(s: State) {
      const v = read(s);
      subs.forEach((cb) => cb(v));
    },
  };
}

/** Хранилище демо-режима: данные живут только в этом браузере. */
export function createLocalStore(): DataStore {
  let state = load();
  const categories = channel((s) => s.categories);
  const expenses = channel((s) => s.expenses.filter((e) => !e.archivedAt));
  const dismissals = channel((s) => new Set(s.dismissals));
  const products = channel((s) => s.products);
  const lines = channel((s) => {
    const active = new Set(s.expenses.filter((e) => !e.archivedAt).map((e) => e.id));
    return s.lines.filter((l) => active.has(l.expenseId));
  });
  const plannedPurchases = channel((s) => s.plannedPurchases);
  const trips = channel((s) => s.trips);
  const purchaseComments = channel((s) => s.purchaseComments);
  const all = [categories, expenses, dismissals, products, lines, plannedPurchases, trips, purchaseComments];

  const toLines = (expenseId: string, input: ExpenseLineInput[]): ExpenseLine[] => input.map((l) => ({ ...l, id: l.id ?? uid(), expenseId }));
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const nextVersion = (expense: Expense) => Math.max(Date.now(), expense.updatedAt + 1);
  const stageProducts = (incoming: NewInvoiceProduct[]) => {
    const ids = new Map<string, string>();
    const created: Product[] = [];
    for (const product of incoming) {
      const current = [...state.products, ...created].find((item) => sameName(item.name, product.name));
      if (current && current.unit !== product.unit) throw new Error(`У товара «${product.name}» уже другая базовая единица.`);
      if (!current) created.push({ ...product, createdAt: Date.now(), aliases: [] });
      ids.set(product.id, current?.id ?? product.id);
    }
    return {
      resolve: (rows: ExpenseLineInput[]) => rows.map((row) => ({ ...row, productId: ids.get(row.productId ?? '') ?? row.productId })),
      used: (rows: ExpenseLine[]) => created.filter((p) => rows.some((row) => row.productId === p.id)),
    };
  };
  const checkActiveLines = (rows: ExpenseLine[]) => {
    if (rows.some((row) => state.expenses.find((e) => e.id === row.expenseId)?.archivedAt)) {
      throw new Error('Восстановите архивный документ перед изменением его позиций.');
    }
  };
  let subscriberCount = 0;
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return;
    state = load();
    all.forEach((c) => c.emit(state));
  };
  const subscribe = <T>(feed: ReturnType<typeof channel<T>>, cb: (v: T) => void) => {
    if (!subscriberCount++) window.addEventListener('storage', onStorage);
    state = load();
    const unsubscribe = feed.add(cb, state);
    return () => {
      unsubscribe();
      if (!--subscriberCount) window.removeEventListener('storage', onStorage);
    };
  };
  const write = <Args extends unknown[], Result>(action: (...args: Args) => Promise<Result>) => (...args: Args) => {
    const run = () => {
      state = load();
      return action(...args);
    };
    return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(KEY, run) : run();
  };

  const commit = (next: State) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      throw new Error('Не удалось сохранить данные в браузере: хранилище переполнено или недоступно.');
    }
    state = next;
    all.forEach((c) => c.emit(state));
  };

  const store: DataStore = {
    async init() {
      if (state.seeded) return 'owner';
      const now = Date.now();
      commit({
        ...state,
        seeded: true,
        categories: DEFAULT_CATEGORIES.map((c, i) => ({
          ...c,
          monthlyBudget: null,
          isDefault: true,
          createdAt: now + i,
        })),
      });
      return 'owner';
    },
    subscribeCategories: (cb) => subscribe(categories, cb),
    subscribeExpenses: (cb) => subscribe(expenses, cb),
    subscribeDismissals: (cb) => subscribe(dismissals, cb),
    subscribeProducts: (cb) => subscribe(products, cb),
    subscribeLines: (cb) => subscribe(lines, cb),
    subscribePlannedPurchases: (cb) => subscribe(plannedPurchases, cb),
    subscribeTrips: (cb) => subscribe(trips, cb),
    async addPlannedPurchase(input) {
      commit({ ...state, plannedPurchases: [{ ...input, id: uid(), ordered: false }, ...state.plannedPurchases] });
    },
    async updatePlannedPurchase(id, patch) {
      commit({ ...state, plannedPurchases: state.plannedPurchases.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
    },
    async deletePlannedPurchase(id) {
      commit({
        ...state,
        plannedPurchases: state.plannedPurchases.filter((p) => p.id !== id),
        purchaseComments: state.purchaseComments.filter((comment) => comment.purchaseId !== id),
      });
    },
    subscribePurchaseComments: (id, cb) => subscribe(purchaseComments, (items) => cb(items.filter((item) => item.purchaseId === id))),
    async addPurchaseComment(purchaseId, body) {
      if (!state.plannedPurchases.some((item) => item.id === purchaseId)) throw new Error('Покупка удалена.');
      const comment = { id: uid(), purchaseId, body, author: 'Вы', createdAt: Date.now() };
      commit({ ...state, purchaseComments: [...state.purchaseComments, comment] });
      return comment;
    },
    async saveTrip(input, existing) {
      const trip = { ...input, id: existing?.id ?? uid(), revision: uid() };
      if (existing && !state.trips.some((t) => t.id === existing.id && t.revision === existing.revision)) {
        throw new Error(TRIP_CONFLICT);
      }
      const nextTrips = existing ? state.trips.map((t) => (t.id === trip.id ? trip : t)) : [trip, ...state.trips];
      commit({ ...state, trips: nextTrips });
    },
    async deleteTrip(trip) {
      if (!state.trips.some((t) => t.id === trip.id && t.revision === trip.revision)) throw new Error(TRIP_CONFLICT);
      commit({ ...state, trips: state.trips.filter((t) => t.id !== trip.id) });
    },
    async addExpenses(items, newProducts = []) {
      const now = Date.now();
      state = load();
      const keys = new Set(state.expenses.map((e) => e.importKey).filter(Boolean));
      const incomingKeys = new Set(items.flatMap((item) => item.importKey ? [item.importKey] : []));
      const splitRoots = new Set<string>();
      for (const key of incomingKeys) {
        if (!key.endsWith(lineSplitSuffix)) continue;
        const root = key.slice(0, -lineSplitSuffix.length);
        if (!incomingKeys.has(root) || keys.has(root) || keys.has(key)) {
          throw new Error('Документ уже загружен или передан без второй части. Откройте реестр для сверки.');
        }
        splitRoots.add(root);
      }
      const staged = stageProducts(newProducts);
      const created = items
        .filter((it) => {
          if (!it.importKey) return true;
          const duplicate = state.expenses.find(
            (e) =>
              it.documentNumber &&
              e.documentNumber.trim() === it.documentNumber.trim() &&
              e.date === it.date &&
              (it.vendorInn && e.vendorInn ? it.vendorInn === e.vendorInn : sameName(e.vendor, it.vendor)),
          );
          if (duplicate && duplicate.sourceHash !== it.sourceHash) {
            if (splitRoots.has(it.importKey) || it.importKey.endsWith(lineSplitSuffix)) {
              throw new Error('Документ уже зарегистрирован из другого источника. Откройте его для сверки.');
            }
            if (duplicate.amount !== it.amount) throw new Error('Такой номер и дата уже зарегистрированы с другой суммой');
            return false;
          }
          if (keys.has(it.importKey)) return false;
          keys.add(it.importKey);
          return true;
        })
        .map(({ lines: l, ...it }, i) => ({
          expense: { ...it, id: uid(), receivedAt: null, receivedByEmail: '', createdAt: now + i, updatedAt: now + i, version: String(now + i) },
          lines: staged.resolve(l ?? []),
        }));
      const nextLines = created.flatMap((c) => toLines(c.expense.id, c.lines));
      commit({
        ...state,
        expenses: [...state.expenses, ...created.map((c) => c.expense)],
        lines: [...state.lines, ...nextLines],
        products: [...state.products, ...staged.used(nextLines)],
      });
    },
    async updateExpense(id, { lines: l, ...patch }, edit) {
      state = load();
      const current = state.expenses.find((e) => e.id === id);
      if (!current || current.archivedAt || (edit?.expectedVersion && current.version !== edit.expectedVersion)) {
        throw new Error('Документ изменён другим участником. Откройте его заново.');
      }
      if (l && edit?.expectedLines && JSON.stringify(edit.expectedLines) !== JSON.stringify(state.lines.filter((x) => x.expenseId === id)))
        throw new Error('Строки изменены другим участником');
      const staged = stageProducts(edit?.newProducts ?? []);
      const nextLines = l ? toLines(id, staged.resolve(l)) : [];
      const updatedAt = nextVersion(current);
      commit({
        ...state,
        expenses: state.expenses.map((e) => (e.id === id ? { ...e, ...patch, updatedAt, version: String(updatedAt) } : e)),
        lines: l === undefined ? state.lines : [...state.lines.filter((x) => x.expenseId !== id), ...nextLines],
        products: [...state.products, ...staged.used(nextLines)],
      });
    },
    async setExpenseArchived(id, archived) {
      const current = state.expenses.find((e) => e.id === id);
      if (!current) throw new Error('Документ не найден.');
      const updatedAt = nextVersion(current);
      commit({
        ...state,
        expenses: state.expenses.map((e) => e.id === id
          ? { ...e, archivedAt: archived ? (e.archivedAt ?? updatedAt) : undefined, updatedAt, version: String(updatedAt) }
          : e),
      });
    },
    async listArchivedExpenses(page = 0) {
      return load().expenses.filter((e) => e.archivedAt)
        .sort((a, b) => b.archivedAt! - a.archivedAt! || a.id.localeCompare(b.id)).slice(page * 25, page * 25 + 25);
    },
    async listLedgerAudit() { return []; },
    async hasOriginalReference(hash) { return load().expenses.some((expense) => expense.sourceHash === hash); },
    async addCategory(data) {
      commit({
        ...state,
        categories: [...state.categories, { ...data, id: uid(), isDefault: false, createdAt: Date.now() }],
      });
    },
    async updateCategory(id, patch) {
      commit({
        ...state,
        categories: state.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        expenses:
          patch.name === undefined ? state.expenses : state.expenses.map((e) => (e.categoryId === id ? { ...e, categoryName: patch.name! } : e)),
      });
    },
    async deleteCategory(id) {
      if (state.expenses.some((e) => e.categoryId === id)) throw new Error('В направлении есть документы.');
      commit({ ...state, categories: state.categories.filter((c) => c.id !== id) });
    },
    async setReceived(id, received) {
      const patch = received ? { receivedAt: Date.now(), receivedByEmail: 'демо-режим' } : { receivedAt: null, receivedByEmail: '' };
      const current = state.expenses.find((e) => e.id === id && !e.archivedAt);
      if (!current) throw new Error('Активный документ не найден.');
      const updatedAt = nextVersion(current);
      commit({ ...state, expenses: state.expenses.map((e) => e.id === id ? { ...e, ...patch, updatedAt, version: String(updatedAt) } : e) });
    },
    async addProduct(p) {
      if (state.products.some((x) => sameName(x.name, p.name))) throw new Error('Товар с таким названием уже есть.');
      const product: Product = { id: uid(), name: p.name.trim(), unit: p.unit, aliases: p.aliases ?? [], createdAt: Date.now() };
      commit({ ...state, products: [...state.products, product] });
      return product;
    },
    async updateProduct(id, patch) {
      if (patch.aliases && patch.aliases.length > 500) throw new Error('Допустимо не более 500 названий.');
      if (patch.name !== undefined && state.products.some((x) => x.id !== id && sameName(x.name, patch.name!))) {
        throw new Error('Товар с таким названием уже есть.');
      }
      commit({ ...state, products: state.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
    },
    async deleteProduct(id) {
      const used = state.lines.filter((l) => l.productId === id).length;
      if (used) throw new Error(`Товар используется в позициях (${used}) — объедините его с другим товаром вместо удаления.`);
      commit({ ...state, products: state.products.filter((p) => p.id !== id) });
    },
    async modelMoves(id) {
      return state.moves
        .filter((m) => !m.undone && (m.src === id || m.dest === id))
        .slice()
        .reverse();
    },
    async splitModel({ op, src, dest, title, ids }) {
      state = load();
      const old = state.moves.find((m) => m.id === op);
      if (old && !old.undone && old.src === src && old.dest === dest && old.rows.length === ids.length && old.rows.every((l) => ids.includes(l.id)))
        return;
      const source = state.products.find((p) => p.id === src);
      const target = state.products.find((p) => p.id === dest);
      const rows = state.lines.filter((l) => l.productId === src && ids.includes(l.id));
      checkActiveLines(rows);
      if (old || !source || src === dest || !ids.length || rows.length !== ids.length || (target && target.unit !== source.unit))
        throw new Error('Конфликт переноса');
      if (!target && (!title.trim() || state.products.some((p) => sameName(p.name, title)))) throw new Error('Проверьте название модели');
      const to = target ?? { id: dest, name: title.trim(), unit: source.unit, aliases: [], createdAt: Date.now() };
      const names = rows.map((l) => l.rawName);
      const after = [
        {
          ...source,
          aliases: source.aliases.filter(
            (a) => !names.includes(a) || state.lines.some((l) => l.productId === src && !ids.includes(l.id) && l.rawName === a),
          ),
        },
        { ...to, aliases: [...new Set([...to.aliases, ...names])].filter((n) => n !== to.name) },
      ];
      const move = { id: op, actor: 'demo', moved_at: new Date().toISOString(), src, dest, rows, before: [source, to], after };
      commit({
        ...state,
        products: [...state.products.filter((p) => p.id !== src && p.id !== dest), ...after],
        moves: [...state.moves, move],
        lines: state.lines.map((l) => (ids.includes(l.id) ? { ...l, productId: dest, meta: { ...l.meta, confirmed: true } } : l)),
      });
    },
    async undoSplit(op) {
      state = load();
      const move = state.moves.find((m) => m.id === op);
      if (!move || move.undone) return;
      if (
        move.rows.some((l) => !state.lines.some((x) => x.id === l.id && x.productId === move.dest)) ||
        move.after.some((p) => JSON.stringify(p.aliases) !== JSON.stringify(state.products.find((x) => x.id === p.id)?.aliases))
      )
        throw new Error('Привязки уже изменились');
      commit({
        ...state,
        lines: state.lines.map((l) => move.rows.find((r) => r.id === l.id) ?? l),
        products: state.products.map((p) => ({ ...p, aliases: move.before.find((b) => b.id === p.id)?.aliases ?? p.aliases })),
        moves: state.moves.map((m) => (m.id === op ? { ...m, undone: true } : m)),
      });
    },
    async mergeProducts(fromId, intoId) {
      if (fromId === intoId) throw new Error('Нельзя объединить товар сам с собой.');
      const from = state.products.find((p) => p.id === fromId);
      const into = state.products.find((p) => p.id === intoId);
      if (!from || !into) throw new Error('Одна из карточек товаров отсутствует.');
      if (from.unit !== into.unit) throw new Error('Сначала согласуйте единицы товаров.');
      checkActiveLines(state.lines.filter((row) => row.productId === fromId));
      const names = new Map<string, string>();
      for (const alias of [...into.aliases, ...from.aliases, from.name]) {
        const name = alias.trim();
        const key = name.toLowerCase();
        if (name && !sameName(name, into.name) && !names.has(key)) names.set(key, name);
      }
      if (names.size > 500) throw new Error('Слишком много названий. Удалите неподтверждённые варианты перед объединением.');
      commit({
        ...state,
        lines: state.lines.map((l) => (l.productId === fromId ? { ...l, productId: intoId } : l)),
        products: state.products
          .filter((p) => p.id !== fromId)
          .map((p) =>
            p.id === intoId ? { ...p, aliases: [...names.values()] } : p,
          ),
      });
    },
    async dismissDuplicate(a, b) {
      const key = pairKey(a, b);
      if (!state.dismissals.includes(key)) commit({ ...state, dismissals: [...state.dismissals, key] });
    },
  };
  return {
    ...store,
    init: write(store.init),
    addPlannedPurchase: write(store.addPlannedPurchase),
    updatePlannedPurchase: write(store.updatePlannedPurchase),
    deletePlannedPurchase: write(store.deletePlannedPurchase),
    addPurchaseComment: write(store.addPurchaseComment),
    saveTrip: write(store.saveTrip),
    deleteTrip: write(store.deleteTrip),
    addExpenses: write(store.addExpenses),
    updateExpense: write(store.updateExpense),
    setExpenseArchived: write(store.setExpenseArchived),
    addCategory: write(store.addCategory),
    updateCategory: write(store.updateCategory),
    deleteCategory: write(store.deleteCategory),
    setReceived: write(store.setReceived),
    addProduct: write(store.addProduct),
    updateProduct: write(store.updateProduct),
    deleteProduct: write(store.deleteProduct),
    splitModel: write(store.splitModel),
    undoSplit: write(store.undoSplit),
    mergeProducts: write(store.mergeProducts),
    dismissDuplicate: write(store.dismissDuplicate),
  };
}
