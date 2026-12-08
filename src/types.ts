export type Confidence = 'high' | 'medium' | 'low';
export type SourceType = 'pdf' | 'image' | 'text' | 'excel' | 'manual';

export type BaseUnit = 'кг' | 'л' | 'шт' | 'м' | 'уп';
export const BASE_UNITS: BaseUnit[] = ['кг', 'л', 'шт', 'м', 'уп'];

/** Товар из справочника: все закупки сравниваются в его базовой единице. */
export interface Product {
  id: string;
  name: string;
  unit: BaseUnit;
  aliases: string[];
  createdAt: number;
}

export interface PriceTerms {
  /** База суммы строки. «none» — в документе явно указано «без НДС». */
  vat?: 'gross' | 'net' | 'none';
  vatRate?: number;
  freight?: 'included' | 'excluded' | 'none';
  finalTotal?: boolean;
}

/** Условия из OCR требуют отдельной проверки человеком. */
export interface RecognizedPriceTerms extends Omit<PriceTerms, 'finalTotal'> {
  discount?: 'applied' | 'none';
}

/** Строка документа. Услуги помечаются явно, у товара может не быть привязки. */
export interface LineMeta extends PriceTerms {
  recognized?: {
    rawName: string;
    docQuantity: number | null;
    docUnit: string;
    baseQuantity: number | null;
    lineTotal: number;
    priceTerms?: RecognizedPriceTerms;
  };
  confirmed?: boolean;
  service?: boolean;
  sku?: string;
  category?: string;
  factor?: number;
  /** Явно проверенное название для истории цены. Исходная строка остаётся в rawName. */
  priceName?: string;
}
export interface ExpenseLine {
  meta?: LineMeta;
  id: string;
  expenseId: string;
  position: number;
  rawName: string;
  productId: string | null;
  docQuantity: number | null;
  docUnit: string;
  baseQuantity: number | null;
  lineTotal: number;
}

export type ExpenseLineInput = Omit<ExpenseLine, 'id' | 'expenseId'> & { id?: string };

export interface Category {
  id: string;
  name: string;
  color: string;
  monthlyBudget: number | null;
  isDefault: boolean;
  createdAt: number;
}

export interface ExpenseInput {
  date: string; // YYYY-MM-DD
  amount: number;
  currency: 'RUB';
  categoryId: string;
  categoryName: string;
  vendor: string;
  vendorInn?: string;
  description: string;
  documentNumber: string;
  sourceType: SourceType;
  sourceFileName: string;
  sourceHash?: string;
  importKey?: string;
  aiConfidence: Confidence;
  /** Покупка товара: ждём поставку, по факту отмечаем «Получено». */
  isPurchase: boolean;
  /** Позиции документа; при updateExpense заменяют прежние целиком. Не передано — позиции не трогаются. */
  lines?: ExpenseLineInput[];
}

export interface Expense extends ExpenseInput {
  receivedAt: number | null;
  receivedByEmail: string;
  id: string;
  createdAt: number;
  updatedAt: number;
  version?: string;
  archivedAt?: number;
}

export type LedgerRole = 'owner' | 'member';
export type NewInvoiceProduct = Pick<Product, 'id' | 'name' | 'unit'>;
export interface InvoiceEdit {
  expectedLines?: ExpenseLine[];
  expectedVersion?: string;
  newProducts?: NewInvoiceProduct[];
}

export interface LedgerAuditEntry {
  id: number;
  at: string;
  actor_email: string | null;
  entity: string;
  row_key: string;
  operation: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
}

/** Редактируемая строка документа на экране проверки. Числа — строками, как их вводит пользователь. */
export interface DraftLine {
  candidate?: string;
  savedId?: string;
  meta?: LineMeta;
  key: string;
  rawName: string;
  productId: string | null;
  notGoods: boolean;
  /** Товар, которого ещё нет в справочнике: будет создан при сохранении. */
  newProduct?: { name: string; unit: BaseUnit };
  docQuantity: string;
  docUnit: string;
  baseQuantity: string;
  lineTotal: string;
}

/** Редактируемый черновик на экране проверки. */
export interface Draft {
  key: string;
  expectedVersion?: string;
  id?: string; // задан при редактировании существующей записи
  date: string;
  amount: string;
  vendor: string;
  vendorInn?: string;
  description: string;
  documentNumber: string;
  categoryId: string;
  sourceType: SourceType;
  sourceFileName: string;
  sourceHash?: string;
  importKey?: string;
  aiConfidence: Confidence;
  isPurchase: boolean;
  /** Пользователь сам ставил или снимал «Покупка товара» — больше не переключаем автоматически. */
  purchaseTouched?: boolean;
  lines: DraftLine[];
  /** Позиции меняли на экране проверки — только тогда у сохранённого расхода они перезаписываются. */
  linesDirty?: boolean;
  savedLines?: ExpenseLine[];
}

export type PeriodPreset = 'thisMonth' | 'lastMonth' | 'quarter' | 'year' | 'all' | 'custom';

export interface Filter {
  preset: PeriodPreset;
  from: string;
  to: string;
  categoryIds: string[];
  search: string;
}

export interface AppUser {
  uid: string;
  name: string;
  email: string;
}

export interface PlannedPurchaseInput {
  title: string;
  group: string;
  tags: string[];
  dueDate: string | null;
}

export interface PlannedPurchase extends PlannedPurchaseInput {
  id: string;
  ordered: boolean;
}

export interface PurchaseComment {
  id: string;
  purchaseId: string;
  body: string;
  author: string;
  createdAt: number;
}

export interface TripStop {
  id: string;
  place: string;
  address: string;
  details: string;
}

export interface TripInput {
  title: string;
  date: string | null;
  stops: TripStop[];
}

export interface Trip extends TripInput {
  id: string;
  revision: string;
}

export interface SplitRequest {
  op: string;
  src: string;
  dest: string;
  title: string;
  ids: string[];
}
export interface ModelMove {
  id: string;
  actor: string | null;
  moved_at: string;
}
export interface DataStore {
  splitModel(request: SplitRequest): Promise<void>;
  undoSplit(op: string): Promise<void>;
  modelMoves(id: string): Promise<ModelMove[]>;
  subscribePlannedPurchases(cb: (items: PlannedPurchase[]) => void, onError: (e: unknown) => void): () => void;
  subscribeTrips(cb: (items: Trip[]) => void, onError: (e: unknown) => void): () => void;
  addPlannedPurchase(input: PlannedPurchaseInput): Promise<void>;
  updatePlannedPurchase(id: string, patch: Partial<Omit<PlannedPurchase, 'id'>>): Promise<void>;
  deletePlannedPurchase(id: string): Promise<void>;
  subscribePurchaseComments(purchaseId: string, cb: (items: PurchaseComment[]) => void, onError: (error: unknown) => void): () => void;
  addPurchaseComment(purchaseId: string, body: string): Promise<PurchaseComment>;
  saveTrip(input: TripInput, existing?: Pick<Trip, 'id' | 'revision'>): Promise<void>;
  deleteTrip(trip: Pick<Trip, 'id' | 'revision'>): Promise<void>;
  /** Создаёт базовые направления при первом входе. */
  init(): Promise<LedgerRole>;
  subscribeCategories(cb: (items: Category[]) => void, onError: (e: unknown) => void): () => void;
  subscribeExpenses(cb: (items: Expense[]) => void, onError: (e: unknown) => void): () => void;
  addExpenses(items: ExpenseInput[], newProducts?: NewInvoiceProduct[]): Promise<void>;
  updateExpense(id: string, patch: Partial<ExpenseInput>, edit?: InvoiceEdit): Promise<void>;
  setExpenseArchived(id: string, archived: boolean): Promise<void>;
  listArchivedExpenses(page?: number): Promise<Expense[]>;
  listLedgerAudit(): Promise<LedgerAuditEntry[]>;
  hasOriginalReference(hash: string): Promise<boolean>;
  addCategory(data: { name: string; color: string; monthlyBudget: number | null }): Promise<void>;
  /** При переименовании обновляет и денормализованное название в расходах. */
  updateCategory(id: string, patch: { name?: string; color?: string; monthlyBudget?: number | null }): Promise<void>;
  deleteCategory(id: string): Promise<void>;
  /** Ключи пар pairKey(a, b), отмеченных «Не дубль». */
  subscribeDismissals(cb: (keys: Set<string>) => void, onError: (e: unknown) => void): () => void;
  dismissDuplicate(a: string, b: string): Promise<void>;
  /** Ставит или снимает отметку «Получено» (дата и почта текущего пользователя). */
  setReceived(id: string, received: boolean): Promise<void>;
  subscribeProducts(cb: (items: Product[]) => void, onError: (e: unknown) => void): () => void;
  subscribeLines(cb: (items: ExpenseLine[]) => void, onError: (e: unknown) => void): () => void;
  addProduct(p: { name: string; unit: BaseUnit; aliases?: string[] }): Promise<Product>;
  updateProduct(id: string, patch: { name?: string; unit?: BaseUnit; aliases?: string[] }): Promise<void>;
  deleteProduct(id: string): Promise<void>;
  /** Переносит позиции и алиасы товара fromId в intoId и удаляет fromId. */
  mergeProducts(fromId: string, intoId: string): Promise<void>;
}
