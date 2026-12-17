import { useRef, useState } from 'react';
import type { Category, Expense } from '../types';
import { sumAmounts } from '../lib/filters';
import { SOURCE_LABEL, formatDate, formatRub } from '../lib/format';

export function Registry({
  expenses: all,
  split,
  vatGaps,
  categories,
  limit,
  loading,
  onChangeCategory,
  onOpen,
  onView,
  onDelete,
  onShowAll,
}: {
  expenses: Expense[];
  split?: { today: string; actual: Expense[]; future: Expense[] };
  vatGaps?: ReadonlyMap<string,{count:number;first:string}>;
  categories: Category[];
  limit?: number;
  loading?: boolean;
  onChangeCategory: (e: Expense, categoryId: string) => void;
  onOpen: (e: Expense, lineId?:string, focusVat?:boolean) => void;
  onView?: (id: string) => void;
  onDelete?: (e: Expense) => void;
  onShowAll?: () => void;
}) {
  const [page, setPage] = useState(0);
  const [part, setPart] = useState<'all' | 'actual' | 'future'>('all');
  const selected = split && (part === 'all' || split[part].length) ? part : 'all';
  const [taxOnly,setTaxOnly] = useState(false);
  const scope = split && selected !== 'all' ? split[selected] : all;
  const withGaps = vatGaps ? scope.filter(e=>vatGaps.has(e.id)) : [];
  const expenses = taxOnly ? withGaps : scope;
  const registry = useRef<HTMLElement>(null);
  const pageSize = limit ?? 40;
  const pageCount = Math.ceil(expenses.length / pageSize);
  const current = limit ? 0 : Math.min(page, Math.max(0, pageCount - 1));
  const start = current * pageSize;
  const rows = expenses.slice(start, start + pageSize);
  const go = (next: number) => {
    setPage(next);
    registry.current?.scrollIntoView({block:'start'});
    registry.current?.focus({preventScroll:true});
  };
  const navigation = !loading && !limit && pageCount > 1 && (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button type="button" className="btn" aria-label="Предыдущая страница реестра" disabled={current === 0} onClick={() => go(current - 1)}>Назад</button>
      <label className="inline-flex items-center gap-1">
        <select className="field w-auto" aria-label="Страница реестра" value={current} onChange={(e) => go(Number(e.target.value))}>
          {Array.from({ length: pageCount }, (_, index) => <option key={index} value={index}>{index+1}</option>)}
        </select>
        <span>из {pageCount}</span>
      </label>
      <button type="button" className="btn" aria-label="Следующая страница реестра" disabled={current + 1 >= pageCount} onClick={() => go(current + 1)}>Далее</button>
    </div>
  );

  return (
    <section ref={registry} tabIndex={-1} aria-label={limit ? 'Недавние документы' : 'Документы за период'} className="card scroll-mt-24 overflow-hidden">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <h2 className="text-base font-bold">{limit ? 'Последние документы' : 'Реестр'}</h2>
        {!split && <span className="text-sm text-slate-600 tabular-nums">
          Документов: {scope.length} · {formatRub(sumAmounts(scope))}
        </span>}
        {navigation && <div className="ml-auto">{navigation}</div>}
      </header>
      {split && !loading && <div className="grid gap-2 border-b border-line p-3 text-sm sm:grid-cols-3" role="group" aria-label="Дата учёта документов">
        {([
          ['all', 'Все документы', all],
          ['actual', 'В Excel по ' + formatDate(split.today), split.actual],
          ['future', 'Будущие даты', split.future],
        ] as const).map(([id, label, list]) => (
          <button key={id} type="button" aria-pressed={selected === id} disabled={!list.length}
            className={'min-w-0 rounded-lg border px-3 py-2 text-left tabular-nums ' + (selected === id
              ? 'border-accent bg-blue-50 text-accent' : 'border-line text-slate-600 hover:bg-slate-50')}
            onClick={() => { setPart(id); setTaxOnly(false); setPage(0); }}>
            <span>{label} · {list.length}</span>
            <strong className="wrap-anywhere block">{formatRub(sumAmounts(list))}</strong>
          </button>
        ))}
        <p className="text-slate-600 sm:col-span-3">Документы с будущей датой попадут в обзор и Excel в день, указанный в документе (МСК).</p>
      </div>}

      {!loading && (withGaps.length > 0 || taxOnly) && <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2 text-sm">
        <label className="flex min-h-9 cursor-pointer items-center gap-2">
          <input type="checkbox" className="size-4 accent-accent" checked={taxOnly}
            onChange={e=>{setTaxOnly(e.target.checked);setPage(0);}} />
          Только с пропусками НДС · {withGaps.length}
        </label>
        {taxOnly && <span className="text-slate-600">Не указана ставка или неясно, входит ли налог в сумму. Фильтр меняет только список.</span>}
      </div>}
      {loading ? (
        <div className="flex flex-col gap-3 p-4" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-6 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="px-4 py-9 text-center text-sm text-slate-600">{taxOnly ? 'Все ставки и условия НДС заполнены.' : 'Документы за выбранный период не найдены.'}</div>
      ) : (
        <div className="table-scroll registry-wrap" role="region" tabIndex={0} aria-label="Реестр документов">
          <table className="registry-table w-full min-w-[800px] text-sm" role="table">
            <thead>
              <tr className="table-head border-b border-line text-left text-xs font-semibold" role="row">
                <th scope="col" className="w-28 px-4 py-2.5 font-semibold">Дата</th>
                <th scope="col" className="px-4 py-2.5 font-semibold">Контрагент · назначение</th>
                <th scope="col" className="w-44 px-4 py-2.5 font-semibold">Направление</th>
                <th scope="col" className="w-32 px-4 py-2.5 text-right font-semibold">Сумма</th>
                <th scope="col" className="w-32 px-4 py-2.5 font-semibold">Статус</th>
                <th scope="col" className="w-24 px-4 py-2.5"><span className="sr-only">Действия</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-b border-line last:border-b-0 hover:bg-slate-50/60" role="row">
                  <td className="registry-date num px-4 py-2.5 align-top text-[13px] text-slate-600" role="cell">
                    {formatDate(e.date)}{split && e.date > split.today && <span className="block font-sans font-medium text-warn">Будущая дата</span>}
                  </td>
                  <td className="registry-partner max-w-0 px-4 py-2.5 align-top" role="cell">
                    <button className="registry-open link block max-w-full truncate text-left font-semibold" onClick={() => onOpen(e)}>
                      {e.vendor || 'Без контрагента'} <span className="sr-only">· открыть документ</span>
                    </button>
                    <div className="truncate text-[13px] text-slate-600">
                      {[e.description, e.documentNumber && `№ ${e.documentNumber}`, SOURCE_LABEL[e.sourceType]].filter(Boolean).join(' · ')}
                    </div>
                    {taxOnly && <button type="button" className="link min-h-9 text-[13px]" onClick={()=>onOpen(e,vatGaps?.get(e.id)?.first,true)}>
                      Уточнить НДС · {vatGaps?.get(e.id)?.count}
                    </button>}
                  </td>
                  <td className="registry-category px-4 py-2 align-top" role="cell">
                    <select
                      aria-label={`Направление: ${e.vendor}`}
                      className="h-8 w-full cursor-pointer rounded border border-transparent bg-transparent px-1 text-sm hover:border-line focus:border-accent focus:outline-none"
                      value={categories.some((c) => c.id === e.categoryId) ? e.categoryId : ''}
                      onChange={(ev) => onChangeCategory(e, ev.target.value)}
                    >
                      {!categories.some((c) => c.id === e.categoryId) && <option value="">{e.categoryName} (удалено)</option>}
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="registry-amount num px-4 py-2.5 text-right align-top font-semibold whitespace-nowrap" role="cell">{formatRub(e.amount)}</td>
                  <td className="registry-status px-4 py-2.5 align-top text-[13px] whitespace-nowrap" role="cell">
                    {!e.isPurchase ? (
                      <span className="text-slate-400">—</span>
                    ) : e.receivedAt ? (
                      <span title={e.receivedByEmail}>
                        <span className="price-status" data-tone="down">Получено</span> <span className="num text-slate-600">{new Date(e.receivedAt).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}</span>
                      </span>
                    ) : (
                      <span className="price-status" data-tone="up">Ожидает</span>
                    )}
                  </td>
                  <td className="registry-actions px-4 py-2.5 text-right align-top whitespace-nowrap" role="cell">
                    <div className="flex flex-wrap justify-end gap-x-3">
                      {onView && <button className="link" onClick={() => onView(e.id)}>Просмотр</button>}
                      {onDelete && <button className="link" onClick={() => onDelete(e)}>В архив</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {navigation && <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5">
        <span className="text-sm tabular-nums text-slate-600" role="status">{start + 1}–{start + rows.length} из {expenses.length}</span>
        {navigation}
      </footer>}
      {limit && expenses.length > limit && onShowAll && (
        <footer className="border-t border-line px-4 py-2.5">
          <button className="link" onClick={onShowAll}>
            Показать все {expenses.length}
          </button>
        </footer>
      )}
    </section>
  );
}
