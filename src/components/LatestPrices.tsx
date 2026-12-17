import { useMemo, useState } from 'react';
import { formatDate, historyPriceText } from '../lib/format';
import { SupplierNotice, SupplierSwitch, type SupplierScope } from './SupplierScope';
import { dayTitle, inScopeOnDate, previousForPrice, type PositionHistory } from '../lib/positionHistory';
import { HistoryChart, PriceChange, priceDirection } from './PriceReport';
import { Modal } from './ui';

const filters = { changes: 'Изменились', up: 'Подорожали', down: 'Подешевели', all: 'Все' } as const;
const pageSize = 5;

export function LatestPrices({ series, documentIds, onOpenDocument, onOpenHistory, scope }: {
  scope: SupplierScope;
  series: PositionHistory[];
  documentIds: ReadonlySet<string>;
  onOpenDocument: (id: string) => void;
  onOpenHistory: () => void;
}) {
  const [chosen, setFilter] = useState<keyof typeof filters | null>(null);
  const [category, setCategory] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [selection, setSelection] = useState<{ seriesId: string; documentId: string } | null>(null);
  const purchases = useMemo(() => series.flatMap((position) => {
    if (position.service) return [];
    const match = inScopeOnDate(position,documentIds);
    if (!match) return [];
    const {point,index} = match;
    return [{ position:match.series, point, previous: previousForPrice(position.history,index), movement: priceDirection(point.delta) }];
  }).sort((a, b) =>
    b.point.doc.date.localeCompare(a.point.doc.date) ||
    b.point.doc.createdAt - a.point.doc.createdAt ||
    a.position.name.localeCompare(b.position.name, 'ru'),
  ), [series, documentIds]);
  const categories = [...new Set(purchases.flatMap(r => r.point.category ? [r.point.category] : []))].sort((a,b) => a.localeCompare(b,'ru'));
  const selectedCategory = categories.includes(category) ? category : '';
  const rows = selectedCategory ? purchases.filter(r => r.point.category === selectedCategory) : purchases;
  const counts = { all: rows.length, changes: 0, up: 0, down: 0 };
  const nameCounts = new Map<string, number>();
  for (const { movement, position } of rows) {
    if (movement === 'up' || movement === 'down') { counts[movement]++; counts.changes++; }
    nameCounts.set(position.name, (nameCounts.get(position.name) ?? 0) + 1);
  }
  const filter = chosen ?? (counts.changes ? 'changes' : 'all');
  const visible = filter === 'all' ? rows : rows.filter(row => filter === 'changes'
    ? row.movement === 'up' || row.movement === 'down' : row.movement === filter);
  const selected = selection && purchases.find(({position}) => position.id === selection.seriesId)?.position;

  return (
    <section className="card latest-list min-w-0" aria-labelledby="latest-prices-title">
      <header className="px-4 pt-4 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="latest-prices-title" className="text-xl font-bold tracking-tight">Изменения цен</h2>
          <SupplierSwitch scope={{...scope,choose:same=>{
            if (same===scope.same) return;
            setFilter(null);setLimit(pageSize);setSelection(null);scope.choose(same);
          }}} />
        </div>
        <div className="latest-controls">
          <div className="latest-filter-row flex flex-wrap gap-1.5" role="group" aria-label="Изменения в последних закупках">
            {(Object.keys(filters) as (keyof typeof filters)[]).map((key) => (
              <button key={key} type="button" className="btn price-filter" data-direction={key}
                aria-pressed={key === filter} onClick={() => { setFilter(key); setLimit(pageSize); }}>
                {filters[key]} <span className="tabular-nums">{counts[key]}</span>
              </button>
            ))}
          </div>
          {categories.length > 1 && <select className="field" aria-label="Категория в изменениях цен" value={selectedCategory}
            onChange={e => {setCategory(e.target.value); setLimit(pageSize); setFilter(null);}}>
            <option value="">Все категории</option>
            {categories.map(name => <option key={name}>{name}</option>)}
          </select>}
        </div>
      </header>
      {visible.length > 0 ? <>
        <div className="latest-price-grid latest-price-heading" aria-hidden="true">
          <span>Последняя закупка</span><span>Было → Стало</span><span>Разница</span>
        </div>
        <ul className="divide-y divide-line">
          {visible.slice(0, limit).map(({ position, point, previous }) => (
            <li key={position.id}>
              <button type="button" className="latest-price-grid latest-price-row" aria-haspopup="dialog"
                onClick={() => setSelection({ seriesId: position.id, documentId: point.doc.id })}>
                <span className="latest-price-name min-w-0">
                  <strong className="block wrap-anywhere text-base sm:text-lg">{position.name}</strong>
                  <span className="block wrap-anywhere text-sm text-slate-600">
                    {formatDate(point.doc.date)} · {dayTitle(point)}
                  </span>
                  <SupplierNotice point={point} previous={previous} unit={position.unit}/>
                  {position.terms && (position.marking || (nameCounts.get(position.name) ?? 0) > 1 || position.terms.includes('НДС')) && <span className="block wrap-anywhere text-sm text-slate-600">{position.terms}</span>}
                </span>
                <span className="latest-price-values text-left tabular-nums">
                  <span>
                    {previous && <span className="text-sm text-slate-600">{historyPriceText(previous.price,point.price,point.delta)} → </span>}
                    <strong className="text-base sm:text-lg">{historyPriceText(point.price,previous?.price,point.delta)}</strong>
                    <span className="ml-1 text-sm text-slate-600">₽/{position.unit}</span>
                  </span>
                  {previous && (
                    <span className="block text-xs text-slate-500">
                      было {formatDate(previous.doc.date)}
                      {previous.purchases || dayTitle(previous) !== dayTitle(point) ? ' · ' + dayTitle(previous) : ''}
                    </span>
                  )}
                </span>
                <span className="latest-price-status text-left text-sm">
                  <PriceChange point={point} unit={position.unit} compact amount />
                </span>
                <span className="latest-price-chevron grid place-items-center rounded-lg bg-blue-50 text-lg text-accent" aria-hidden="true">›</span>
              </button>
            </li>
          ))}
        </ul>
      </> : (
        <p className="border-t border-line px-4 py-5 text-sm text-slate-600" role="status">
          {rows.length ? 'За выбранный период таких изменений нет.' : 'В этом срезе нет закупок с ценой за единицу.'}
        </p>
      )}
      {series.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 border-t border-line px-4 py-1.5">
          {visible.length > limit && <button className="link mr-auto min-h-9" onClick={() => setLimit(limit + pageSize)}>Показать ещё</button>}
          <button className="link min-h-9" onClick={onOpenHistory}>Вся история цен</button>
        </div>
      )}
      {selected && selection && (
        <Modal title={selected.name} onClose={() => setSelection(null)} width="max-w-2xl" drawer="right">
          <HistoryChart
            initial={selected}
            siblings={selected.family ? series.filter((item) => item.family === selected.family).map(s=>s.id===selected.id ? selected : s) : [selected]}
            initialDocumentId={selection.documentId}
            onOpenDocument={onOpenDocument}
          />
        </Modal>
      )}
    </section>
  );
}
