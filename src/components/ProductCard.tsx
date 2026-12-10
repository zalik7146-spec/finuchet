import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { BASE_UNITS, type BaseUnit, type Expense, type ExpenseLine, type DataStore, type ModelMove, type Product } from '../types';
import { comparisonIssue, conflictingModels, conflictingProductIds } from '../lib/modelIdentity';
import { pricePoints, priceImpacts, type PurchasePrice, type PricePoint } from '../lib/prices';
import { PALETTE } from '../lib/defaults';
import { formatDate, formatRub } from '../lib/format';
import { PriceComparison } from './PriceComparison';
import { supplierDisplayName } from '../lib/suppliers';
import { invoicePriceWarning, type invoicePriceWarnings } from '../lib/documentReview';
import type { PriceImpact } from '../lib/prices';
import { reconcileDocuments } from '../lib/reconciliation';
import { Confirm, Label, Modal } from './ui';

const DAY = 86_400_000;
const toTime = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Карточка товара: график цены за единицу, закупки, правка, объединение и удаление. */
export function ProductCard({
  product,
  products,
  points,
  priceWarnings,
  lines,
  expenses,
  store,
  run,
  onOpenExpense,
  onSave,
  onMerge,
  onDelete,
  onClose,
}: {
  product: Product;
  products: Product[];
  points: PurchasePrice[];
  priceWarnings: ReturnType<typeof invoicePriceWarnings>;
  lines: ExpenseLine[];
  expenses: Expense[];
  store: DataStore;
  run: (action: () => Promise<void>, msg?: string) => Promise<boolean>;
  onOpenExpense: (expenseId: string) => void;
  onSave: (patch: { name: string; unit: BaseUnit; aliases: string[] }) => Promise<boolean>;
  onMerge: (intoId: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onClose: () => void;
}) {
  const history = useMemo(
    () => points.filter((p) => p.productId === product.id).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    [points, product.id],
  );
  const series = useMemo(() => {
    const vendors = new Map<string, (PurchasePrice & { t: number })[]>();
    for (const p of history) {
      const key = p.vendorId ?? p.vendor;
      const points = vendors.get(key) ?? [];
      points.push({ ...p, t: toTime(p.date) });
      vendors.set(key, points);
    }
    return [...vendors].map(([key, data], i) => ({
      key,
      vendor: supplierDisplayName(data[0].vendor),
      color: PALETTE[i % PALETTE.length],
      data,
    }));
  }, [history]);

  const [name, setName] = useState(product.name);
  const [unit, setUnit] = useState<BaseUnit>(product.unit);
  const [aliases, setAliases] = useState(product.aliases.join('\n'));
  const [mergeInto, setMergeInto] = useState('');
  const [confirm, setConfirm] = useState<'merge' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = name !== product.name || unit !== product.unit || aliases !== product.aliases.join('\n');
  const target = products.find((p) => p.id === mergeInto);

  const [comparison, setComparison] = useState<PriceImpact | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [destination, setDestination] = useState('');
  const [newName, setNewName] = useState('');
  const [moves, setMoves] = useState<ModelMove[]>([]);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    let active = true;
    store
      .modelMoves(product.id)
      .then((m) => {
        if (active) setMoves(m);
      })
      .catch((e) => {
        if (active) setLoadError(String(e));
      });
    return () => {
      active = false;
    };
  }, [store, product.id, lines]);
  const rows = lines.filter((l) => l.productId === product.id);
  const docs = new Map(expenses.map((e) => [e.id, e]));
  const documentCount = new Set(rows.filter((line) => docs.has(line.expenseId)).map((line) => line.expenseId)).size;
  const conflicts = useMemo(() => conflictingProductIds(lines, products), [lines, products]);
  const unresolved = rows.flatMap((line) => {
    const document = docs.get(line.expenseId);
    const reason = invoicePriceWarning(priceWarnings, line.expenseId) || comparisonIssue(line, product, conflicts, document);
    return document && reason ? [{ line, document, reason }] : [];
  });
  const ids = new Set(expenses.map((e) => e.id));
  const modelPoints = points.filter((p) => p.productId === product.id);
  const company = priceImpacts(modelPoints, [product], ids);
  const supplier = priceImpacts(modelPoints, [product], ids, 'vendor');
  const preview = useMemo(() => {
    if (!selected.length) return [];
    const target = products.find((p) => p.id === destination) ?? { ...product, id: 'preview', aliases: [], name: newName || 'Новая модель' };
    const names = new Set(rows.filter((l) => selected.includes(l.id)).map((l) => l.rawName));
    const catalog = [
      { ...product, aliases: product.aliases.filter((a) => !names.has(a) || rows.some((l) => !selected.includes(l.id) && l.rawName === a)) },
      target,
    ];
    const moved = new Set(selected);
    const revised = lines
      .filter((l) => l.productId === product.id || l.productId === target.id)
      .map((l) => (moved.has(l.id) ? { ...l, productId: target.id, meta: { ...l.meta, confirmed: true } } : l));
    const conflicts = conflictingProductIds(revised, catalog);
    const reconciliations = reconcileDocuments(expenses, lines);
    const eligible = revised.filter(
      (l) =>
        !priceWarnings.has(l.expenseId) && reconciliations.get(l.expenseId)?.status === 'exact' && !comparisonIssue(
          l,
          catalog.find((p) => p.id === l.productId),
          conflicts,
        ),
    );
    const ids = new Set(expenses.map((e) => e.id));
    const before = priceImpacts(points, catalog, ids),
      after = priceImpacts(pricePoints(eligible, expenses), catalog, ids);
    return catalog.map((p) => ({
      name: p.name,
      before: before.filter((r) => r.product.id === p.id).reduce((v, r) => v + r.amount, 0),
      after: after.filter((r) => r.product.id === p.id).reduce((v, r) => v + r.amount, 0),
    }));
  }, [selected, destination, newName, lines, expenses, points, product, products, priceWarnings]);

  const act = async (fn: () => Promise<boolean>) => {
    setBusy(true);
    try {
      if (await fn()) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={product.name} subtitle={`Документов: ${documentCount} · сопоставимых цен за ${product.unit}: ${history.length}`} onClose={onClose}>
      <div className="px-5 py-4">
        {history.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-600">{documentCount ? 'Пока нет сопоставимых цен по зарегистрированным документам.' : 'Закупок этого товара пока нет.'}</p>
        ) : (
          <>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E2E8F0" />
                  <XAxis
                    dataKey="t"
                    type="number"
                    scale="time"
                    domain={[(min: number) => min - 3 * DAY, (max: number) => max + 3 * DAY]}
                    tickFormatter={(t: number) => new Date(t).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}
                    tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                  />
                  <YAxis
                    dataKey="unitPrice"
                    type="number"
                    domain={['auto', 'auto']}
                    width={64}
                    tickFormatter={(v: number) => v.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}
                    tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                  />
                  <ZAxis range={[70, 70]} />
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const p = payload[0].payload as PricePoint;
                      return (
                        <div className="card px-3 py-2 text-xs">
                          <div className="num font-semibold">
                            {formatRub(p.unitPrice)}/{product.unit}
                          </div>
                          <div className="text-slate-600">{p.vendor}</div>
                          <div className="num text-slate-500">
                            {formatDate(p.date)}
                            {p.documentNumber && ` · № ${p.documentNumber}`}
                          </div>
                        </div>
                      );
                    }}
                  />
                  {series.map((s) => (
                    <Scatter
                      key={s.key}
                      name={s.vendor}
                      data={s.data}
                      fill={s.color}
                      isAnimationActive={false}
                      onClick={(d) => onOpenExpense((d as unknown as PricePoint).expenseId)}
                    />
                  ))}
                </ScatterChart>
              </ResponsiveContainer>
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              {series.map((s) => (
                <li key={s.key} className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
                  {s.vendor}
                </li>
              ))}
            </ul>

            <table className="mt-4 w-full text-sm">
              <thead>
                <tr className="table-head border-b border-line text-left text-xs">
                  <th className="py-1.5 font-semibold">Дата</th>
                  <th className="py-1.5 font-semibold">Поставщик · документ</th>
                  <th className="py-1.5 text-right font-semibold">Цена/{product.unit}</th>
                  <th className="w-20" />
                </tr>
              </thead>
              <tbody>
                {history.map((p, i) => (
                  <tr key={`${p.expenseId}-${i}`} className="border-b border-line last:border-b-0">
                    <td className="num py-1.5 text-[13px] text-slate-600">{formatDate(p.date)}</td>
                    <td className="py-1.5">
                      {p.vendor}
                      {p.documentNumber && <span className="text-slate-500"> · № {p.documentNumber}</span>}
                    </td>
                    <td className="num py-1.5 text-right">{formatRub(p.unitPrice)}</td>
                    <td className="py-1.5 text-right">
                      <button className="link" onClick={() => onOpenExpense(p.expenseId)}>
                        Открыть
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>

      <div className="border-t border-line p-4 text-sm sm:p-5">
        <h3 className="font-bold">Сравнение закупок</h3>
        {unresolved.length > 0 && (
          <details className="my-3" open={history.length === 0}>
            <summary>Строки, требующие проверки ({unresolved.length})</summary>
            <ul>
              {unresolved.map(({ line, document, reason }) => (
                <li key={line.id} className="py-1">
                  <button className="link" onClick={() => onOpenExpense(document.id)}>
                    {document.vendor} · {formatDate(document.date)}{document.documentNumber && ' · № ' + document.documentNumber}
                  </button>
                  {' · '}{line.rawName}{line.docQuantity != null && ` · ${line.docQuantity} ${line.docUnit}`}
                  {' · '}{formatRub(line.lineTotal)} · {reason}
                </li>
              ))}
            </ul>
          </details>
        )}
        {modelPoints.map((p) => (
          <details key={p.lineId ?? p.expenseId}>
            <summary>
              {formatDate(p.date)} · {p.rawName} · {p.vendor} · {formatRub(p.unitPrice)}/{product.unit}
            </summary>
            {(
              [
                ['У этого поставщика', supplier],
                ['С предыдущей закупкой предприятия', company],
              ] as const
            ).map(([label, list]) => {
              const row = list.find((r) => r.current === p);
              return (
                <p key={String(label)}>
                  {String(label)} ·{' '}
                  {row ? (
                    <>
                      {row.previous.rawName} · {row.previous.vendor} · № {row.previous.documentNumber} · {formatDate(row.previous.date)} ·{' '}
                      {formatRub(row.previous.unitPrice)} → {formatRub(p.unitPrice)} × {p.quantity} {product.unit} · {row.percent?.toFixed(2) ?? '—'}%
                      · {formatRub(row.amount)}{' '}
                      <button className="link" onClick={() => setComparison(row)}>
                        Сравнить строки
                      </button>
                    </>
                  ) : (
                    'Первая сопоставимая цена'
                  )}
                </p>
              );
            })}
          </details>
        ))}
        <details className="mt-4">
          <summary className="cursor-pointer font-bold">Разделить товар</summary>
          {rows.map((l) => {
            const e = docs.get(l.expenseId);
            return (
              <label key={l.id} className="block py-1">
                <input
                  type="checkbox"
                  checked={selected.includes(l.id)}
                  onChange={(ev) => setSelected(ev.target.checked ? [...selected, l.id] : selected.filter((id) => id !== l.id))}
                />{' '}
                {l.rawName} · {e?.vendor} · {e?.date} · № {e?.documentNumber} · {l.docQuantity} {l.docUnit} ·{' '}
                {l.baseQuantity && !priceWarnings.has(l.expenseId) ? formatRub(l.lineTotal / l.baseQuantity) + '/' + product.unit : 'Цена неизвестна'}
              </label>
            );
          })}
          <label>
            Перенести в
            <select className="field" value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="">Новую модель</option>
              {products
                .filter((p) => p.id !== product.id && p.unit === product.unit)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          {!destination && (
            <input
              className="field"
              aria-label="Название новой модели"
              maxLength={120}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          )}
          <p>
            Будет перенесено {selected.length} из {rows.length} строк ·{' '}
            {rows
              .filter((l) => selected.includes(l.id))
              .map((l) => l.rawName)
              .join(', ')}
          </p>
          {preview.map((p, i) => (
            <p key={i}>
              Влияние цен за всю историю · {p.name} · {formatRub(p.before)} → {formatRub(p.after)}
            </p>
          ))}
          <button
            className="btn"
            disabled={busy || !selected.length || !(destination || newName.trim())}
            onClick={() =>
              act(() =>
                run(
                  () =>
                    store.splitModel({
                      op: crypto.randomUUID(),
                      src: product.id,
                      dest: destination || crypto.randomUUID(),
                      title: newName.trim(),
                      ids: selected,
                    }),
                  'Привязки обновлены',
                ),
              )
            }
          >
            Подтвердить перенос
          </button>
        </details>
        {loadError && <p>{loadError}</p>}
        {moves.map((m) => (
          <p key={m.id}>
            {m.moved_at} · {m.actor || 'Миграция'} ·{' '}
            <button className="link" onClick={() => act(() => run(() => store.undoSplit(m.id), 'Перенос отменён'))}>
              Отменить перенос
            </button>
          </p>
        ))}
      </div>
      <div className="border-t border-line px-5 py-4">
        <h3 className="text-sm font-bold">Товар в справочнике</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_120px]">
          <Label text="Название">
            <input className="field" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </Label>
          <Label text="Единица">
            <select className="field" disabled={rows.length > 0} value={unit} onChange={(e) => setUnit(e.target.value as BaseUnit)}>
              {BASE_UNITS.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </Label>
          <Label text="Другие названия для распознавания, по одному в строке" className="sm:col-span-2">
            <textarea className="field" rows={3} value={aliases} onChange={(e) => setAliases(e.target.value)} />
          </Label>
        </div>
        {unit !== product.unit && history.length > 0 && (
          <p className="mt-2 text-[13px] text-warn">Смена единицы не пересчитывает прошлые закупки: их количество останется в «{product.unit}».</p>
        )}
        <div className="mt-3 flex justify-end">
          <button
            className="btn btn-primary"
            disabled={!dirty || !name.trim() || busy}
            onClick={() =>
              act(() =>
                onSave({
                  name: name.trim(),
                  unit,
                  aliases: [
                    ...new Set(
                      aliases
                        .split('\n')
                        .map((a) => a.trim())
                        .filter(Boolean),
                    ),
                  ],
                }),
              )
            }
          >
            Сохранить
          </button>
        </div>
      </div>

      <div className="border-t border-line px-5 py-4">
        <h3 className="text-sm font-bold">Объединить с другим товаром</h3>
        <p className="mt-1 text-[13px] text-slate-500">
          Если это один и тот же товар, заведённый дважды: закупки перейдут к выбранному, этот товар удалится.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            className="field min-w-0 flex-1 basis-60"
            value={mergeInto}
            onChange={(e) => setMergeInto(e.target.value)}
            aria-label="Товар, с которым объединить"
          >
            <option value="">— выберите товар —</option>
            {products
              .filter((p) => p.id !== product.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.unit})
                </option>
              ))}
          </select>
          <button
            className="btn"
            disabled={
              !target ||
              busy ||
              target.unit !== product.unit ||
              conflictingModels([
                product.name,
                ...product.aliases,
                target.name,
                ...target.aliases,
                ...lines.filter((l) => l.productId === product.id || l.productId === target.id).map((l) => l.rawName),
              ])
            }
            onClick={() => setConfirm('merge')}
          >
            Объединить
          </button>
        </div>
        {target && target.unit !== product.unit && (
          <p className="mt-2 text-[13px] text-warn">
            Единицы разные ({product.unit} и {target.unit}) — цены за единицу после объединения будут несопоставимы.
          </p>
        )}
        <div className="mt-4 text-right">
          {rows.length ? (
            <span className="text-[13px] text-slate-400">Товар с закупками нельзя удалить — только объединить с другим.</span>
          ) : (
            <button className="link link-danger" disabled={busy} onClick={() => setConfirm('delete')}>
              Удалить товар
            </button>
          )}
        </div>
      </div>

      {comparison && <PriceComparison change={comparison} onClose={() => setComparison(null)} />}
      {confirm === 'merge' && target && (
        <Confirm
          title="Объединить товары?"
          text={`Закупки «${product.name}» перейдут к «${target.name}», а «${product.name}» будет удалён.`}
          confirmLabel="Объединить"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            void act(() => onMerge(target.id));
          }}
        />
      )}
      {confirm === 'delete' && (
        <Confirm
          title="Удалить товар?"
          text={`«${product.name}» будет удалён из справочника.`}
          confirmLabel="Удалить"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            void act(onDelete);
          }}
        />
      )}
    </Modal>
  );
}
