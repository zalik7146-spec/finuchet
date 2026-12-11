import { useMemo, useState } from 'react';
import { formatDate, priceText } from '../lib/format';
import type { PositionHistory } from '../lib/positionHistory';
import { HistoryChart, PriceChange, priceDirection } from './PriceReport';
import { Modal } from './ui';

const filters = { all: 'Все', up: 'Подорожали', down: 'Подешевели' } as const;
const pageSize = 5;

export function LatestPrices({ series, documentIds, onOpenDocument, onOpenHistory }: {
  series: PositionHistory[];
  documentIds: ReadonlySet<string>;
  onOpenDocument: (id: string) => void;
  onOpenHistory: () => void;
}) {
  const [filter, setFilter] = useState<keyof typeof filters>('all');
  const [limit, setLimit] = useState(pageSize);
  const [selection, setSelection] = useState<{ seriesId: string; documentId: string } | null>(null);
  const rows = useMemo(() => series.flatMap((position) => {
    let index = position.history.length - 1;
    while (index >= 0 && !documentIds.has(position.history[index].doc.id)) index--;
    if (index < 0) return [];
    const point = position.history[index];
    return [{ position, point, previous: position.history[index - 1], movement: priceDirection(point.delta) }];
  }).sort((a, b) =>
    b.point.doc.date.localeCompare(a.point.doc.date) ||
    b.point.doc.createdAt - a.point.doc.createdAt ||
    a.position.name.localeCompare(b.position.name, 'ru'),
  ), [series, documentIds]);
  const counts = { all: rows.length, up: 0, down: 0 };
  const nameCounts = new Map<string, number>();
  for (const { movement, position } of rows) {
    if (movement === 'up' || movement === 'down') counts[movement]++;
    nameCounts.set(position.name, (nameCounts.get(position.name) ?? 0) + 1);
  }
  const visible = filter === 'all' ? rows : rows.filter((row) => row.movement === filter);
  const selected = selection && series.find((item) => item.id === selection.seriesId);

  return (
    <section className="card min-w-0" aria-labelledby="latest-prices-title">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div>
          <h2 id="latest-prices-title" className="text-xl font-bold tracking-tight">Последние закупки</h2>
          <p className="mt-0.5 text-sm text-slate-600">К предыдущей сопоставимой цене</p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Изменения в последних закупках">
          {(Object.keys(filters) as (keyof typeof filters)[]).map((key) => (
            <button key={key} type="button" className="btn price-filter"
              aria-pressed={key === filter} onClick={() => { setFilter(key); setLimit(pageSize); }}>
              {filters[key]} <span className="tabular-nums">{counts[key]}</span>
            </button>
          ))}
        </div>
      </div>
      {visible.length > 0 ? <>
        <div className="latest-price-grid latest-price-heading" aria-hidden="true">
          <span>Товар или услуга</span><span>Было → Стало</span><span>Изменение</span>
        </div>
        <ul className="divide-y divide-line">
          {visible.slice(0, limit).map(({ position, point, previous }) => (
            <li key={position.id}>
              <button type="button" className="latest-price-grid latest-price-row" aria-haspopup="dialog"
                onClick={() => setSelection({ seriesId: position.id, documentId: point.doc.id })}>
                <span className="latest-price-name min-w-0">
                  <strong className="block wrap-anywhere text-base sm:text-lg">{position.name}</strong>
                  <span className="block wrap-anywhere text-sm text-slate-600">
                    {formatDate(point.doc.date)} · {point.doc.vendor}
                  </span>
                  {position.terms && (nameCounts.get(position.name) ?? 0) > 1 && <span className="block wrap-anywhere text-xs text-slate-600">{position.terms}</span>}
                </span>
                <span className="latest-price-values text-left tabular-nums">
                  <span>
                    {previous && <span className="text-sm text-slate-600">{priceText(previous.price)} → </span>}
                    <strong className="text-base sm:text-lg">{priceText(point.price)}</strong>
                    <span className="ml-1 text-sm text-slate-600">₽/{position.unit}</span>
                  </span>
                  {previous && (
                    <span className="block text-xs text-slate-500">
                      было {formatDate(previous.doc.date)}
                      {previous.doc.vendor && previous.doc.vendor !== point.doc.vendor ? ` · ${previous.doc.vendor}` : ''}
                    </span>
                  )}
                </span>
                <span className="latest-price-status text-left text-sm">
                  <PriceChange point={point} unit={position.unit} compact />
                </span>
                <span className="latest-price-chevron grid size-8 place-items-center rounded-lg bg-blue-50 text-lg text-accent" aria-hidden="true">›</span>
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
            siblings={selected.family ? series.filter((item) => item.family === selected.family) : [selected]}
            initialDocumentId={selection.documentId}
            onOpenDocument={onOpenDocument}
          />
        </Modal>
      )}
    </section>
  );
}
