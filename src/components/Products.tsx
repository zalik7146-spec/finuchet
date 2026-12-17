import { useMemo, useState } from 'react';
import type { ProductSummary } from '../lib/prices';
import { changeText, formatDate, formatRub, unitRub } from '../lib/format';

type SortKey = 'name' | 'change' | 'total';

const fmtQty = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 3 });

/** Справочник товаров: последняя цена, её изменение, сколько куплено за период. */
export function Products({
  summaries,
  periodLabel,
  initialSort = 'name',
  onOpen,
}: {
  summaries: ProductSummary[];
  periodLabel: string;
  initialSort?: SortKey;
  onOpen: (productId: string) => void;
}) {
  const [sort, setSort] = useState<SortKey>(initialSort);
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? summaries.filter((s) => s.product.name.toLowerCase().includes(q) || s.product.aliases.some((a) => a.toLowerCase().includes(q)))
      : summaries;
    return [...filtered].sort((a, b) => {
      if (sort === 'change') return (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity);
      if (sort === 'total') return b.boughtTotal - a.boughtTotal;
      return a.product.name.localeCompare(b.product.name, 'ru');
    });
  }, [summaries, sort, query]);

  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-base font-bold">Справочник товаров</h2>
          <p className="text-sm text-slate-600">Покупки за период {periodLabel}</p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <input type="search" className="field min-w-0 flex-1 sm:w-44" placeholder="Поиск товара" aria-label="Поиск товара"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="field w-auto max-w-full" value={sort} aria-label="Сортировка товаров" onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="name">По названию</option><option value="change">По росту цены</option><option value="total">По сумме закупок</option>
          </select>
        </div>
      </header>

      {summaries.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-slate-400">
          Справочник пока пуст. Товары появятся, когда вы сохраните первый счёт с позициями.
        </div>
      ) : !rows.length ? (
        <p className="px-4 py-9 text-center text-sm text-slate-600">По этому запросу товаров нет.</p>
      ) : (
        <div className="table-scroll adaptable-table-region" role="region" tabIndex={0} aria-label="Таблица товаров">
          <table className="adaptable-table w-full min-w-[760px] text-sm" role="table">
            <thead>
              <tr className="table-head border-b border-line text-left text-xs">
                <th scope="col" className="px-4 py-2 font-semibold" aria-sort={sort === 'name' ? 'ascending' : undefined}>Товар</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">Последняя цена</th>
                <th scope="col" className="px-4 py-2 font-semibold">Поставщик · дата</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold" aria-sort={sort === 'change' ? 'descending' : undefined}>Изменение</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold" aria-sort={sort === 'total' ? 'descending' : undefined}>Куплено за период</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ product: p, last, multiplePrices, changePct, boughtQuantity, documentQuantities, missingQuantityCount, boughtTotal }) => (
                <tr key={p.id} className="cursor-pointer border-b border-line last:border-b-0 hover:bg-slate-50/60" onClick={() => onOpen(p.id)}>
                  <td className="table-row-main px-4 py-2.5">
                    <button className="link text-left font-semibold" onClick={(event) => { event.stopPropagation(); onOpen(p.id); }}>
                      {p.name}
                    </button>
                    <span className="text-slate-400"> · {p.unit}</span>
                  </td>
                  <td className="num px-4 py-2.5 text-right" data-label="Последняя цена">{multiplePrices ? <button className="link" onClick={event=>{ event.stopPropagation(); onOpen(p.id); }}>Цены · {multiplePrices.count}</button> : last ? `${unitRub(last.unitPrice)}/${p.unit}` : '—'}</td>
                  <td className="px-4 py-2.5 text-[13px] text-slate-600" data-label="Поставщик">
                    {multiplePrices ? <span className="num">{formatDate(multiplePrices.date)}</span> : last ? (
                      <>
                        {last.vendor} · <span className="num">{formatDate(last.date)}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td
                    data-label="Изменение"
                    className={`num px-4 py-2.5 text-right whitespace-nowrap ${
                      changePct === null ? 'text-slate-500' : changePct > 0 ? 'text-warn' : changePct < 0 ? 'text-ok' : 'text-slate-600'
                    }`}
                  >
                    {changePct === null ? '—' : changeText(changePct)}
                  </td>
                  <td className="num px-4 py-2.5 text-right" data-label="Куплено за период">
                    {boughtTotal > 0 || boughtQuantity > 0 || documentQuantities.length > 0 || missingQuantityCount > 0 ? (
                      <>
                        {boughtQuantity > 0 && <div>{fmtQty(boughtQuantity)} {p.unit}</div>}
                        {documentQuantities.length > 0 && (
                          <div className="whitespace-normal text-xs text-slate-600">
                            По документам · {documentQuantities.map(({ unit, quantity }) => `${fmtQty(quantity)} ${unit}`).join(', ')}
                            {' · требует проверки'}
                          </div>
                        )}
                        {missingQuantityCount > 0 && (
                          <div className="text-xs text-slate-600">Уточнить количество или единицу · строк: {missingQuantityCount}</div>
                        )}
                        <div>{formatRub(boughtTotal)}</div>
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
