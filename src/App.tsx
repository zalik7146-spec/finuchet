import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type SVGProps } from 'react';
import type { AppUser, Category, DataStore, Draft, DraftLine, Expense, ExpenseInput, ExpenseLine, Filter, Product } from './types';
import { NoAccessError, cloudEnabled, configError, createCloudStore, describeError, getAccessToken, signOut, watchAuth } from './lib/supabase';
import { createLocalStore } from './lib/localStore';
import { emptyDraft, extractExpenses, newKey } from './lib/extract';
import { applyFilter, awaitingReceipt, periodLabel, periodRange, previousPeriod, recentFirst, sumAmounts } from './lib/filters';
import { amountToInput, isValidIsoDate, parseAmount } from './lib/format';
import { Capture } from './components/Capture';
import { Categories } from './components/Categories';
import { Dashboard } from './components/Dashboard';
import { PriceReport } from './components/PriceReport';
import { PriceImpactReport } from './components/PriceImpactReport';
import { IconCalendar, IconCategories, IconLogout, IconMembers, IconOverview, IconPurchases, IconTrendUp, Logo } from './components/icons';
import { Duplicates } from './components/Duplicates';
import { findDuplicatePairs } from './lib/duplicates';
import { parseQuantity, quantityToInput, lineToDraft, linesForSave, lineUnitPrice, newProductsToCreate } from './lib/draftLines';
import { priceImpacts, priceInsight, pricePoints, productSummaries } from './lib/prices';
import { positionHistories } from './lib/positionHistory';
import { invoicePriceReport } from './lib/invoicePrices';
import { matchModelAndQuantity, comparisonIssue, conflictingModels, conflictingProductIds } from './lib/modelIdentity';
import { reconcileDocuments } from './lib/reconciliation';
import { fileDigest, saveOriginal } from './lib/originals';
import { ProductCard } from './components/ProductCard';
import { Products } from './components/Products';
import { ExpenseView } from './components/ExpenseView';
import { PriceHint } from './components/PriceHint';
import { FilterBar } from './components/FilterBar';
import { Login } from './components/Login';
import { Members } from './components/Members';
import { Purchases } from './components/Purchases';
import { Planner } from './components/Planner';
import { Registry } from './components/Registry';
import { ReviewDialog, ReviewSkeleton } from './components/ReviewDialog';
import { Confirm, Toasts, type Toast } from './components/ui';

type View = 'dashboard' | 'prices' | 'purchases' | 'planner' | 'categories' | 'members';
const VIEWS: { id: View; label: string; Icon: (p: SVGProps<SVGSVGElement>) => ReactElement }[] = [
  { id: 'dashboard', label: 'Обзор', Icon: IconOverview },
  { id: 'purchases', label: 'Документы и закупки', Icon: IconPurchases },
  { id: 'prices', label: 'Динамика цен', Icon: IconTrendUp },
  { id: 'planner', label: 'Планирование', Icon: IconCalendar },
  { id: 'categories', label: 'Направления', Icon: IconCategories },
  ...(cloudEnabled ? [{ id: 'members' as const, label: 'Участники', Icon: IconMembers }] : []),
];

const PURCHASE_TABS = [
  ['registry', 'Все документы'],
  ['awaiting', 'Ожидают получения'],
  ['products', 'Товары'],
] as const;

const DEMO_USER: AppUser = { uid: 'demo', name: 'Демо-режим', email: 'данные хранятся в этом браузере' };

type Review = { state: 'loading'; source: string; token: number } | { state: 'ready'; mode: 'new' | 'edit'; drafts: Draft[]; sourceFile?: File };

export default function App() {
  const [user, setUser] = useState<AppUser | null>(cloudEnabled ? null : DEMO_USER);
  const [authReady, setAuthReady] = useState(!cloudEnabled);
  const [categories, setCategories] = useState<Category[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [dismissals, setDismissals] = useState<Set<string>>(new Set());
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<ExpenseLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [noAccess, setNoAccess] = useState(false);
  const [view, setView] = useState<View>('dashboard');
  const [pricesView, setPricesView] = useState<'impact' | 'history'>('history');
  const [navOpen, setNavOpen] = useState(false);
  const [menuHidden, setMenuHidden] = useState(() => {
    try {
      return localStorage.getItem('finuchet-menu-hidden') === 'true';
    } catch {
      return false;
    }
  });
  const toggleDesktopMenu = () => {
    setMenuHidden(!menuHidden);
    try {
      localStorage.setItem('finuchet-menu-hidden', String(!menuHidden));
    } catch {
      /* настройка действует в этой вкладке */
    }
  };
  const [filter, setFilter] = useState<Filter>({ preset: 'thisMonth', from: '', to: '', categoryIds: [], search: '' });
  const [review, setReview] = useState<Review | null>(null);
  const [toDelete, setToDelete] = useState<Expense | null>(null);
  const [catToDelete, setCatToDelete] = useState<Category | null>(null);
  const [exporting, setExporting] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const extractToken = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const notify = useCallback(
    (kind: Toast['kind'], text: string) => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t.slice(-3), { id, kind, text }]);
      setTimeout(() => dismiss(id), kind === 'error' ? 8000 : 3500);
    },
    [dismiss],
  );
  const fail = useCallback((e: unknown) => notify('error', describeError(e)), [notify]);

  useEffect(() => {
    if (!cloudEnabled) return;
    return watchAuth((u) => {
      setUser(u);
      setAuthReady(true);
    });
  }, []);

  const store: DataStore | null = useMemo(() => (user ? (cloudEnabled ? createCloudStore(user.uid) : createLocalStore()) : null), [user]);

  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    let unsubs: Array<() => void> = [];
    setLoading(true);
    setNoAccess(false);
    setCategories([]);
    setDismissals(new Set());
    setProducts([]);
    setLines([]);
    setExpenses([]);
    store
      .init()
      .then(
        () => true,
        (e) => {
          if (cancelled) return false;
          if (e instanceof NoAccessError) setNoAccess(true);
          else fail(e);
          return !(e instanceof NoAccessError);
        },
      )
      .then((proceed) => {
        if (cancelled || !proceed) return;
        unsubs = [
          store.subscribeDismissals(setDismissals, fail),
          store.subscribeProducts(setProducts, fail),
          store.subscribeLines(setLines, fail),
          store.subscribeCategories(
            (c) => setCategories([...c].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name, 'ru'))),
            fail,
          ),
          store.subscribeExpenses(
            (e) => {
              setExpenses(e);
              setLoading(false);
            },
            (e) => {
              setLoading(false);
              fail(e);
            },
          ),
        ];
      });
    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [store, fail]);

  // Единый срез: от него работают KPI, графики, таблица и экспорт в Excel
  const filteredExpenses = useMemo(() => applyFilter(expenses, filter), [expenses, filter]);
  const duplicatePairs = useMemo(() => findDuplicatePairs(expenses, dismissals), [expenses, dismissals]);
  const reconciliations = useMemo(() => reconcileDocuments(expenses, lines), [expenses, lines]);
  const reconciledLines = useMemo(
    () => lines.filter((line) => reconciliations.get(line.expenseId)?.status === 'exact'),
    [lines, reconciliations],
  );
  const eligible = useMemo(() => {
    const catalog = new Map(products.map((p) => [p.id, p]));
    const conflicts = conflictingProductIds(lines, products);
    return reconciledLines.filter((l) => !comparisonIssue(l, catalog.get(l.productId ?? ''), conflicts));
  }, [lines, products, reconciledLines]);
  const points = useMemo(() => pricePoints(eligible, expenses), [eligible, expenses]);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [purchasesTab, setPurchasesTab] = useState<(typeof PURCHASE_TABS)[number][0]>('registry');
  const scopedExpenses = useMemo(() => applyFilter(expenses, { ...filter, preset: 'all' }), [expenses, filter]);
  const scopedPoints = useMemo(() => {
    const ids = new Set(scopedExpenses.map((e) => e.id));
    return points.filter((p) => ids.has(p.expenseId));
  }, [points, scopedExpenses]);
  const currentIds = useMemo(() => new Set(filteredExpenses.map((expense) => expense.id)), [filteredExpenses]);
  const impacts = useMemo(() => priceImpacts(points, products, currentIds), [points, products, currentIds]);
  const histories = useMemo(() => positionHistories(reconciledLines, expenses, products), [reconciledLines, expenses, products]);
  const invoicePrices = useMemo(
    () => invoicePriceReport(reconciledLines, expenses, currentIds),
    [reconciledLines, expenses, currentIds],
  );
  const [openProductId, setOpenProductId] = useState<string | null>(null);
  const openProduct = openProductId ? products.find((p) => p.id === openProductId) : undefined;
  const previousTotal = useMemo(() => {
    const prev = previousPeriod(filter);
    if (!prev) return null;
    // Тот же фильтр по направлениям и поиску, но за предыдущий период
    return sumAmounts(applyFilter(expenses, { ...filter, preset: 'custom', from: prev.from, to: prev.to }));
  }, [expenses, filter]);
  const awaitingTotals = useMemo(() => {
    const list = awaitingReceipt(expenses);
    return { count: list.length, total: sumAmounts(list.map((w) => w.expense)) };
  }, [expenses]);
  const summaries = useMemo(() => {
    const { from, to } = periodRange(filter);
    return productSummaries(products, scopedPoints, lines, scopedExpenses, from, to, points);
  }, [products, scopedPoints, lines, scopedExpenses, filter, points]);
  const viewing = viewingId ? expenses.find((e) => e.id === viewingId) : undefined;

  /** «В прошлый раз дешевле»: сравнение строки черновика с прошлыми закупками того же товара. */
  const lineInsight = (draft: Draft, line: DraftLine) => {
    const product = line.productId ? products.find((p) => p.id === line.productId) : undefined;
    if (!product || line.notGoods || !isValidIsoDate(draft.date)) return null;
    if (!line.meta?.vat || !line.meta.freight || !line.meta.finalTotal) return null;
    if (
      comparisonIssue(
        {
          id: line.key,
          expenseId: '',
          position: 0,
          rawName: line.rawName,
          productId: line.productId,
          docUnit: line.docUnit,
          docQuantity: parseQuantity(line.docQuantity),
          baseQuantity: parseQuantity(line.baseQuantity),
          lineTotal: parseAmount(line.lineTotal),
          meta: line.meta,
        },
        product,
      )
    )
      return null;
    const comparable = points.filter((p) => p.basis === [line.meta?.vat, line.meta?.freight].join('/'));
    const price = lineUnitPrice(line);
    return price === null ? null : { product, insight: priceInsight(product.id, price, draft.date, comparable, draft.id) };
  };
  const renderLineHint = (draft: Draft, line: DraftLine) => {
    const r = lineInsight(draft, line);
    return r ? <PriceHint insight={r.insight} unit={r.product.unit} onOpen={setViewingId} /> : null;
  };
  const countPriceRises = (draft: Draft, list: DraftLine[]) => list.filter((l) => (lineInsight(draft, l)?.insight.deltaPct ?? 0) > 0).length;

  const run = async (action: () => Promise<void>, okText?: string) => {
    try {
      await action();
      if (okText) notify('ok', okText);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };

  const recognize = async (input: { file?: File; text?: string }) => {
    const token = ++extractToken.current;
    setReview({ state: 'loading', source: input.file?.name ?? 'текстовая заметка', token });
    try {
      const drafts = await extractExpenses(input, categories, products, await getAccessToken());
      if (extractToken.current !== token) return false; // пользователь закрыл окно
      const hash = input.file ? await fileDigest(input.file) : undefined;
      if (extractToken.current !== token) return false;
      for (const [index, draft] of drafts.entries()) {
        draft.sourceHash = hash;
        draft.importKey = hash ? hash + '-' + index : undefined;
        for (const line of draft.lines) {
          if (line.notGoods) continue;
          const match = matchModelAndQuantity(line, draft.vendor, draft.vendorInn, products, lines, expenses);
          const suggestion = products.find((p) => p.id === line.productId);
          line.candidate = suggestion && !conflictingModels([line.rawName, suggestion.name, ...suggestion.aliases]) ? suggestion.name : undefined;
          line.productId = match?.product.id ?? null;
          if (match) line.baseQuantity = quantityToInput(match.quantity);
          line.meta = { ...line.meta, confirmed: !!match, factor: match?.factor };
          line.newProduct = undefined;
        }
      }
      setReview({ state: 'ready', mode: 'new', drafts, sourceFile: input.file });
      return true;
    } catch (e) {
      if (extractToken.current !== token) return false;
      setReview(null);
      fail(e);
      return false;
    }
  };

  const closeReview = useCallback(() => {
    extractToken.current++;
    setReview(null);
  }, []);

  const toInput = (d: Draft, idByName: Map<string, string>): ExpenseInput => ({
    date: d.date,
    amount: parseAmount(d.amount),
    currency: 'RUB',
    categoryId: d.categoryId,
    categoryName: categories.find((c) => c.id === d.categoryId)?.name ?? '',
    vendor: d.vendor.trim(),
    vendorInn: d.vendorInn?.trim(),
    description: d.description.trim(),
    documentNumber: d.documentNumber.trim(),
    sourceType: d.sourceType,
    sourceFileName: d.sourceFileName,
    sourceHash: d.sourceHash,
    importKey: d.importKey,
    aiConfidence: d.aiConfidence,
    isPurchase: d.isPurchase,
    lines: linesForSave(d, idByName),
  });

  /** Сохранение пакета: сначала новые товары справочника, затем расходы с позициями, затем новые названия в алиасы товаров. */
  const persistDrafts = async (drafts: Draft[]) => {
    if (!store) return;
    const hash = drafts.find((d) => d.sourceHash)?.sourceHash;
    if (hash && review?.state === 'ready' && review.sourceFile) await saveOriginal(hash, review.sourceFile);
    const idByName = new Map(products.map((p) => [p.name.trim().toLowerCase(), p.id]));
    for (const np of newProductsToCreate(
      drafts.map((d) => d.lines),
      products,
    )) {
      const created = await store.addProduct(np);
      idByName.set(created.name.trim().toLowerCase(), created.id);
    }
    const inputs = drafts.map((d) => toInput(d, idByName));
    const editing = drafts.length === 1 && drafts[0].id;
    if (editing) await store.updateExpense(drafts[0].id!, inputs[0], drafts[0].savedLines);
    else await store.addExpenses(inputs);
  };

  const saveDrafts = async (drafts: Draft[]) => {
    const editing = drafts.length === 1 && drafts[0].id;
    const ok = await run(
      () => persistDrafts(drafts),
      editing ? 'Изменения сохранены.' : drafts.length === 1 ? 'Расход сохранён в базу.' : `Сохранено расходов: ${drafts.length}.`,
    );
    if (ok) setReview(null);
  };

  const openExpense = (e: Expense) =>
    setReview({
      state: 'ready',
      mode: 'edit',
      drafts: [
        {
          key: newKey(),
          id: e.id,
          date: e.date,
          amount: amountToInput(e.amount),
          vendor: e.vendor,
          vendorInn: e.vendorInn,
          description: e.description,
          documentNumber: e.documentNumber,
          categoryId: e.categoryId,
          sourceType: e.sourceType,
          sourceFileName: e.sourceFileName,
          sourceHash: e.sourceHash,
          importKey: e.importKey,
          aiConfidence: e.aiConfidence,
          isPurchase: e.isPurchase,
          purchaseTouched: true,
          savedLines: lines.filter((l) => l.expenseId === e.id),
          lines: lines
            .filter((l) => l.expenseId === e.id)
            .sort((a, b) => a.position - b.position)
            .map(lineToDraft),
        },
      ],
    });

  const changeCategory = (e: Expense, categoryId: string) => {
    const cat = categories.find((c) => c.id === categoryId);
    if (!cat || !store) return;
    run(() => store.updateExpense(e.id, { categoryId: cat.id, categoryName: cat.name }), `Направление изменено: ${cat.name}.`);
  };

  const toggleReceived = (id: string, received: boolean) => {
    if (store) run(() => store.setReceived(id, received), received ? 'Отмечено: получено.' : 'Отметка о получении снята.');
  };

  const toggleCategory = (id: string) =>
    setFilter((f) => ({ ...f, categoryIds: f.categoryIds.includes(id) ? f.categoryIds.filter((x) => x !== id) : [...f.categoryIds, id] }));

  const saveCategory = async (data: { id?: string; name: string; color: string; monthlyBudget: number | null }) => {
    if (!store) return false;
    const { id, ...rest } = data;
    return run(() => (id ? store.updateCategory(id, rest) : store.addCategory(rest)), id ? 'Направление обновлено.' : 'Направление добавлено.');
  };

  const requestDeleteCategory = (c: Category) => {
    const used = expenses.filter((e) => e.categoryId === c.id).length;
    if (used > 0) return notify('error', `В направлении «${c.name}» ${used} заяв. Сначала перенесите их в другое направление.`);
    if (categories.length <= 1) return notify('error', 'Нельзя удалить последнее направление.');
    setCatToDelete(c);
  };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const { downloadExcel, downloadPriceHistory } = await import('./lib/excel');
      if (view === 'prices' && pricesView === 'history') {
        await downloadPriceHistory(histories);
        notify('ok', 'История цен выгружена.');
        return;
      }
      await downloadExcel(filteredExpenses, categories, filter, lines, products, impacts, invoicePrices);
      notify('ok', `Отчёт сформирован: ${filteredExpenses.length} заяв. за период «${periodLabel(filter)}».`);
    } catch (e) {
      console.error(e);
      notify('error', 'Не удалось сформировать Excel-файл.');
    } finally {
      setExporting(false);
    }
  };

  if (configError) {
    return (
      <main className="flex min-h-full items-center justify-center p-6">
        <div className="card w-full max-w-md p-8" role="alert">
          <div className="text-lg font-bold">ФинУчет ИИ</div>
          <h1 className="mt-6 text-xl font-bold">Ошибка в настройках подключения</h1>
          <p className="mt-3 text-sm text-slate-600">{configError}</p>
          <p className="mt-3 text-sm text-slate-500">Исправьте значение в переменных окружения и пересоберите приложение.</p>
        </div>
      </main>
    );
  }
  if (!authReady) {
    return (
      <div className="flex min-h-full items-center justify-center">
        <div className="skeleton h-10 w-56" aria-label="Загрузка" />
      </div>
    );
  }
  if (!user) return <Login />;
  if (noAccess) {
    return (
      <main className="flex min-h-full items-center justify-center p-6">
        <div className="card w-full max-w-sm p-8">
          <div className="text-lg font-bold">ФинУчет ИИ</div>
          <h1 className="mt-6 text-xl font-bold">Нет доступа к реестру</h1>
          <p className="mt-3 text-sm text-slate-500">
            Вы вошли как <span className="font-semibold text-ink">{user.email}</span>, но этой почты нет в списке участников. Попросите коллегу
            добавить её в разделе «Участники».
          </p>
          <button className="btn mt-6 w-full" onClick={() => signOut().catch(fail)}>
            Выйти и войти под другой почтой
          </button>
        </div>
      </main>
    );
  }

  const openPurchases = (tab: (typeof PURCHASE_TABS)[number][0]) => {
    setPurchasesTab(tab);
    setView('purchases');
    window.scrollTo(0, 0);
  };
  const openPrices = () => {
    setPricesView('impact');
    setView('prices');
    window.scrollTo(0, 0);
  };
  const title = VIEWS.find((v) => v.id === view)!.label;
  const historyExport = view === 'prices' && pricesView === 'history';
  const isEmpty = !loading && expenses.length === 0;
  const busy = review?.state === 'loading';
  const capture = (
    <Capture
      busy={busy || !categories.length}
      onFile={(file) => recognize({ file })}
      onText={(text) => recognize({ text })}
      onManual={() => setReview({ state: 'ready', mode: 'new', drafts: [emptyDraft(categories[0]?.id ?? '')] })}
      onInvalid={(m) => notify('error', m)}
    />
  );
  const registryProps = {
    categories,
    loading,
    onChangeCategory: changeCategory,
    onOpen: openExpense,
    onDelete: setToDelete,
  };

  return (
    <div className="flex min-h-full">
      {navOpen && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setNavOpen(false)} />}
      <aside
        id="site-menu"
        className={`fixed inset-y-0 left-0 z-30 w-[208px] flex-col border-r border-line bg-white ${navOpen ? 'flex' : 'hidden'} ${menuHidden ? 'lg:hidden' : 'lg:flex'}`}
      >
        <div className="flex h-14 items-center gap-2.5 border-b border-line px-4">
          <Logo />
          <span className="text-[15px] font-bold tracking-tight">ФинУчет ИИ</span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 p-2.5" aria-label="Разделы">
          {VIEWS.map(({ id, label, Icon }) => {
            const active = view === id;
            const badge = id === 'purchases' ? awaitingTotals.count : 0;
            return (
              <button
                key={id}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setView(id);
                  setNavOpen(false);
                  window.scrollTo(0, 0);
                }}
                className={`flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm leading-4 font-semibold ${active ? 'bg-slate-100 text-ink' : 'text-slate-600 hover:bg-slate-50 hover:text-ink'}`}
              >
                <Icon className={active ? 'text-accent' : 'text-slate-400'} />
                <span className="min-w-0 flex-1">{label}</span>
                {badge > 0 && (
                  <span
                    className="num min-w-5 rounded-full bg-blue-50 px-1.5 text-center text-[11px] leading-5 font-semibold text-accent"
                    title="Ожидают получения"
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="flex items-center gap-2.5 border-t border-line p-3">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[13px] font-bold text-slate-600 uppercase"
            aria-hidden="true"
          >
            {(cloudEnabled ? user.email : user.name).slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold" title={cloudEnabled ? user.email : user.name}>
              {cloudEnabled ? user.email : user.name}
            </div>
            {!cloudEnabled && <div className="truncate text-xs text-slate-500">данные в этом браузере</div>}
          </div>
          {cloudEnabled && (
            <button
              className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-ink"
              title="Выйти"
              aria-label="Выйти"
              onClick={() => signOut().catch(fail)}
            >
              <IconLogout />
            </button>
          )}
        </div>
      </aside>

      <div className={`flex min-w-0 flex-1 flex-col ${menuHidden ? '' : 'lg:pl-[208px]'}`}>
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white px-4 sm:px-6">
          <button
            className="btn !px-2.5 lg:hidden"
            onClick={() => setNavOpen(true)}
            aria-label="Открыть меню"
            aria-controls="site-menu"
            aria-expanded={navOpen}
          >
            ☰
          </button>
          <button
            className="btn !hidden !px-2.5 lg:!inline-flex"
            onClick={toggleDesktopMenu}
            aria-controls="site-menu"
            aria-expanded={!menuHidden}
            aria-label={menuHidden ? 'Показать боковое меню' : 'Скрыть боковое меню'}
            title={menuHidden ? 'Показать боковое меню' : 'Скрыть боковое меню'}
          >
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="2" y="3" width="16" height="14" rx="2" />
              <path d="M7 3v14" />
            </svg>
          </button>
          <div className="min-w-0 flex-1 truncate text-sm">
            <span className="hidden text-slate-400 sm:inline">ФинУчет ИИ / </span>
            <span className="font-bold">{title}</span>
            {(view === 'dashboard' || (view === 'purchases' && purchasesTab !== 'awaiting')) && (
              <span className="num ml-2 hidden text-xs text-slate-500 md:inline">{periodLabel(filter)}</span>
            )}
          </div>
          {view !== 'planner' && (
            <button
              className="btn btn-primary"
              onClick={exportExcel}
              disabled={exporting || (historyExport ? !histories.length : !filteredExpenses.length)}
              title={historyExport ? 'Вся история цен по позициям' : filteredExpenses.length === 0 ? 'Нет данных в текущей выборке' : 'Отчёт по текущему фильтру'}
            >
              {exporting ? 'Формируем…' : historyExport ? 'Скачать всю историю' : 'Скачать Excel'}
            </button>
          )}
        </header>

        <main className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-4 p-4 sm:p-6">
          {!cloudEnabled && (
            <p className="text-[13px] text-slate-500">
              <span className="font-semibold text-warn">Демо-режим.</span> Вход и облачная синхронизация включатся после добавления ключей Supabase в
              файл .env.
            </p>
          )}

          {view === 'purchases' ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap rounded-md border border-line bg-white p-0.5" role="tablist" aria-label="Документы и закупки"
                  onKeyDown={(event) => {
                    const index = PURCHASE_TABS.findIndex(([id]) => id === purchasesTab);
                    const last = PURCHASE_TABS.length - 1;
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
                      : event.key === 'ArrowLeft' ? (index + last) % PURCHASE_TABS.length
                      : event.key === 'ArrowRight' ? (index + 1) % PURCHASE_TABS.length : null;
                    if (next === null) return;
                    event.preventDefault();
                    setPurchasesTab(PURCHASE_TABS[next][0]);
                    event.currentTarget.querySelectorAll('button')[next]?.focus();
                  }}
                >
                  {PURCHASE_TABS.map(([id, label]) => (
                    <button
                      key={id}
                      id={`purchase-tab-${id}`}
                      role="tab"
                      aria-selected={purchasesTab === id}
                      aria-controls="purchase-panel"
                      tabIndex={purchasesTab === id ? 0 : -1}
                      onClick={() => setPurchasesTab(id)}
                      className={`h-8 rounded px-3 text-[13px] font-semibold ${purchasesTab === id ? 'bg-ink text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                    >
                      {label}{id === 'awaiting' && awaitingTotals.count > 0 && ` · ${awaitingTotals.count}`}
                    </button>
                  ))}
                </div>
              </div>
              <div id="purchase-panel" role="tabpanel" aria-labelledby={`purchase-tab-${purchasesTab}`} className="flex min-w-0 flex-col gap-4">
                {purchasesTab !== 'awaiting' && <FilterBar filter={filter} categories={categories} onChange={setFilter} />}
                {purchasesTab === 'awaiting' ? (
                  <Purchases products={products} lines={lines} expenses={expenses} onReceived={(e) => toggleReceived(e.id, true)} />
                ) : purchasesTab === 'products' ? (
                  <Products summaries={summaries} periodLabel={periodLabel(filter)} onOpen={setOpenProductId} />
                ) : (
                  <>
                    <Duplicates
                      pairs={duplicatePairs}
                      onDelete={setToDelete}
                      onDismiss={(a, b) => {
                        if (store) run(() => store.dismissDuplicate(a.id, b.id), 'Пара отмечена: не дубль.');
                      }}
                    />
                    <Registry {...registryProps} expenses={filteredExpenses} />
                    {isEmpty && <button className="btn self-start" onClick={() => setView('dashboard')}>Перейти к загрузке</button>}
                  </>
                )}
              </div>
            </>
          ) : view === 'prices' ? (
            <>
              <h1 className="text-xl font-bold tracking-tight">Анализ цен</h1>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Раздел анализа цен">
                <button className="btn" aria-pressed={pricesView === 'history'} onClick={() => setPricesView('history')}>История по позициям</button>
                <button className="btn" aria-pressed={pricesView === 'impact'} onClick={() => setPricesView('impact')}>Влияние за период</button>
              </div>
              {loading ? <div className="skeleton h-64" aria-busy="true" /> : pricesView === 'history' ? (
                <>
                  <p className="text-sm text-slate-600">Цена за единицу от заявки к заявке за всё время. Варианты с разной маркировкой и условиями учитываются отдельно.</p>
                  <PriceReport series={histories} onOpenDocument={setViewingId} />
                </>
              ) : (
                <>
                  <FilterBar filter={filter} categories={categories} onChange={setFilter} />
                  <PriceImpactReport
                    estimates={invoicePrices.impacts}
                    estimateEligibleCount={invoicePrices.currentEligibleCount}
                    confirmed={impacts}
                    confirmedEligibleCount={eligible.filter((line) => currentIds.has(line.expenseId)).length}
                    disputedCount={filteredExpenses.filter((expense) => {
                      const status = reconciliations.get(expense.id)?.status;
                      return status === 'short' || status === 'over';
                    }).length}
                    onOpenDocument={setViewingId}
                  />
                </>
              )}
            </>
          ) : view === 'planner' ? (
            store && <Planner key={user.uid} store={store} run={run} notify={notify} />
          ) : view === 'members' ? (
            <Members currentEmail={user.email} onNotify={notify} />
          ) : view === 'categories' ? (
            <Categories categories={categories} expenses={expenses} onSave={saveCategory} onDelete={requestDeleteCategory} />
          ) : (
            <>
              {capture}
              {isEmpty ? (
                <section className="card px-6 py-14 text-center">
                  <h2 className="text-lg font-bold">Загрузите первый чек</h2>
                  <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
                    Перетащите PDF-счёт или фото чека в зону загрузки либо опишите расход текстом. После проверки он появится в документах и на графиках.
                  </p>
                </section>
              ) : (
                <>
                  <FilterBar filter={filter} categories={categories} onChange={setFilter} />
                  {loading ? (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
                      {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[84px]" />)}
                    </div>
                  ) : (
                    <Dashboard
                      expenses={filteredExpenses}
                      allExpenses={expenses}
                      previousTotal={previousTotal}
                      categories={categories}
                      filter={filter}
                      awaiting={awaitingTotals}
                      lines={lines}
                      invoicePrices={invoicePrices}
                      onToggleCategory={toggleCategory}
                      onOpenAwaiting={() => openPurchases('awaiting')}
                      onOpenPrices={openPrices}
                      onOpenDocument={setViewingId}
                      recent={
                        <Registry {...registryProps} expenses={recentFirst(filteredExpenses)} limit={8} onShowAll={() => openPurchases('registry')} />
                      }
                    />
                  )}
                </>
              )}
            </>
          )}
        </main>
      </div>

      {review?.state === 'loading' && <ReviewSkeleton source={review.source} onClose={closeReview} />}
      {review?.state === 'ready' && (
        <ReviewDialog
          key={review.drafts[0]?.key ?? 'empty'}
          mode={review.mode}
          initial={review.drafts}
          savedLines={lines}
          sourceFile={review.sourceFile}
          categories={categories}
          products={products}
          renderLineHint={renderLineHint}
          countPriceRises={countPriceRises}
          expenses={expenses}
          onToggleReceived={toggleReceived}
          onSave={saveDrafts}
          onClose={closeReview}
        />
      )}

      {toDelete && (
        <Confirm
          title="Удалить расход?"
          text={`«${toDelete.vendor}» на сумму ${toDelete.amount.toLocaleString('ru-RU', { minimumFractionDigits: 2 })} ₽ будет удалён из базы без возможности восстановления.`}
          confirmLabel="Удалить"
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            const id = toDelete.id;
            setToDelete(null);
            if (store) run(() => store.deleteExpense(id), 'Расход удалён.');
          }}
        />
      )}
      {catToDelete && (
        <Confirm
          title="Удалить направление?"
          text={`Направление «${catToDelete.name}» будет удалено.`}
          confirmLabel="Удалить"
          onCancel={() => setCatToDelete(null)}
          onConfirm={() => {
            const id = catToDelete.id;
            setCatToDelete(null);
            setFilter((f) => ({ ...f, categoryIds: f.categoryIds.filter((x) => x !== id) }));
            if (store) run(() => store.deleteCategory(id), 'Направление удалено.');
          }}
        />
      )}

      {openProduct && (
        <ProductCard
          key={openProduct.id}
          product={openProduct}
          products={products}
          points={points}
          lines={lines}
          expenses={expenses}
          store={store!}
          run={run}
          onOpenExpense={setViewingId}
          onSave={(patch) => (store ? run(() => store.updateProduct(openProduct.id, patch), 'Товар сохранён.') : Promise.resolve(false))}
          onMerge={(intoId) => (store ? run(() => store.mergeProducts(openProduct.id, intoId), 'Товары объединены.') : Promise.resolve(false))}
          onDelete={() => (store ? run(() => store.deleteProduct(openProduct.id), 'Товар удалён.') : Promise.resolve(false))}
          onClose={() => setOpenProductId(null)}
        />
      )}
      {viewing && <ExpenseView lines={lines} products={products} expense={viewing} onClose={() => setViewingId(null)} />}
      <Toasts items={toasts} onDismiss={dismiss} />
    </div>
  );
}
