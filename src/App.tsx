import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type SVGProps } from 'react';
import type { AppUser, Category, DataStore, Draft, DraftLine, Expense, ExpenseInput, ExpenseLine, Filter, Product } from './types';
import { NoAccessError, cloudEnabled, configError, createCloudStore, describeError, getAccessToken, signOut, watchAuth } from './lib/supabase';
import { createLocalStore } from './lib/localStore';
import { emptyDraft, extractExpenses, newKey } from './lib/extract';
import { applyFilter, awaitingReceipt, periodLabel, periodRange, previousPeriod, recentFirst, reportFilter, sumAmounts } from './lib/filters';
import { amountToInput, documentDay, formatDate, formatRub, isValidIsoDate, parseAmount } from './lib/format';
import { Capture } from './components/Capture';
import { Categories } from './components/Categories';
import { PriceImpactReport } from './components/PriceImpactReport';
import { IconArchive, IconCategories, IconMembers, IconOverview, IconRegistry, IconTrendUp } from './components/icons';
import { SideMenu } from './components/SideMenu';
import { Duplicates } from './components/Duplicates';
import { DocumentReviewQueue } from './components/DocumentReviewQueue';
import { documentsForReview, needsAmountReview, equalTotalWarning, invoicePriceWarning, invoicePriceWarnings } from './lib/documentReview';
import { checkImport, findDuplicatePairs } from './lib/duplicates';
import { aliasUpdates, draftLinesToInput, lineToDraft, linesForSave, lineUnitPrice, newProductsToCreate, parseQuantity } from './lib/draftLines';
import { priceComparisonReport, priceInsight, pricePoints, productSummaries } from './lib/prices';
import { dailyPositions, positionHistories, type PositionHistory } from './lib/positionHistory';
import { invoicePriceReport } from './lib/invoicePrices';
import { priceCoverage } from './lib/priceCoverage';
import { priceBasis, vatGaps } from './lib/priceTerms';
import { supplierKeyResolver } from './lib/suppliers';
import { quantityIssue } from './lib/packaging';
import { priceExclusion } from './lib/priceExclusions';
import { applyCatalogMatch, priceSkuResolver, priceVariant, comparisonIssue, conflictingModels, conflictingProductIds } from './lib/modelIdentity';
import { itemClassifier, nonGoodsCategories } from './lib/itemCategories';
import { createLinePrefill, createLineRefresh } from './lib/recognitionCatalog';
import { reconcileDocuments } from './lib/reconciliation';
import { fileDigest, stageOriginal, syncOriginal } from './lib/originals';
import { legacyUnitWarning } from './lib/unitCodes';
import { LedgerArchive } from './components/LedgerArchive';
import { Products } from './components/Products';
import { ExpenseView } from './components/ExpenseView';
import { PriceHint } from './components/PriceHint';
import { FilterBar } from './components/FilterBar';
import { Login } from './components/Login';
import { Members } from './components/Members';
import { Purchases } from './components/Purchases';
import { Registry } from './components/Registry';
import { ReviewDialog, ReviewSkeleton } from './components/ReviewDialog';
import { Confirm, Modal, Toasts, type Toast } from './components/ui';

type View = 'dashboard' | 'prices' | 'purchases' | 'categories' | 'members' | 'archive';
const Dashboard = lazy(() => import('./components/Dashboard').then(({ Dashboard }) => ({ default: Dashboard })));
const PriceReport = lazy(() => import('./components/PriceReport').then(({ PriceReport }) => ({ default: PriceReport })));
const ProductCard = lazy(() => import('./components/ProductCard').then(({ ProductCard }) => ({ default: ProductCard })));
const VIEWS: { id: View; label: string; Icon: (p: SVGProps<SVGSVGElement>) => ReactElement }[] = [
  { id: 'dashboard', label: 'Обзор', Icon: IconOverview },
  { id: 'prices', label: 'Цены', Icon: IconTrendUp },
  { id: 'purchases', label: 'Документы', Icon: IconRegistry },
  { id: 'categories', label: 'Направления', Icon: IconCategories },
  ...(cloudEnabled ? [{ id: 'members' as const, label: 'Участники', Icon: IconMembers }] : []),
  { id: 'archive', label: 'Архив', Icon: IconArchive },
];

const PURCHASE_TABS = [
  ['registry', 'Реестр'],
  ['review', 'Сверка', ' накладных'],
  ['awaiting', 'К получению'],
  ['products', 'Товары'],
] as const;
type PurchaseTab = (typeof PURCHASE_TABS)[number][0];

function filterFromParams(query: URLSearchParams): Filter {
  const presets = ['thisMonth', 'lastMonth', 'quarter', 'year', 'all', 'custom'] as const;
  const rawPreset = query.get('period');
  const preset = presets.find((p) => p === rawPreset) ?? 'thisMonth';
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  const cat = query.get('cat');
  const categoryIds = cat ? cat.split(',').map((s) => s.trim()).filter(Boolean) : [];
  const search = query.get('q') ?? '';
  return { preset, from: isValidIsoDate(from) ? from : '', to: isValidIsoDate(to) ? to : '', categoryIds, search };
}

function navigationFromUrl(href = window.location.href) {
  const query = new URL(href).searchParams;
  const view = VIEWS.find(({ id }) => id === query.get('view'))?.id ?? 'dashboard';
  const tab = PURCHASE_TABS.find(([id]) => id === query.get('tab'))?.[0] ?? 'registry';
  const prices = query.get('priceView') === 'impact' ? 'impact' : 'history';
  const filter = filterFromParams(query);
  return { view, tab, prices, filter, sameSupplier:query.get('suppliers')!=='all' } as const;
}

type Navigation = { view: View; tab: PurchaseTab; prices: 'impact' | 'history' };

function navigationHref({ view, tab, prices }: Navigation, filter?: Filter) {
  const url = new URL(window.location.href);
  if (view === 'dashboard') url.searchParams.delete('view');
  else url.searchParams.set('view', view);
  if (view === 'purchases') url.searchParams.set('tab', tab);
  else url.searchParams.delete('tab');
  if (view === 'prices') url.searchParams.set('priceView', prices);
  else url.searchParams.delete('priceView');
  if (filter) {
    if (filter.preset === 'thisMonth') url.searchParams.delete('period');
    else url.searchParams.set('period', filter.preset);
    if (filter.preset === 'custom' && filter.from) url.searchParams.set('from', filter.from);
    else url.searchParams.delete('from');
    if (filter.preset === 'custom' && filter.to) url.searchParams.set('to', filter.to);
    else url.searchParams.delete('to');
    if (filter.categoryIds.length) url.searchParams.set('cat', filter.categoryIds.join(','));
    else url.searchParams.delete('cat');
    if (filter.search) url.searchParams.set('q', filter.search);
    else url.searchParams.delete('q');
  }
  return url.href;
}

const DEMO_USER: AppUser = { uid: 'demo', name: 'Демо-режим', email: 'данные хранятся в этом браузере' };

type Review = { state: 'loading'; source: string; token: number } | { state: 'ready'; mode: 'new' | 'edit'; drafts: Draft[]; sourceFile?: File; focusLineId?: string; focusVat?:boolean };

export default function App() {
  const [user, setUser] = useState<AppUser | null>(cloudEnabled ? null : DEMO_USER);
  const [authReady, setAuthReady] = useState(!cloudEnabled);
  useEffect(() => {
    if (!cloudEnabled) return;
    return watchAuth((u) => {
      setUser(u);
      setAuthReady(true);
    });
  }, []);

  if (configError) {
    return (
      <main className="flex min-h-full items-center justify-center p-6">
        <div className="card w-full max-w-md p-8" role="alert">
          <div className="text-lg font-bold">Закупки</div>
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
  // A new session must not inherit the previous user's draft, document, or subscriptions.
  return <Ledger key={user.uid} user={user} />;
}

function Ledger({ user }: { user: AppUser }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [dismissals, setDismissals] = useState<Set<string>>(new Set());
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<ExpenseLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [canManage, setCanManage] = useState(!cloudEnabled);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [noAccess, setNoAccess] = useState(false);
  const [view, setView] = useState<View>(() => navigationFromUrl().view);
  const [pricesView, setPricesView] = useState<'impact' | 'history'>(() => navigationFromUrl().prices);
  const [sameSupplier, setSameSupplier] = useState(()=>navigationFromUrl().sameSupplier);
  const supplierScope = {same:sameSupplier,choose:(same:boolean)=>{
    const url=new URL(window.location.href);
    if (same) url.searchParams.delete('suppliers');
    else url.searchParams.set('suppliers','all');
    window.history.replaceState(null,'',url.href);
    setSameSupplier(same);
  }};
  const [purchasesTab, setPurchasesTab] = useState<PurchaseTab>(() => navigationFromUrl().tab);
  const [navOpen, setNavOpen] = useState(false);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [duplicatesForceOpen, setDuplicatesForceOpen] = useState(0);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const [menuCompact, setMenuCompact] = useState(() => {
    try {
      return localStorage.getItem('finuchet-menu-hidden') === 'true';
    } catch {
      return false;
    }
  });
  const toggleDesktopMenu = () => {
    setMenuCompact(!menuCompact);
    try {
      localStorage.setItem('finuchet-menu-hidden', String(!menuCompact));
    } catch {
      /* настройка действует в этой вкладке */
    }
  };
  useEffect(() => {
    const restore = () => {
      const current = navigationFromUrl();
      setView(current.view);
      setSameSupplier(current.sameSupplier);
      if (current.view === 'purchases') setPurchasesTab(current.tab);
      if (current.view === 'prices') setPricesView(current.prices);
      setFilter(current.filter);
      setNavOpen(false);
      setIntakeOpen(false);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = (event: MediaQueryListEvent) => { if (event.matches) setNavOpen(false); };
    wide.addEventListener('change', closeOnDesktop);
    return () => wide.removeEventListener('change', closeOnDesktop);
  }, []);
  useEffect(() => {
    const section = VIEWS.find((entry) => entry.id === view);
    document.title = view === 'dashboard' ? 'Закупки' : `Закупки · ${section?.label ?? 'Обзор'}`;
  }, [view]);
  const [filter, setFilter] = useState<Filter>(() => navigationFromUrl().filter);
  const updateFilter = useCallback(
    (next: Filter | ((prev: Filter) => Filter)) => {
      setFilter((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        const href = navigationHref({ view, tab: purchasesTab, prices: pricesView }, resolved);
        if (href !== window.location.href) window.history.replaceState(null, '', href);
        return resolved;
      });
    },
    [view, purchasesTab, pricesView],
  );
  const [today, setToday] = useState(documentDay);
  const now = useMemo(() => new Date(`${today}T12:00:00+03:00`), [today]);
  useEffect(() => {
    const refresh = () => setToday(documentDay());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const [review, setReview] = useState<Review | null>(null);
  const [toDelete, setToDelete] = useState<Expense | null>(null);
  const [catToDelete, setCatToDelete] = useState<Category | null>(null);
  const [exporting, setExporting] = useState(false);
  const [historySelection, setHistorySelection] = useState<PositionHistory[]>();
  const [autoLinking, setAutoLinking] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const extractToken = useRef(0);
  const pendingExtract = useRef<AbortController | null>(null);
  useEffect(() => () => {
    extractToken.current++;
    pendingExtract.current?.abort();
  }, []);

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

  const store: DataStore | null = useMemo(() => (user ? (cloudEnabled ? createCloudStore(user.uid, user.email) : createLocalStore()) : null), [user]);

  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    let unsubs: Array<() => void> = [];
    const ready = new Set<string>();
    const receive = <T,>(kind: string, update: (items: T) => void) => (items: T) => {
      if (cancelled) return;
      update(items);
      ready.add(kind);
      if (ready.size === 5) {
        setLoadError(null);
        setLoading(false);
      }
    };
    const onError = (error: unknown) => {
      if (cancelled) return;
      if (ready.size === 5) fail(error);
      else {
        setLoadError(describeError(error));
        setLoading(false);
      }
    };
    setLoading(true);
    setCanManage(!cloudEnabled);
    setLoadError(null);
    setNoAccess(false);
    setCategories([]);
    setDismissals(new Set());
    setProducts([]);
    setLines([]);
    setExpenses([]);
    store
      .init()
      .then(
        (role) => {
          if (cancelled) return false;
          setCanManage(role === 'owner');
          return true;
        },
        (e) => {
          if (cancelled) return false;
          if (e instanceof NoAccessError) setNoAccess(true);
          else onError(e);
          return false;
        },
      )
      .then((proceed) => {
        if (cancelled || !proceed) return;
        unsubs = [
          store.subscribeDismissals(receive('dismissals', setDismissals), onError),
          store.subscribeProducts(receive('products', setProducts), onError),
          store.subscribeLines(receive('lines', setLines), onError),
          store.subscribeCategories(
            receive('categories', (c: Category[]) => setCategories([...c].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name, 'ru')))),
            onError,
          ),
          store.subscribeExpenses(receive('expenses', setExpenses), onError),
        ];
      });
    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [store, fail, attempt]);

  const reportScope = useMemo(() => reportFilter(filter, now), [filter, now]);
  const registryExpenses = useMemo(() => applyFilter(expenses, filter, now), [expenses, filter, now]);
  const actualExpenses = useMemo(() => expenses.filter((e) => e.date <= today), [expenses, today]);
  const filteredExpenses = useMemo(() => applyFilter(actualExpenses, reportScope, now), [actualExpenses, reportScope, now]);
  const futureExpenses = useMemo(() => registryExpenses.filter((e) => e.date > today), [registryExpenses, today]);
  const duplicatePairs = useMemo(() => findDuplicatePairs(expenses, dismissals), [expenses, dismissals]);
  const reconciliations = useMemo(() => reconcileDocuments(expenses, lines), [expenses, lines]);
  const actualLines = useMemo(() => {
    const ids = new Set(actualExpenses.map(e => e.id));
    return lines.filter(line => ids.has(line.expenseId) && reconciliations.get(line.expenseId)?.status === 'exact');
  }, [actualExpenses, lines, reconciliations]);
  const priceWarnings = useMemo(() => invoicePriceWarnings(actualLines, products,
    duplicatePairs.filter(([a, b]) => a.date <= today && b.date <= today), actualExpenses),
    [actualLines, products, duplicatePairs, today, actualExpenses]);
  const reviewDocuments = useMemo(
    () => documentsForReview(actualExpenses, lines, reconciliations, priceWarnings),
    [actualExpenses, lines, reconciliations, priceWarnings],
  );
  const amountReviewCount = useMemo(() => reviewDocuments.filter(needsAmountReview).length, [reviewDocuments]);
  const reconciledLines = useMemo(
    () => actualLines.filter(line => !invoicePriceWarning(priceWarnings, line.expenseId, line.id)),
    [actualLines, priceWarnings],
  );
  const conflicts = useMemo(() => conflictingProductIds(reconciledLines, products), [reconciledLines, products]);
  const eligible = useMemo(() => {
    const catalog = new Map(products.map((p) => [p.id, p]));
    const documents = new Map(actualExpenses.map((expense) => [expense.id, expense]));
    return reconciledLines.filter((line) => {
      const document = documents.get(line.expenseId);
      return document && !comparisonIssue(line, catalog.get(line.productId ?? ''), conflicts, document);
    });
  }, [products, actualExpenses, reconciledLines, conflicts]);
  const classify = useMemo(() => itemClassifier(products, eligible), [products, eligible]);
  // Дополняем старые записи только для просмотра и отчётов. Для записи и проверки версий остаются исходные строки.
  const displayLines = useMemo(() => lines.map(line => ({
    ...line, meta: { ...line.meta, ...classify(line) },
  })), [lines, classify]);
  const points = useMemo(() => pricePoints(eligible, actualExpenses, products), [eligible, actualExpenses, products]);
  // Счёт, в котором нужно уточнить базу НДС, остаётся в календаре покупок.
  // Иначе следующая закупка незаметно сравнивалась бы с более старой.
  const pendingVat = useMemo(() => {
    const ids = new Set([...priceWarnings].filter(([,w]) => w.vat && !w.duplicate).map(([id]) => id));
    if (!ids.size) return [];
    const docs = new Map(actualExpenses.map(e => [e.id, e]));
    return actualLines.filter(l => ids.has(l.expenseId) && !l.meta?.service && !priceExclusion(l, docs.get(l.expenseId)));
  }, [actualLines, actualExpenses, priceWarnings]);
  const calendarPoints = useMemo(() => pendingVat.length ? [
    ...points, ...pricePoints(pendingVat, actualExpenses, products).map(p => ({ ...p, basis: 'review' })),
  ] : points, [pendingVat, points, actualExpenses, products]);
  const productsById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const pointsByProduct = useMemo(() => {
    const byId = new Map<string, typeof points>();
    for (const point of calendarPoints) {
      const current = byId.get(point.productId) ?? [];
      current.push(point);
      byId.set(point.productId, current);
    }
    return byId;
  }, [calendarPoints]);
  const [preview, setPreview] = useState<{ id: string; lineIds?: readonly string[] } | null>(null);
  const setViewingId = (id: string | null, lineIds?: readonly string[]) => setPreview(id ? { id, lineIds } : null);
  const scopedExpenses = useMemo(() => applyFilter(actualExpenses, { ...filter, preset: 'all' }, now), [actualExpenses, filter, now]);
  const scopedPoints = useMemo(() => {
    const ids = new Set(scopedExpenses.map((e) => e.id));
    return points.filter((p) => ids.has(p.expenseId));
  }, [points, scopedExpenses]);
  const currentIds = useMemo(() => new Set(filteredExpenses.map((expense) => expense.id)), [filteredExpenses]);
  const missingVat = useMemo(() => vatGaps(lines, reconciliations), [lines, reconciliations]);
  const affectedPages = useMemo(()=> {
    const records = new Map<string,Expense>();
    for (const {expense,overlap} of reviewDocuments) {
      if (overlap && currentIds.has(expense.id) && currentIds.has(overlap.other.id)) records.set(overlap.other.id,overlap.other);
    }
    return [...records.values()];
  },[reviewDocuments,currentIds]);
  const {impacts,taxGaps} = useMemo(() => priceComparisonReport(points, products, currentIds, 'company', calendarPoints), [points, products, currentIds, calendarPoints]);
  const histories = useMemo(() => dailyPositions(positionHistories(reconciledLines, actualExpenses, products, classify, sameSupplier, pendingVat)), [reconciledLines, actualExpenses, products, classify, sameSupplier, pendingVat]);
  const invoicePrices = useMemo(
    () => invoicePriceReport(reconciledLines, actualExpenses, currentIds, products, pendingVat),
    [reconciledLines, actualExpenses, currentIds, products, pendingVat],
  );
  const coverage = useMemo(
    () => priceCoverage(filteredExpenses, lines, products, invoicePrices, impacts, reconciliations, conflicts, priceWarnings,taxGaps),
    [filteredExpenses, lines, products, invoicePrices, impacts, reconciliations, conflicts, priceWarnings,taxGaps],
  );
  const [openProductId, setOpenProductId] = useState<string | null>(null);
  const openProduct = openProductId ? products.find((p) => p.id === openProductId) : undefined;
  const previous = useMemo(() => {
    const prev = previousPeriod(filter, now);
    if (!prev) return null;
    const previousFilter: Filter = { ...filter, ...prev, preset: 'custom' };
    return { total: sumAmounts(applyFilter(actualExpenses, previousFilter, now)), label: periodLabel(previousFilter) };
  }, [actualExpenses, filter, now]);
  const awaitingTotals = useMemo(() => {
    const list = awaitingReceipt(expenses, today);
    return { count: list.length, total: sumAmounts(list.map((w) => w.expense)) };
  }, [expenses, today]);
  const summaries = useMemo(() => {
    const { from, to } = periodRange(reportScope);
    const checkedLines = new Set(scopedPoints.flatMap(p => p.lineIds ?? []));
    return productSummaries(products, scopedPoints, lines, scopedExpenses, from, to, calendarPoints, checkedLines);
  }, [products, scopedPoints, lines, scopedExpenses, reportScope, calendarPoints]);
  const viewing = preview ? expenses.find((e) => e.id === preview.id) : undefined;

  /** «В прошлый раз дешевле»: сравнение строки черновика с прошлыми закупками того же товара. */
  const supplierKey = useMemo(() => supplierKeyResolver(actualExpenses), [actualExpenses]);
  const articles = useMemo(() => priceSkuResolver(eligible,actualExpenses), [eligible,actualExpenses]);
  const lineInsight = (draft: Draft, line: DraftLine) => {
    const product = line.productId ? productsById.get(line.productId) : undefined;
    if (!product || line.notGoods || !isValidIsoDate(draft.date)) return null;
    const price = lineUnitPrice(line);
    if (!price || price <= 0 || line.catalogIssue || line.meta?.reviewPrice || conflicts.has(product.id)) return null;
    const source = { ...line, docQuantity: parseQuantity(line.docQuantity), baseQuantity: parseQuantity(line.baseQuantity) };
    const category = categories.find(c => c.id === draft.categoryId);
    if (quantityIssue(source, product.unit) || priceExclusion(source,
      { categoryId: draft.categoryId, categoryName: category?.name ?? '' })) return null;
    const productPoints = pointsByProduct.get(product.id) ?? [];
    const basis = priceBasis(line.meta);
    const owner = supplierKey(draft);
    const variant = priceVariant(line, product.unit, owner ?? draft.key, articles.resolve(line,owner));
    const plainVariant = priceVariant(line,product.unit,'','');
    const comparable = productPoints.filter(p => p.variant === variant ||
      (owner && owner === p.vendorId && p.variant === plainVariant && articles.firstArticle(line,owner,p)));
    const peers = sameSupplier ? comparable.filter(p=>owner && p.vendorId===owner) : comparable;
    const volume = source.baseQuantity ? {quantity:source.baseQuantity,totalCents:Math.round(parseAmount(line.lineTotal)*100)} : undefined;
    const insight = priceInsight(product.id, price, draft.date, peers, draft.id, volume,basis);
    // При первой закупке у продавца сохраняем защиту от ошибки в разрядах.
    const check = insight.last ?? (sameSupplier ? priceInsight(product.id,price,draft.date,comparable,draft.id,volume,basis).last : null);
    const extreme = !!check && (check.unitPrice >= 10 * price || price >= 10 * check.unitPrice);
    const otherSupplier = !!insight.last && !!owner && insight.last.vendorId !== owner;
    return { product, insight, extreme, otherSupplier };
  };
  const lineCaution = (draft: Draft, line: DraftLine) => {
    if (line.notGoods) return;
    if (draft.id && line.savedId) {
      const saved = draft.savedLines?.find(l => l.id === line.savedId);
      if (saved && saved.productId === line.productId && saved.rawName === line.rawName && saved.docUnit === line.docUnit &&
          saved.baseQuantity === parseQuantity(line.baseQuantity) && saved.docQuantity === parseQuantity(line.docQuantity) &&
          saved.lineTotal === parseAmount(line.lineTotal) && saved.meta?.sku === line.meta?.sku && saved.meta?.vat === line.meta?.vat &&
          saved.meta?.quantityCheck === line.meta?.quantityCheck && saved.meta?.weightCheck === line.meta?.weightCheck) {
        const reason = priceWarnings.get(draft.id)?.reasons?.get(line.savedId);
        if (reason && !saved.meta?.reviewPrice && !saved.meta?.reviewProduct) return reason;
      }
    }
    if (lineInsight(draft,line)?.extreme) return 'Цена отличается от предыдущей в 10 раз или больше. Проверьте сумму и количество';
  };
  const renderLineHint = (draft: Draft, line: DraftLine) => {
    const r = lineInsight(draft, line);
    return r && !r.extreme && !(draft.id && priceWarnings.get(draft.id)?.duplicate)
      ? <PriceHint insight={r.insight} unit={r.product.unit} sameSupplier={sameSupplier} otherSupplier={r.otherSupplier} onOpen={setViewingId} /> : null;
  };
  const countPriceRises = (draft: Draft, list: DraftLine[]) => draft.id && priceWarnings.get(draft.id)?.duplicate
    ? 0 : list.filter(l => {
      const r=lineInsight(draft,l);
      return !r?.extreme && (r?.insight.deltaPct ?? 0)>0;
    }).length;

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

  const recognize = async (input: { file?: File; text?: string; pageCount?:number }) => {
    const token = ++extractToken.current;
    pendingExtract.current?.abort();
    const controller = new AbortController();
    pendingExtract.current = controller;
    setReview({ state: 'loading', source: input.file?.name ?? 'текстовая заметка', token });
    try {
      const frequency = new Map<string, number>();
      const currentYear = String(Number(today.slice(0, 4)) - 1) + today.slice(4);
      const recentIds = new Set(actualExpenses.filter((expense) => expense.date >= currentYear).map((expense) => expense.id));
      for (const line of lines) {
        if (line.productId && recentIds.has(line.expenseId)) frequency.set(line.productId, (frequency.get(line.productId) ?? 0) + 1);
      }
      const rankedProducts = [...products].sort((a, b) => (frequency.get(b.id) ?? 0) - (frequency.get(a.id) ?? 0));
      const drafts = await extractExpenses(input, categories, rankedProducts, await getAccessToken(), controller.signal);
      if (extractToken.current !== token) return false; // пользователь закрыл окно
      const hash = input.file ? await fileDigest(input.file) : undefined;
      if (extractToken.current !== token) return false;
      for (const [index, draft] of drafts.entries()) {
        draft.sourceHash = hash;
        draft.importKey = hash ? hash + '-' + index : undefined;
        const prefill = createLinePrefill(draft, products, eligible, actualExpenses);
        draft.lines = draft.lines.map(line => {
          const categorized = classify(line);
          const service = line.notGoods || nonGoodsCategories.has(categorized.category ?? '');
          const ready = service
            ? { ...line, productId: null, notGoods: true, newProduct: undefined, baseQuantity: '' }
            : prefill(line);
          return { ...ready, meta: { ...ready.meta, ...classify(ready) } };
        });
        if (draft.lines.length) draft.isPurchase = draft.lines.some(line => !line.notGoods);
      }
      setReview({ state: 'ready', mode: 'new', drafts, sourceFile: input.file });
      return true;
    } catch (e) {
      if (extractToken.current !== token) return false;
      setReview(null);
      fail(e);
      return false;
    } finally {
      if (pendingExtract.current === controller) pendingExtract.current = null;
    }
  };

  const closeReview = useCallback(() => {
    pendingExtract.current?.abort();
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

  /** В облаке товар и строки сохраняются одной операцией. Оригинал допускает отдельный повтор. */
  const persistDrafts = async (drafts: Draft[]) => {
    if (!store) throw new Error('База пока недоступна. Повторите сохранение через несколько секунд.');
    const hash = drafts.find((d) => d.sourceHash)?.sourceHash;
    const file = review?.state === 'ready' ? review.sourceFile : undefined;
    const idByName = new Map(products.map((p) => [p.name.trim().toLowerCase(), p.id]));
    const newProducts = newProductsToCreate(
      drafts.map((d) => d.lines),
      products,
    ).map((candidate) => {
      const id = newKey();
      idByName.set(candidate.name.trim().toLowerCase(), id);
      return { ...candidate, id };
    });
    const inputs = drafts.map((d) => ({
      ...toInput({ ...d, lines: d.lines.map(line => ({...line, meta:{...line.meta, ...classify(line)}})) }, idByName),
      importKey: d.importKey ?? (d.id ? undefined : d.key),
    }));
    const editing = drafts.length === 1 && drafts[0].id;
    if (!editing) checkImport(inputs, expenses);
    if (hash && file) await stageOriginal(hash, file);
    if (editing) await store.updateExpense(drafts[0].id!, inputs[0], {
      expectedLines: drafts[0].savedLines,
      expectedVersion: drafts[0].expectedVersion,
      newProducts,
    });
    else await store.addExpenses(inputs, newProducts);
    const confirmedLineGroups = inputs.map((it) =>
      (it.lines ?? []).filter((l) => {
        if (!l.productId || !l.meta?.confirmed || l.meta.reviewProduct || l.meta.reviewPrice || l.rawName.length > 120) return false;
        const existing = productsById.get(l.productId);
        return !!existing && !quantityIssue(l, existing.unit) && !conflictingModels([l.rawName, existing.name, ...existing.aliases]);
      }),
    );
    const updates = aliasUpdates(confirmedLineGroups, products);
    if (updates.size > 0) {
      await Promise.allSettled(
        [...updates.entries()].map(([productId, added]) => store.appendProductAliases(productId, added)),
      );
    }
    if (hash && file) {
      try {
        if (await store.hasOriginalReference(hash)) await syncOriginal(hash, file);
      } catch {
        notify('error', 'Документ записан. Оригинал сохранён на этом устройстве. Повторите отправку из карточки документа.');
      }
    }
  };

  const saveDrafts = async (drafts: Draft[]) => {
    const editing = drafts.length === 1 && drafts[0].id;
    try {
      await persistDrafts(drafts);
      setReview(null);
      notify('ok', editing ? 'Изменения сохранены.' : drafts.length === 1 ? 'Расход сохранён в базу.' : `Сохранено расходов: ${drafts.length}.`);
    } catch (error) {
      return describeError(error);
    }
  };

  const autoLinkUnlinkedDocuments = async (ids: ReadonlySet<string>) => {
    if (!store || autoLinking) return;
    setAutoLinking(true);
    try {
      const idByName = new Map(products.map((p) => [p.name.trim().toLowerCase(), p.id]));
      let updatedDocs = 0;
      let linkedLines = 0;
      for (const item of reviewDocuments) {
        if (!ids.has(item.expense.id) || !item.unlinkedLines.length || item.result?.status !== 'exact' || needsAmountReview(item)) continue;
        const doc = item.expense;
        const docLines = lines.filter((l) => l.expenseId === doc.id).sort((a, b) => a.position - b.position);
        const draftLines = docLines.map(lineToDraft);
        let changed = 0;
        const mapped = draftLines.map((dl) => {
          if (dl.notGoods || dl.productId || dl.catalogIssue || !item.unlinkedLines.some(l => l.id === dl.savedId)) return dl;
          const next = applyCatalogMatch(dl, doc.vendor, doc.vendorInn, products, eligible, actualExpenses);
          if (next.productId && next.meta?.confirmed && !conflicts.has(next.productId)) {
            changed++;
            return next;
          }
          return dl;
        });
        if (!changed) continue;
        await store.updateExpense(doc.id, { ...doc, lines: draftLinesToInput(mapped, idByName) }, {
          expectedLines: docLines,
          expectedVersion: doc.version,
        });
        updatedDocs++;
        linkedLines += changed;
      }
      if (updatedDocs) notify('ok', `Привязано позиций: ${linkedLines} в ${updatedDocs} докум.`);
      else notify('ok', 'Совпадений в текущем справочнике не найдено — откройте документ и укажите новый товар.');
    } catch (e) {
      fail(e);
    } finally {
      setAutoLinking(false);
    }
  };

  const openExpense = (e: Expense, focusLineId?: string, focusVat = false) =>
    setReview({
      state: 'ready',
      mode: 'edit',
      focusLineId,
      focusVat,
      drafts: [
        {
          key: newKey(),
          id: e.id,
          expectedVersion: e.version,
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
          lines: displayLines
            .filter((l) => l.expenseId === e.id)
            .sort((a, b) => a.position - b.position)
            .map(line => {
              const similarTotal = priceWarnings.get(e.id)?.reasons?.get(line.id) === equalTotalWarning;
              const warning = !line.meta?.service && !priceExclusion(line,e) &&
                (legacyUnitWarning(line, e.sourceType) || (similarTotal && equalTotalWarning));
              return lineToDraft(warning && !line.meta?.reviewPrice ? { ...line, meta:{ ...line.meta, reviewPrice:warning } } : line);
            }),
        },
      ],
    });

  const changeCategory = (e: Expense, categoryId: string) => {
    const cat = categories.find((c) => c.id === categoryId);
    if (!cat || !store) return;
    run(() => store.updateExpense(e.id, { categoryId: cat.id, categoryName: cat.name }, { expectedVersion: e.version }), `Направление изменено: ${cat.name}.`);
  };

  const toggleReceived = (id: string, received: boolean) => {
    if (!store) return Promise.resolve(false);
    return run(() => store.setReceived(id, received), received ? 'Отмечено: получено.' : 'Отметка о получении снята.');
  };

  const toggleCategory = (id: string) =>
    updateFilter((f) => ({ ...f, categoryIds: f.categoryIds.includes(id) ? f.categoryIds.filter((x) => x !== id) : [...f.categoryIds, id] }));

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
        await downloadPriceHistory(historySelection ?? histories, sameSupplier);
        notify('ok', `История цен выгружена · позиций ${(historySelection ?? histories).length}`);
        return;
      }
      await downloadExcel(filteredExpenses, categories, reportScope, displayLines, products, impacts, invoicePrices, priceWarnings, conflicts,taxGaps);
      notify('ok', `Отчёт сформирован: ${filteredExpenses.length} докум. за период «${periodLabel(reportScope)}».`);
    } catch (e) {
      console.error(e);
      notify('error', 'Не удалось сформировать Excel-файл.');
    } finally {
      setExporting(false);
    }
  };

  if (loadError) {
    return (
      <main className="flex min-h-full items-center justify-center p-6">
        <section className="card w-full max-w-sm p-8" role="alert">
          <h1 className="text-xl font-bold">Не удалось загрузить реестр</h1>
          <p className="mt-3 text-sm text-slate-600">{loadError}</p>
          <button className="btn mt-6 w-full" onClick={() => setAttempt((value) => value + 1)}>Повторить загрузку</button>
          {cloudEnabled && <button className="link mt-3" onClick={() => signOut().catch(fail)}>Выйти</button>}
        </section>
      </main>
    );
  }
  if (noAccess) {
    return (
      <main className="flex min-h-full items-center justify-center p-6">
        <div className="card w-full max-w-sm p-8">
          <div className="text-lg font-bold">Закупки</div>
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

  const navigate = (next: Partial<Navigation>, focusPage = true) => {
    const state = { view, tab: purchasesTab, prices: pricesView, ...next };
    const href = navigationHref(state, filter);
    if (href !== window.location.href) window.history.pushState(null, '', href);
    setView(state.view);
    setPurchasesTab(state.tab);
    setPricesView(state.prices);
    if (focusPage) {
      setNavOpen(false);
      setIntakeOpen(false);
      window.scrollTo(0, 0);
      requestAnimationFrame(() => pageHeading.current?.focus({ preventScroll: true }));
    }
  };
  const openPurchases = (tab: PurchaseTab) => navigate({ view: 'purchases', tab });
  const openPrices = (prices: Navigation['prices']) => navigate({ view: 'prices', prices });
  const title = VIEWS.find((v) => v.id === view)?.label ?? 'Обзор';
  const historyExport = view === 'prices' && pricesView === 'history';
  const showRegistryFilters = purchasesTab === 'registry' || purchasesTab === 'products';
  const showExport = view === 'dashboard' || view === 'prices' || (view === 'purchases' && showRegistryFilters);
  const showGlobalAdd = view !== 'dashboard';
  const isEmpty = !loading && expenses.length === 0;
  const busy = review?.state === 'loading';
  const capture = (
    <Capture
      busy={busy || !categories.length}
      onFile={async (file, pageCount) => { if (await recognize({ file, pageCount })) setIntakeOpen(false); }}
      onText={async (text) => {
        const ok = await recognize({ text });
        if (ok) setIntakeOpen(false);
        return ok;
      }}
      onManual={() => {
        setIntakeOpen(false);
        setReview({ state: 'ready', mode: 'new', drafts: [emptyDraft(categories[0]?.id ?? '')] });
      }}
      onInvalid={(m) => notify('error', m)}
    />
  );
  const registryProps = {
    categories,
    loading,
    onChangeCategory: changeCategory,
    onOpen: openExpense,
    onDelete: canManage ? setToDelete : undefined,
  };
  const menuEntries = VIEWS.filter(({ id }) => id !== 'archive' || canManage).map(({ id, label, Icon }) => ({
    label,
    Icon,
    href: navigationHref({ view: id, tab: 'registry', prices: 'history' }, filter),
    active: id === view,
  }));
  const menuProps = {
    primary: menuEntries.slice(0, 3),
    secondary: menuEntries.slice(3),
    account: cloudEnabled ? user.email : user.name,
    onSignOut: cloudEnabled ? () => { void signOut().catch(fail); } : undefined,
    onSelect: (href: string) => {
      const { view: section, tab, prices } = navigationFromUrl(href);
      if (section === 'purchases') openPurchases(tab);
      else if (section === 'prices') openPrices(prices);
      else navigate({ view: section });
    },
  };

  return (
    <div className="app-shell" data-menu-compact={menuCompact || undefined}>
      <a href="#main-content" className="skip-navigation">К содержанию</a>
      <aside className="desktop-sidebar">
        <SideMenu {...menuProps} compact={menuCompact} onToggle={toggleDesktopMenu} />
      </aside>

      {navOpen && (
        <Modal id="mobile-navigation" title="Закупки" onClose={() => setNavOpen(false)} width="max-w-[min(82vw,320px)]" drawer="left">
          <SideMenu {...menuProps} mobile />
        </Modal>
      )}

      <div className="app-workspace" data-view={view}>
        <header className="workspace-header">
          <div className="workspace-header-inner">
            <button
              type="button"
              className="btn mobile-menu-trigger"
              onClick={() => setNavOpen(true)}
              aria-label="Открыть меню"
              aria-haspopup="dialog"
              aria-controls={navOpen ? 'mobile-navigation' : undefined}
              aria-expanded={navOpen}
            >
              Меню
            </button>
            <div className="workspace-heading">
              <h1 ref={pageHeading} tabIndex={-1} className="workspace-title">{title}</h1>
            </div>
            {view === 'prices' && (
              <div className="section-switch workspace-tabs" role="group" aria-label="Раздел анализа цен">
                <button className="section-option" aria-pressed={pricesView === 'history'} onClick={() => navigate({ prices: 'history' }, false)}>История цен</button>
                <button className="section-option" aria-pressed={pricesView === 'impact'} onClick={() => navigate({ prices: 'impact' }, false)}>Разница в рублях</button>
              </div>
            )}
            {view === 'dashboard' && !loading && amountReviewCount > 0 && (
              <a
                className="review-access"
                title="Документы, в которых нужно сверить суммы, НДС или повторы"
                href={navigationHref({ view: 'purchases', tab: 'review', prices: pricesView }, filter)}
                onClick={(event) => {
                  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  event.preventDefault();
                  openPurchases('review');
                }}
              >
                <span><span className="review-long">Сверить суммы</span><span className="review-short">Суммы</span> · {amountReviewCount} <span className="review-period">за всё время</span></span>
                {affectedPages.length > 0 && <span className="review-risk">Возможный повтор страниц · {formatRub(sumAmounts(affectedPages))}</span>}
              </a>
            )}
            {(showExport || showGlobalAdd) && <div className="workspace-actions">
              {showExport && (
                <button className="btn" onClick={exportExcel}
                  disabled={loading || exporting || (historyExport ? !historySelection?.length : !filteredExpenses.length)}
                  title={historyExport ? 'Вся история найденных позиций' : filteredExpenses.length === 0 ? 'Нет документов для отчёта' : `Весь отчёт за период · ${periodLabel(reportScope)}`}>
                  {exporting ? 'Формируем…' : <>
                    <span><span className="export-prefix">{historyExport ? 'Скачать историю ' : view === 'purchases' && purchasesTab === 'products' ? 'Скачать отчёт ' : 'Скачать '}</span>Excel</span>
                  </>}
                </button>
              )}
              {showGlobalAdd && <button className="btn btn-primary" onClick={() => setIntakeOpen(true)}
                disabled={!categories.length}><span>Добавить <span className="add-suffix">документ</span></span></button>}
            </div>}
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="workspace-content">
          {!cloudEnabled && <p className="text-sm text-slate-600 lg:hidden"><span className="font-semibold text-warn">Демо-режим.</span> Данные в этом браузере.</p>}

          {view === 'purchases' ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="section-switch document-tabs" role="tablist" aria-label="Документы и закупки"
                  onKeyDown={(event) => {
                    const index = PURCHASE_TABS.findIndex(([id]) => id === purchasesTab);
                    const last = PURCHASE_TABS.length - 1;
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
                      : event.key === 'ArrowLeft' ? (index + last) % PURCHASE_TABS.length
                      : event.key === 'ArrowRight' ? (index + 1) % PURCHASE_TABS.length : null;
                    if (next === null) return;
                    event.preventDefault();
                    navigate({ tab: PURCHASE_TABS[next][0] }, false);
                    event.currentTarget.querySelectorAll('button')[next]?.focus();
                  }}
                >
                  {PURCHASE_TABS.map(([id, label, detail]) => (
                    <button
                      key={id}
                      id={`purchase-tab-${id}`}
                      role="tab"
                      aria-selected={purchasesTab === id}
                      aria-controls="purchase-panel"
                      tabIndex={purchasesTab === id ? 0 : -1}
                      onClick={() => navigate({ tab: id }, false)}
                      className="section-option"
                    >
                      {label}{detail && <span className="document-tab-detail">{detail}</span>}
                      {id === 'awaiting' && awaitingTotals.count > 0 && ` · ${awaitingTotals.count}`}
                      {id === 'review' && reviewDocuments.length > 0 && ` · ${reviewDocuments.length}`}
                    </button>
                  ))}
                </div>
              </div>
              <div id="purchase-panel" role="tabpanel" aria-labelledby={`purchase-tab-${purchasesTab}`} className="flex min-w-0 flex-col gap-4">
                {showRegistryFilters && <FilterBar filter={filter} categories={categories} onChange={updateFilter} period={purchasesTab === 'products' ? periodLabel(reportScope) : undefined} />}
                {purchasesTab === 'review' ? (
                  <DocumentReviewQueue
                    items={reviewDocuments}
                    loading={loading}
                    today={today}
                    onCompareDuplicates={() => {
                      setDuplicatesForceOpen((n) => n + 1);
                      openPurchases('registry');
                    }}
                    onView={setViewingId}
                    onEdit={openExpense}
                    onAutoLink={autoLinkUnlinkedDocuments}
                    autoLinking={autoLinking}
                  />
                ) : purchasesTab === 'awaiting' ? (
                  <Purchases products={products} lines={lines} expenses={expenses} today={today} onReceived={(e) => toggleReceived(e.id, true)} />
                ) : purchasesTab === 'products' ? (
                  <Products summaries={summaries} periodLabel={periodLabel(reportScope)} onOpen={setOpenProductId} />
                ) : (
                  <>
                    <Duplicates
                      pairs={duplicatePairs}
                      forceOpen={duplicatesForceOpen}
                      onView={setViewingId}
                      onDelete={canManage ? setToDelete : undefined}
                      onDismiss={(a, b) => {
                        if (store) run(() => store.dismissDuplicate(a.id, b.id), 'Пара отмечена: не дубль.');
                      }}
                    />
                    <Registry key={JSON.stringify(filter)} {...registryProps} expenses={registryExpenses} onView={setViewingId}
                      vatGaps={missingVat}
                      split={futureExpenses.length ? { today, actual: filteredExpenses, future: futureExpenses } : undefined} />
                  </>
                )}
              </div>
            </>
          ) : view === 'prices' ? (
            <>
              {loading ? <div className="skeleton h-64" aria-busy="true" /> : pricesView === 'history' ? (
                <>
                  <Suspense fallback={<div className="skeleton h-64" aria-label="Загрузка истории цен" />}>
                    <PriceReport series={histories} scope={supplierScope} onOpenDocument={setViewingId} onScope={setHistorySelection} />
                  </Suspense>
                </>
              ) : (
                <>
                  <FilterBar filter={filter} categories={categories} onChange={updateFilter} period={periodLabel(reportScope)} />
                  <PriceImpactReport key={JSON.stringify(filter)}
                    scope={supplierScope}
                    period={periodLabel(reportScope)}
                    estimates={invoicePrices.impacts}
                    estimateEligibleCount={invoicePrices.currentEligibleCount}
                    confirmed={impacts}
                    confirmedEligibleCount={eligible.filter((line) => currentIds.has(line.expenseId)).length}
                    coverage={coverage}
                    disputedCount={filteredExpenses.filter((expense) => {
                      const status = reconciliations.get(expense.id)?.status;
                      return status === 'short' || status === 'over';
                    }).length}
                    onOpenDocument={setViewingId}
                    onEditLine={(id, lineId) => {
                      const document = expenses.find((expense) => expense.id === id);
                      if (document) openExpense(document, lineId);
                    }}
                  />
                </>
              )}
            </>
          ) : view === 'archive' ? (
            loading ? <div className="skeleton h-32" aria-busy="true" aria-label="Загрузка архива" /> :
              canManage ? store && <LedgerArchive store={store} cloud={cloudEnabled} /> :
              <section className="card p-5"><p className="text-sm text-slate-600">Архив доступен владельцу.</p></section>
          ) : view === 'members' ? (
            <Members currentEmail={user.email} onNotify={notify} />
          ) : view === 'categories' ? (
            <Categories categories={categories} expenses={expenses} today={today} onSave={saveCategory} onDelete={requestDeleteCategory} />
          ) : (
            <>
              <div className="overview-controls" data-empty={isEmpty || undefined}>
                {capture}
                {!isEmpty && <FilterBar filter={filter} categories={categories} onChange={updateFilter} period={periodLabel(reportScope)} overview />}
              </div>
              {isEmpty ? (
                <section className="card px-6 py-14 text-center">
                  <h2 className="text-lg font-bold">Загрузите первый чек</h2>
                  <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
                    Перетащите PDF-счёт или фото чека в зону загрузки либо опишите расход текстом. После проверки он появится в документах и на графиках.
                  </p>
                </section>
              ) : (
                <>
                  {loading ? (
                    <div className="skeleton h-64" aria-busy="true" aria-label="Загрузка обзора" />
                  ) : (
                    <Suspense fallback={<div className="skeleton h-64" aria-label="Загрузка обзора" />}><Dashboard
                      expenses={filteredExpenses}
                      allExpenses={expenses}
                      previous={previous}
                      possibleRepeat={sumAmounts(affectedPages)}
                      onOpenReview={() => openPurchases('review')}
                      futureExpenses={futureExpenses}
                      categories={categories}
                      filter={reportScope}
                      awaiting={awaitingTotals}
                      lines={displayLines}
                      impacts={sameSupplier ? invoicePrices.impacts : impacts}
                      scope={supplierScope}
                      histories={histories}
                      currentIds={currentIds}
                      onToggleCategory={toggleCategory}
                      onOpenAwaiting={() => openPurchases('awaiting')}
                      onOpenPrices={() => openPrices('impact')}
                      onOpenHistory={() => openPrices('history')}
                      onOpenDocument={setViewingId}
                      recent={
                        <Registry {...registryProps} expenses={recentFirst(filteredExpenses)} limit={8} onShowAll={() => openPurchases('registry')} />
                      }
                    /></Suspense>
                  )}
                </>
              )}
            </>
          )}
        </main>
      </div>

      {intakeOpen && <Modal title="Добавить документ" onClose={() => setIntakeOpen(false)} width="max-w-xl">
        <div className="p-3 sm:p-4">{capture}</div>
      </Modal>}
      {review?.state === 'loading' && <ReviewSkeleton source={review.source} onClose={closeReview} />}
      {review?.state === 'ready' && (
        <ReviewDialog
          canReadArchive={canManage}
          key={review.drafts[0]?.key ?? 'empty'}
          mode={review.mode}
          initial={review.drafts}
          savedLines={lines}
          sourceFile={review.sourceFile}
          overlap={review.drafts[0]?.id ? priceWarnings.get(review.drafts[0].id)?.overlap : undefined}
          focusLineId={review.focusLineId}
          focusVat={review.focusVat}
          categories={categories}
          products={products}
          renderLineHint={renderLineHint}
          lineCaution={lineCaution}
          refreshLines={draft => {
            const refresh = createLineRefresh(draft, products, eligible, actualExpenses);
            return draft.lines.map(line => {
              const refreshed = refresh(line);
              return refreshed === line ? line : { ...refreshed, meta: { ...refreshed.meta, ...classify(refreshed) } };
            });
          }}
          countPriceRises={countPriceRises}
          expenses={expenses}
          onToggleReceived={toggleReceived}
          onSave={saveDrafts}
          onClose={closeReview}
        />
      )}

      {toDelete && canManage && (
        <Confirm
          title="Перенести документ в архив?"
          text={`${[toDelete.vendor, toDelete.documentNumber && '№ ' + toDelete.documentNumber, formatDate(toDelete.date), formatRub(toDelete.amount)].filter(Boolean).join(' · ')}. Документ исчезнет из отчётов. Владелец сможет вернуть его из архива.`}
          confirmLabel="В архив"
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            const id = toDelete.id;
            setToDelete(null);
            if (store) run(() => store.setExpenseArchived(id, true), 'Документ в архиве.');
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
            updateFilter((f) => ({ ...f, categoryIds: f.categoryIds.filter((x) => x !== id) }));
            if (store) run(() => store.deleteCategory(id), 'Направление удалено.');
          }}
        />
      )}

      {openProduct && (
        <Suspense fallback={null}><ProductCard
          key={openProduct.id}
          product={openProduct}
          products={products}
          points={points}
          priceWarnings={priceWarnings}
          lines={lines}
          expenses={expenses}
          store={store!}
          run={run}
          onOpenExpense={setViewingId}
          onSave={(patch) => (store ? run(() => store.updateProduct(openProduct.id, patch), 'Товар сохранён.') : Promise.resolve(false))}
          onMerge={(intoId) => (store ? run(() => store.mergeProducts(openProduct.id, intoId), 'Товары объединены.') : Promise.resolve(false))}
          onDelete={() => (store ? run(() => store.deleteProduct(openProduct.id), 'Товар удалён.') : Promise.resolve(false))}
          onClose={() => setOpenProductId(null)}
        /></Suspense>
      )}
      {viewing && (
        <ExpenseView
          canReadArchive={canManage}
          priceWarnings={priceWarnings}
          conflicts={conflicts}
          lines={displayLines}
          products={products}
          expense={viewing}
          highlightIds={preview?.lineIds}
          onEdit={(expense) => {
            setViewingId(null);
            openExpense(expense);
          }}
          onClose={() => setViewingId(null)}
        />
      )}
      <Toasts items={toasts} onDismiss={dismiss} />
    </div>
  );
}
