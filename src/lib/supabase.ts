import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppUser, BaseUnit, Category, DataStore, Expense, ExpenseInput, ExpenseLine, ExpenseLineInput, LedgerAuditEntry, LedgerRole, PlannedPurchase, Product, PurchaseComment, Trip } from '../types';
import { DEFAULT_CATEGORIES } from './defaults';
import { pairKey } from './duplicates';
import { TRIP_CONFLICT } from './planner';
import { reloadQueue } from './reloadQueue';

/** Убирает пробелы, переносы строк и кавычки, которые легко захватить при вставке значения в панель хостинга. */
const clean = (v: unknown) =>
  typeof v === 'string'
    ? v
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim()
    : '';

const url = clean(import.meta.env.VITE_SUPABASE_URL).replace(/\/+$/, '');
// В ключе не бывает пробельных символов: перенос строки посреди ключа — след неудачной вставки
const key = clean(import.meta.env.VITE_SUPABASE_KEY).replace(/\s+/g, '');

/** Понятное описание ошибки в настройках; null, если всё в порядке. */
export const configError: string | null = (() => {
  if (Boolean(url) !== Boolean(key)) return 'Укажите и VITE_SUPABASE_URL, и VITE_SUPABASE_KEY для подключения к облаку.';
  if (!url || !key) return null;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) {
    return 'VITE_SUPABASE_URL должен выглядеть как https://xxxx.supabase.co — без пробелов и лишнего текста.';
  }
  if (!/^[!-~]+$/.test(key)) {
    return 'VITE_SUPABASE_KEY содержит нелатинские символы. Скопируйте ключ заново — только сам ключ, одной строкой.';
  }
  return null;
})();

/** Без ключей Supabase приложение работает в демо-режиме. */
export const cloudEnabled = Boolean(url && key);
/** Кнопка Google показывается, только когда провайдер настроен в Supabase. */
export const googleEnabled = cloudEnabled && import.meta.env.VITE_AUTH_GOOGLE === 'true';

const client: SupabaseClient | null = cloudEnabled && !configError ? createClient(url, key) : null;

export const originalBucket = client?.storage.from('invoice-originals');

export function watchAuth(cb: (user: AppUser | null) => void): () => void {
  if (!client) return () => {};
  let lastUid: string | null | undefined;
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    const u = session?.user ?? null;
    // Обновление токена не должно пересоздавать хранилище
    if (lastUid === (u?.id ?? null)) return;
    lastUid = u?.id ?? null;
    cb(
      u
        ? {
            uid: u.id,
            name: (u.user_metadata?.full_name as string | undefined) ?? u.email ?? 'Пользователь',
            email: u.email ?? '',
          }
        : null,
    );
  });
  return () => data.subscription.unsubscribe();
}

export async function signInWithGoogle(): Promise<void> {
  if (!client) throw new Error('Облако не настроено.');
  const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
  if (error) throw error;
}

/** Отправляет на почту одноразовую ссылку для входа. */
export async function signInWithEmail(email: string): Promise<void> {
  if (!client) throw new Error('Облако не настроено.');
  const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
  if (error) throw error;
}

/** Токен текущей сессии — им подписываются запросы к серверу распознавания. */
export async function getAccessToken(): Promise<string | null> {
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Вход выполнен, но почты нет в списке участников реестра. */
export class NoAccessError extends Error {
  constructor() {
    super('Этой почты нет в списке участников.');
  }
}

export interface Member {
  email: string;
  addedAt: number;
  role: LedgerRole;
}

export async function listMembers(): Promise<Member[]> {
  if (!client) return [];
  const { data, error } = await client.from('members').select('email, added_at, role').order('added_at');
  if (error) throw error;
  return data.map((r) => ({ email: r.email as string, addedAt: Date.parse(r.added_at as string), role: r.role as LedgerRole }));
}

export async function addMember(email: string): Promise<void> {
  if (!client) return;
  const { error } = await client.from('members').insert({ email: email.trim().toLowerCase() });
  if (error) throw error;
}

export async function removeMember(email: string): Promise<void> {
  if (!client) return;
  const { error, data } = await client.from('members').delete().eq('email', email).select('email').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Проверьте роль и доступ этого участника.');
}

export async function signOut(): Promise<void> {
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

/** Превращает ошибки Supabase и сети в понятные сообщения. */
export function describeError(e: unknown): string {
  const err = (e ?? {}) as { code?: string; status?: number; message?: string; name?: string };
  const msg = err.message ?? '';
  if (err.code === '42501' || err.code === 'PGRST301') return 'Нет доступа к данным. Войдите в аккаунт заново.';
  const where = `${msg} ${(e as { details?: string })?.details ?? ''}`;
  if (err.code === '23503' && where.includes('expense_items_product_id_fkey')) {
    return 'Товар используется в позициях — объедините его с другим товаром вместо удаления.';
  }
  if (err.code === '23503') return 'Направление используется в заявках. Сначала перенесите их в другое направление.';
  if (err.code === '23505' && where.includes('products_name_unique')) return 'Товар с таким названием уже есть.';
  if (err.code === '23505') return 'Такая запись уже существует.';
  if (err.code === '23514' || err.code === '22P02' || err.code === '23502') return 'Данные не прошли проверку. Проверьте заполнение полей.';
  if (err.code === 'over_email_send_rate_limit' || err.status === 429) return 'Слишком много попыток. Подождите минуту и повторите.';
  if (err.code === 'email_address_invalid' || err.code === 'validation_failed') return 'Проверьте адрес электронной почты.';
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return 'Нет связи с облаком. Проверьте подключение к интернету.';
  if (err.code === 'PGRST205' || err.code === '42P01') return 'В базе нет нужных таблиц. Примените supabase/schema.sql.';
  return msg || 'Неизвестная ошибка. Попробуйте ещё раз.';
}

interface CategoryRow {
  id: string;
  name: string;
  color: string;
  monthly_budget: number | null;
  is_default: boolean;
  created_at: string;
}

interface ExpenseRow {
  archived_at?: string | null;
  source_hash?: string;
  import_key?: string;
  vendor_inn?: string;
  id: string;
  date: string;
  amount: number;
  currency: 'RUB';
  category_id: string;
  category_name: string;
  vendor: string;
  description: string;
  document_number: string;
  source_type: Expense['sourceType'];
  source_file_name: string;
  ai_confidence: Expense['aiConfidence'];
  is_purchase: boolean;
  received_at: string | null;
  received_by_email: string;
  created_at: string;
  updated_at: string;
}

interface ProductRow {
  id: string;
  name: string;
  unit: BaseUnit;
  aliases: string[];
  created_at: string;
}

interface LineRow {
  meta?: ExpenseLine['meta'];
  id: string;
  expense_id: string;
  position: number;
  raw_name: string;
  product_id: string | null;
  doc_quantity: number | string | null;
  doc_unit: string;
  base_quantity: number | string | null;
  line_total: number | string;
}

const toProduct = (r: ProductRow): Product => ({
  id: r.id,
  name: r.name,
  unit: r.unit,
  aliases: r.aliases ?? [],
  createdAt: Date.parse(r.created_at),
});

const numOrNull = (v: number | string | null) => (v === null ? null : Number(v));

const toLine = (r: LineRow): ExpenseLine => ({
  id: r.id,
  expenseId: r.expense_id,
  position: r.position,
  rawName: r.raw_name,
  meta: r.meta,
  productId: r.product_id,
  docQuantity: numOrNull(r.doc_quantity),
  docUnit: r.doc_unit,
  baseQuantity: numOrNull(r.base_quantity),
  lineTotal: Number(r.line_total),
});

const toLineRow = (l: ExpenseLineInput, position: number) => ({
  position,
  id: l.id,
  raw_name: l.rawName,
  meta: l.meta ?? {},
  product_id: l.productId,
  doc_quantity: l.docQuantity,
  doc_unit: l.docUnit,
  base_quantity: l.baseQuantity,
  line_total: l.lineTotal,
});

const toCategory = (r: CategoryRow): Category => ({
  id: r.id,
  name: r.name,
  color: r.color,
  monthlyBudget: r.monthly_budget === null ? null : Number(r.monthly_budget),
  isDefault: r.is_default,
  createdAt: Date.parse(r.created_at),
});

const toExpense = (r: ExpenseRow): Expense => ({
  id: r.id,
  date: r.date,
  amount: Number(r.amount),
  currency: r.currency,
  categoryId: r.category_id,
  categoryName: r.category_name,
  vendor: r.vendor,
  vendorInn: r.vendor_inn ?? '',
  description: r.description,
  documentNumber: r.document_number,
  sourceType: r.source_type,
  sourceFileName: r.source_file_name,
  sourceHash: r.source_hash,
  importKey: r.import_key,
  aiConfidence: r.ai_confidence,
  isPurchase: r.is_purchase,
  receivedAt: r.received_at ? Date.parse(r.received_at) : null,
  receivedByEmail: r.received_by_email,
  createdAt: Date.parse(r.created_at),
  updatedAt: Date.parse(r.updated_at),
  version: r.updated_at,
  archivedAt: r.archived_at ? Date.parse(r.archived_at) : undefined,
});

const EXPENSE_COLUMNS: Record<Exclude<keyof ExpenseInput, 'lines'>, string> = {
  date: 'date',
  amount: 'amount',
  currency: 'currency',
  categoryId: 'category_id',
  categoryName: 'category_name',
  vendor: 'vendor',
  vendorInn: 'vendor_inn',
  description: 'description',
  documentNumber: 'document_number',
  sourceType: 'source_type',
  sourceFileName: 'source_file_name',
  sourceHash: 'source_hash',
  importKey: 'import_key',
  aiConfidence: 'ai_confidence',
  isPurchase: 'is_purchase',
};

const toExpenseRow = ({ lines: _lines, ...e }: Partial<ExpenseInput>) =>
  Object.fromEntries(Object.entries(e).map(([k, v]) => [EXPENSE_COLUMNS[k as Exclude<keyof ExpenseInput, 'lines'>], v]));

interface PlannedPurchaseRow {
  id: string;
  title: string;
  ordered: boolean;
  purchase_group: string;
  tags: string[];
  due_date: string | null;
}

const toPlannedPurchase = (row: PlannedPurchaseRow): PlannedPurchase => ({
  id: row.id,
  title: row.title,
  ordered: row.ordered,
  group: row.purchase_group ?? '',
  tags: row.tags ?? [],
  dueDate: row.due_date ?? null,
});

const toPlannedPurchaseRow = ({ group, dueDate, ...rest }: Partial<Omit<PlannedPurchase, 'id'>>) => ({
  ...rest,
  ...(group !== undefined ? { purchase_group: group } : {}),
  ...(dueDate !== undefined ? { due_date: dueDate } : {}),
});

interface PurchaseCommentRow {
  id: string;
  purchase_id: string;
  body: string;
  author_email: string;
  created_at: string;
}

const toPurchaseComment = (row: PurchaseCommentRow): PurchaseComment => ({
  id: row.id,
  purchaseId: row.purchase_id,
  body: row.body,
  author: row.author_email,
  createdAt: Date.parse(row.created_at),
});

const PAGE = 1000;

interface Feed<T> {
  subscribe(cb: (items: T) => void, onError: (e: unknown) => void): () => void;
  reload(): Promise<void>;
  schedule(): void;
}

/** Хранилище Supabase: один общий реестр, доступ — участникам из таблицы members (политики RLS в supabase/schema.sql). */
export function createCloudStore(uid: string, email: string): DataStore {
  if (!client) throw new Error('Облако не настроено.');
  const sb = client;
  let channel: ReturnType<SupabaseClient['channel']> | null = null;
  const feeds: Array<{ table: string; feed: Feed<unknown>; size: () => number }> = [];

  /** Загружает таблицу целиком (постранично) и раздаёт результат подписчикам; изменения с других устройств — через realtime. */
  function tableFeed<R, T>(table: string, order: string[], map: (rows: R[]) => T): Feed<T> {
    const subs = new Set<{ cb: (v: T) => void; onError: (e: unknown) => void }>();
    const queue = reloadQueue(async (signal) => {
      if (!subs.size) return;
      try {
        const rows: R[] = [];
        for (let from = 0; ; from += PAGE) {
          let q = table === 'expense_items'
            ? sb.from(table).select('*, expenses!inner(archived_at)').is('expenses.archived_at', null)
            : sb.from(table).select('*');
          if (table === 'expenses') q = q.is('archived_at', null);
          for (const col of order) q = q.order(col);
          const { data, error } = await q.range(from, from + PAGE - 1).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
          if (signal.aborted) return;
          if (error) throw error;
          rows.push(...(data as R[]));
          if (data.length < PAGE) break;
        }
        const value = map(rows);
        subs.forEach((s) => s.cb(value));
      } catch (error) {
        if (!signal.aborted) subs.forEach((s) => s.onError(error));
      }
    });
    const feed: Feed<T> = {
      reload: queue.reload,
      schedule: queue.schedule,
      subscribe(cb, onError) {
        const sub = { cb, onError };
        subs.add(sub);
        ensureChannel();
        void queue.reload();
        return () => {
          subs.delete(sub);
          if (!subs.size) queue.cancel();
          releaseChannel();
        };
      },
    };
    feeds.push({ table, feed: feed as Feed<unknown>, size: () => subs.size });
    return feed;
  }

  const ensureChannel = () => {
    if (channel) return;
    let ch = sb.channel(`ledger-${uid}`);
    for (const f of feeds) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: f.table }, f.feed.schedule);
    }
    channel = ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') for (const f of feeds) if (f.size()) f.feed.schedule();
    });
  };
  const releaseChannel = () => {
    if (channel && feeds.every((f) => f.size() === 0)) {
      void sb.removeChannel(channel);
      channel = null;
    }
  };

  const categoriesFeed = tableFeed<CategoryRow, Category[]>('categories', ['created_at'], (rows) => rows.map(toCategory));
  const expensesFeed = tableFeed<ExpenseRow, Expense[]>('expenses', ['created_at', 'id'], (rows) => rows.map(toExpense));
  const dismissalsFeed = tableFeed<{ expense_a: string; expense_b: string }, Set<string>>(
    'duplicate_dismissals',
    ['expense_a', 'expense_b'],
    (rows) => new Set(rows.map((r) => pairKey(r.expense_a, r.expense_b))),
  );
  const productsFeed = tableFeed<ProductRow, Product[]>('products', ['name'], (rows) => rows.map(toProduct));
  const linesFeed = tableFeed<LineRow, ExpenseLine[]>('expense_items', ['expense_id', 'position', 'id'], (rows) => rows.map(toLine));
  const plannedPurchasesFeed = tableFeed<PlannedPurchaseRow, PlannedPurchase[]>('planned_purchases', ['created_at', 'id'], (rows) =>
    rows.reverse().map(toPlannedPurchase),
  );
  const tripsFeed = tableFeed<Trip, Trip[]>('pickup_trips', ['created_at', 'id'], (rows) => rows.reverse());
  const loadCategories = categoriesFeed.reload;
  const loadExpenses = expensesFeed.reload;

  const check = <T extends { error: unknown }>(res: T): T => {
    if (res.error) throw res.error;
    return res;
  };

  return {
    async init() {
      // Не участник видит пустой список members — политики RLS не отдают ему ни одной строки
      const membership = await sb.from('members').select('role').eq('email', email.toLowerCase())
        .abortSignal(AbortSignal.timeout(12_000)).maybeSingle();
      if (membership.error) throw membership.error;
      if (!membership.data) throw new NoAccessError();
      const role: LedgerRole = membership.data.role === 'owner' ? 'owner' : 'member';
      // Фиксированные id + ignoreDuplicates: повторный вход и вход с двух устройств не создают дубликаты
      const { count, error } = await sb.from('categories').select('id', { count: 'exact', head: true }).abortSignal(AbortSignal.timeout(12_000));
      if (error) throw error;
      if (count) return role;
      check(
        await sb.from('categories').upsert(
          DEFAULT_CATEGORIES.map((c, i) => ({
            id: c.id,
            name: c.name,
            color: c.color,
            is_default: true,
            created_at: new Date(Date.now() + i).toISOString(),
          })),
          { onConflict: 'id', ignoreDuplicates: true },
        ).abortSignal(AbortSignal.timeout(12_000)),
      );
      return role;
    },
    subscribeCategories: categoriesFeed.subscribe,
    subscribeExpenses: expensesFeed.subscribe,
    subscribeDismissals: dismissalsFeed.subscribe,
    subscribeProducts: productsFeed.subscribe,
    subscribeLines: linesFeed.subscribe,
    subscribePlannedPurchases: plannedPurchasesFeed.subscribe,
    subscribeTrips: tripsFeed.subscribe,
    async addPlannedPurchase(input) {
      check(await sb.from('planned_purchases').insert(toPlannedPurchaseRow(input)));
      await plannedPurchasesFeed.reload();
    },
    async updatePlannedPurchase(id, patch) {
      check(await sb.from('planned_purchases').update(toPlannedPurchaseRow(patch)).eq('id', id).select('id').single());
      await plannedPurchasesFeed.reload();
    },
    async deletePlannedPurchase(id) {
      check(await sb.from('planned_purchases').delete().eq('id', id));
      await plannedPurchasesFeed.reload();
    },
    subscribePurchaseComments(purchaseId, cb, onError) {
      let active = true;
      let request = 0;
      const reload = async () => {
        const current = ++request;
        const comments: PurchaseComment[] = [];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await sb
            .from('planned_purchase_comments')
            .select('*')
            .eq('purchase_id', purchaseId)
            .order('created_at')
            .order('id')
            .range(from, from + PAGE - 1);
          if (!active || current !== request) return;
          if (error) return onError(error);
          comments.push(...(data as PurchaseCommentRow[]).map(toPurchaseComment));
          if (data.length < PAGE) break;
        }
        cb(comments);
      };
      const commentsChannel = sb
        .channel(`purchase-comments-${uid}-${purchaseId}-${crypto.randomUUID()}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'planned_purchase_comments',
            filter: `purchase_id=eq.${purchaseId}`,
          },
          () => void reload(),
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') void reload();
        });
      void reload();
      return () => {
        active = false;
        void sb.removeChannel(commentsChannel);
      };
    },
    async addPurchaseComment(purchaseId, body) {
      const { data } = check(await sb.from('planned_purchase_comments').insert({ purchase_id: purchaseId, body }).select('*').single());
      return toPurchaseComment(data as PurchaseCommentRow);
    },
    async saveTrip(input, existing) {
      if (existing) {
        const { data } = check(
          await sb
            .from('pickup_trips')
            .update({ ...input, revision: crypto.randomUUID() })
            .eq('id', existing.id)
            .eq('revision', existing.revision)
            .select('id')
            .maybeSingle(),
        );
        if (!data) {
          await tripsFeed.reload();
          throw new Error(TRIP_CONFLICT);
        }
      } else {
        check(await sb.from('pickup_trips').insert(input));
      }
      await tripsFeed.reload();
    },
    async deleteTrip(trip) {
      const { data } = check(await sb.from('pickup_trips').delete().eq('id', trip.id).eq('revision', trip.revision).select('id').maybeSingle());
      await tripsFeed.reload();
      if (!data) throw new Error(TRIP_CONFLICT);
    },
    async addExpenses(items, newProducts = []) {
      check(await sb.rpc('save_invoice_batch', {
        items: items.map((it) => ({ ...toExpenseRow(it), lines: it.lines?.map(toLineRow) ?? [] })),
        new_products: newProducts,
      }));
      await Promise.all([linesFeed.reload(), loadExpenses(), productsFeed.reload()]);
    },
    async updateExpense(id, patch, edit) {
      if (patch.lines !== undefined) {
        check(
          await sb.rpc('save_invoice_edit', {
            doc: id,
            header: toExpenseRow(patch),
            items: patch.lines.map(toLineRow),
            expected: (edit?.expectedLines ?? []).map((l) => ({ ...toLineRow(l, l.position), meta: l.meta ?? {} })),
            expected_updated_at: edit?.expectedVersion ?? null,
            new_products: edit?.newProducts ?? [],
          }),
        );
        await Promise.all([linesFeed.reload(), productsFeed.reload()]);
      } else {
        let query = sb.from('expenses').update(toExpenseRow(patch)).eq('id', id).is('archived_at', null);
        if (edit?.expectedVersion) query = query.eq('updated_at', edit.expectedVersion);
        const { data } = check(await query.select('id').maybeSingle());
        if (!data) throw new Error('Документ изменён другим участником. Откройте его заново.');
      }
      await loadExpenses();
    },
    async setExpenseArchived(id, archived) {
      check(await sb.rpc('set_invoice_archived', { doc: id, archived }));
      await Promise.all([loadExpenses(), linesFeed.reload()]);
    },
    async listArchivedExpenses(page = 0) {
      const { data } = check(await sb.from('expenses').select('*').not('archived_at', 'is', null)
        .order('archived_at', { ascending: false }).order('id').range(page * 25, page * 25 + 24));
      return ((data ?? []) as ExpenseRow[]).map(toExpense);
    },
    async listLedgerAudit() {
      const { data } = check(await sb.from('ledger_audit').select('*').order('id', { ascending: false }).limit(30));
      return (data ?? []) as LedgerAuditEntry[];
    },
    async hasOriginalReference(hash) {
      const { data } = check(await sb.from('expenses').select('id').eq('source_hash', hash).limit(1));
      return !!data?.length;
    },
    async addCategory(data) {
      check(
        await sb.from('categories').insert({
          id: crypto.randomUUID(),
          name: data.name,
          color: data.color,
          monthly_budget: data.monthlyBudget,
        }),
      );
      await loadCategories();
    },
    async updateCategory(id, patch) {
      const row: Record<string, unknown> = {};
      if (patch.name !== undefined) row.name = patch.name;
      if (patch.color !== undefined) row.color = patch.color;
      if (patch.monthlyBudget !== undefined) row.monthly_budget = patch.monthlyBudget;
      check(await sb.from('categories').update(row).eq('id', id));
      await Promise.all([loadCategories(), ...(patch.name === undefined ? [] : [loadExpenses()])]);
    },
    async deleteCategory(id) {
      check(await sb.from('categories').delete().eq('id', id));
      await loadCategories();
    },
    async setReceived(id, received) {
      const { data } = await sb.auth.getSession();
      check(
        await sb
          .from('expenses')
          .update(
            received
              ? { received_at: new Date().toISOString(), received_by_email: data.session?.user.email ?? '' }
              : { received_at: null, received_by_email: '' },
          )
          .eq('id', id),
      );
      await loadExpenses();
    },
    async addProduct(p) {
      const { data } = check(
        await sb
          .from('products')
          .insert({ name: p.name.trim(), unit: p.unit, aliases: p.aliases ?? [] })
          .select('*')
          .single(),
      );
      await productsFeed.reload();
      return toProduct(data as ProductRow);
    },
    async updateProduct(id, patch) {
      check(
        await sb
          .from('products')
          .update({ ...patch, ...(patch.name !== undefined ? { name: patch.name.trim() } : {}) })
          .eq('id', id),
      );
      await productsFeed.reload();
    },
    async deleteProduct(id) {
      check(await sb.from('products').delete().eq('id', id));
      await productsFeed.reload();
    },
    async splitModel(request) {
      check(await sb.rpc('split_model', request));
      await Promise.all([productsFeed.reload(), linesFeed.reload()]);
    },
    async undoSplit(op) {
      check(await sb.rpc('undo_model_split', { op }));
      await Promise.all([productsFeed.reload(), linesFeed.reload()]);
    },
    async modelMoves(model) {
      return check(await sb.rpc('model_moves_for', { model })).data ?? [];
    },
    async mergeProducts(fromId, intoId) {
      check(await sb.rpc('merge_products', { from_id: fromId, into_id: intoId }));
      await Promise.all([productsFeed.reload(), linesFeed.reload()]);
    },
    async dismissDuplicate(a, b) {
      const [expense_a, expense_b] = a < b ? [a, b] : [b, a];
      check(await sb.from('duplicate_dismissals').upsert({ expense_a, expense_b }, { ignoreDuplicates: true }));
      await dismissalsFeed.reload();
    },
  };
}
