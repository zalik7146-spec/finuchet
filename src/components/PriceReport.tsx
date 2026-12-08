import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis, usePlotArea, ZIndexLayer, DefaultZIndexes } from 'recharts';
import type { DocumentPrice, PositionHistory } from '../lib/positionHistory';
import { formatBucket, formatDate } from '../lib/format';

const precision = (n: number, digits: number) =>
  Math.abs(n) > 0 && Math.abs(n) < 10 ** -digits
    ? n.toLocaleString('ru-RU', { maximumSignificantDigits: 2 })
    : n.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const priceText = (n: number) => precision(n, 2);
const signed = (n: number, digits: number) => (n > 0 ? '+' : '') + precision(n, digits);
const direction = (delta: number | null) => delta === null ? 'first' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
const tabs = { all: 'Все', up: 'Подорожали', down: 'Подешевели', flat: 'Без изменений', first: 'Нет предыдущей цены' };
const PAGE_SIZE = 5;

function PriceChange({ point, unit }: { point: DocumentPrice; unit: string }) {
  if (point.delta === null || point.percent === null) return <span className="price-status">Нет предыдущей цены</span>;
  if (point.delta === 0) return <span className="price-status">Без изменений</span>;
  const rising = point.delta > 0;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span className="price-status" data-tone={rising ? 'up' : 'down'}>
        {rising ? 'Подорожало' : 'Подешевело'}
      </span>
      <span className="num">{signed(point.delta, 2)} ₽/{unit} · {signed(point.percent, 1)}%</span>
    </span>
  );
}

function ChartSelection({ count, onSelect }: { count: number; onSelect: (index: number) => void }) {
  const plot = usePlotArea();
  if (!plot?.width) return null;
  return <rect {...plot} fill="transparent" className="cursor-pointer" aria-hidden="true"
    onClick={e => {
      const bounds = e.currentTarget.getBoundingClientRect();
      const fraction = (e.clientX - bounds.left) / bounds.width;
      onSelect(Math.round(Math.max(0, Math.min(1, fraction)) * (count - 1)));
    }} />;
}

const markColor = (mark?: string) => mark === 'ОФ' ? '#2563eb' : mark === 'ФБ' ? '#a21caf' : '#047857';

function MarkedChart({ siblings, series, point, select }: {
  siblings: PositionHistory[]; series: PositionHistory; point: DocumentPrice;
  select: (id: string, docId: string) => void;
}) {
  type Row = { doc: DocumentPrice['doc']; prices: Record<string, number> };
  const documents = new Map<string, Row>();
  for (const sibling of siblings) {
    for (const p of sibling.history) {
      const row = documents.get(p.doc.id) ?? { doc: p.doc, prices: {} };
      row.prices[sibling.marking!] = p.price;
      documents.set(p.doc.id, row);
    }
  }
  const rows = [...documents.values()].sort((a, b) => a.doc.date.localeCompare(b.doc.date) ||
    a.doc.createdAt - b.doc.createdAt || a.doc.id.localeCompare(b.doc.id));
  return <ResponsiveContainer width="100%" height="100%" minWidth={0}>
    <LineChart data={rows} margin={{ top: 12, bottom: 0, left: 0, right: 18 }}>
      <CartesianGrid stroke="#e2e8f0" vertical={false} />
      <XAxis dataKey="doc.id" tickFormatter={id => formatBucket(documents.get(id)!.doc.date)} minTickGap={30} tick={{ fontSize: 11 }} />
      <YAxis width={65} domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
      <Tooltip labelFormatter={id => { const row = documents.get(String(id)); return row ? formatDate(row.doc.date) : ''; }}
        formatter={v => priceText(Number(v)) + ' ₽/' + series.unit} />
      {siblings.map(s => <Line key={s.id} name={s.marking} dataKey={row => row.prices[s.marking!]} connectNulls
        stroke={markColor(s.marking)} strokeWidth={s.id === series.id ? 3 : 2} dot={{ r: 4 }} isAnimationActive={false} />)}
      <ReferenceDot x={point.doc.id} y={point.price} r={6} fill={markColor(series.marking)} stroke="white" strokeWidth={2} />
      <ZIndexLayer zIndex={DefaultZIndexes.activeDot + 1}><ChartSelection count={rows.length} onSelect={i => {
        const row = rows[i];
        const target = row.prices[series.marking!] !== undefined ? series : siblings.find(s => row.prices[s.marking!] !== undefined)!;
        select(target.id, row.doc.id);
      }} /></ZIndexLayer>
    </LineChart>
  </ResponsiveContainer>;
}

function HistoryChart({ initial, siblings, onOpenDocument }: { initial: PositionHistory; siblings: PositionHistory[]; onOpenDocument: (id: string) => void }) {
  const [docId, setDocId] = useState('');
  const [selectedLine, setSelectedLine] = useState(initial.id);
  const series = siblings.find(s => s.id === selectedLine) ?? initial;
  const { history, unit } = series;
  const selectLine = (id: string, doc = '') => { setSelectedLine(id); setDocId(doc); };
  const selected = history.findIndex(p => p.doc.id === docId);
  const index = selected < 0 ? history.length - 1 : selected;
  const point = history[index];
  const previous = history[index - 1];
  const latest = history[history.length - 1];
  const labels = new Map(history.map(p => [p.doc.id, formatBucket(p.doc.date)]));
  const choose = (i: number) => setDocId(i === history.length - 1 ? '' : history[i].doc.id);

  return <section id="position-chart" className="card scroll-mt-24 min-w-0 p-4 sm:p-5" aria-label="График выбранной позиции">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="break-words text-xl font-bold">{series.name}</h2>
        <p className="mt-1 text-sm text-slate-600">{[series.terms, 'Документов: ' + history.length].filter(Boolean).join(' · ')}</p>
      </div>
      <div>
        <div className="text-xs text-slate-600">Последняя цена · {formatDate(latest.doc.date)}</div>
        <div className="mt-1 text-2xl font-bold tabular-nums">{priceText(latest.price)} <span className="text-base font-medium">₽/{unit}</span></div>
        <div className="mt-1 text-sm font-semibold"><PriceChange point={latest} unit={unit} /></div>
      </div>
    </div>
    <div className="mt-5 text-xs text-slate-600">Цена по заявкам, ₽/{unit}</div>
    {siblings.length > 1 && <div className="my-2 flex flex-wrap gap-2" role="group" aria-label="Маркировка обрези">
      {siblings.map(s => <button key={s.id} className="btn" aria-pressed={series.id === s.id}
        style={{ borderColor: series.id === s.id ? markColor(s.marking) : undefined }} onClick={() => selectLine(s.id)}>
        <span aria-hidden="true" style={{ color: markColor(s.marking) }}>●</span>{s.marking}
      </button>)}
    </div>}
    <div className="mt-2 h-52 sm:h-64">
      {siblings.length > 1 ? <MarkedChart siblings={siblings} series={series} point={point} select={selectLine} /> : (
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={history} margin={{ top: 12, bottom: 0, left: 0, right: 18 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="doc.id" tickFormatter={id => labels.get(id) ?? ''} interval="preserveStartEnd" minTickGap={30} tick={{ fontSize: 11 }} tickLine={false} />
          <YAxis width={65} domain={['auto', 'auto']} tickFormatter={n => n.toLocaleString('ru-RU', { maximumFractionDigits: 3 })} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
          <Tooltip content={({ active, payload }) => {
            const p = payload?.[0]?.payload as DocumentPrice | undefined;
            return active && p ? <div className="card px-3 py-2 text-xs shadow-sm">
              <div>{formatDate(p.doc.date)} {p.doc.documentNumber && ' · № ' + p.doc.documentNumber}</div>
              <strong>{priceText(p.price)} ₽/{unit}</strong>
              <div><PriceChange point={p} unit={unit} /></div>
            </div> : null;
          }} />
          <Line dataKey="price" name="Цена за единицу" type="linear" stroke="#2563eb" strokeWidth={2.5}
            dot={history.length <= 60 ? { r: 3, fill: 'white' } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
          <ZIndexLayer zIndex={DefaultZIndexes.activeDot + 1}><ChartSelection count={history.length} onSelect={choose} /></ZIndexLayer>
          <ReferenceDot pointerEvents="none" x={point.doc.id} y={point.price} r={5} fill="#1d4ed8" stroke="white" strokeWidth={2} />
        </LineChart>
      </ResponsiveContainer>)}
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-slate-50 p-3">
      <div className="min-w-0">
        <button className="link text-left" onClick={() => onOpenDocument(point.doc.id)}>
          {point.doc.documentNumber ? 'Документ № ' + point.doc.documentNumber : 'Документ'} · {formatDate(point.doc.date)}
        </button>
        <div className="break-words text-xs text-slate-600">{point.doc.vendor}</div>
        {point.rawNames.some(n => n !== series.name) && <div className="mt-1 break-words text-xs text-slate-600">В накладной · {point.rawNames.join(' / ')}</div>}
        <p className="mt-1 text-sm tabular-nums">{previous && priceText(previous.price) + ' → '}{priceText(point.price)} ₽/{unit}</p>
        {previous && <button className="link mt-1 text-left" onClick={() => onOpenDocument(previous.doc.id)}>Предыдущий документ · {formatDate(previous.doc.date)}</button>}
        <div className="mt-1 text-xs"><PriceChange point={point} unit={unit} /></div>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn" aria-label="Предыдущая заявка" disabled={!index} onClick={() => choose(index - 1)}>←</button>
        <span className="text-xs text-slate-600">{index + 1} / {history.length}</span>
        <button className="btn" aria-label="Следующая заявка" disabled={index === history.length - 1} onClick={() => choose(index + 1)}>→</button>
      </div>
    </div>
  </section>;
}

export function PriceReport({ series, onOpenDocument }: { series: PositionHistory[]; onOpenDocument: (id: string) => void }) {
  const [filter, setFilter] = useState<keyof typeof tabs>('all');
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState('');
  const [page, setPage] = useState(0);
  const search = query.trim().toLocaleLowerCase('ru');
  const matches = series.filter(s => (s.name + ' ' + s.terms).toLocaleLowerCase('ru').includes(search)
    || s.history.some(p => p.rawNames.some(n => n.toLocaleLowerCase('ru').includes(search))));
  const last = (s: PositionHistory) => s.history[s.history.length - 1];
  function cardsFor(key: keyof typeof tabs) {
    return key === 'all' ? matches : matches.filter((series) => direction(last(series).delta) === key);
  }
  const visible = cardsFor(filter);
  const pages = Math.ceil(visible.length / PAGE_SIZE);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const slice = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const active = slice.find(s => s.id === selection) ?? slice[0];
  return <>
    <div className="section-switch self-start" role="group" aria-label="Последнее изменение цены по позициям">
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key => <button key={key} aria-pressed={filter === key}
        className="section-option"
        onClick={() => { setFilter(key); setPage(0); setSelection(''); }}>
        {tabs[key]} <span className="ml-1 tabular-nums">{cardsFor(key).length}</span>
      </button>)}
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(285px,1fr)_minmax(0,1.55fr)]">
      <section className="card min-w-0 p-4">
        <h2 className="text-base font-bold">Изменения по позициям</h2>
        <input className="field my-3" type="search" aria-label="Поиск позиции" placeholder="Найти товар или услугу"
          value={query} onChange={e => { setQuery(e.target.value); setPage(0); setSelection(''); }} />
        <div className="space-y-1">{slice.map(s => {
          const p = last(s);
          const previous = s.history.at(-2);
          return <button key={s.id} aria-pressed={active?.id === s.id} onClick={() => {
            setSelection(s.id);
            if (window.matchMedia('(max-width: 1023px)').matches) {
              requestAnimationFrame(() => document.getElementById('position-chart')?.scrollIntoView({ block: 'start' }));
            }
          }}
            className={'block w-full rounded-lg border px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-accent ' + (s.id === active?.id ? 'border-blue-200 bg-blue-50' : 'border-line hover:bg-slate-50')}>
            <span className="block break-words text-sm font-semibold">{s.name}</span>
            <span className="mt-1 block text-sm tabular-nums">{previous && `${priceText(previous.price)} → `}<strong>{priceText(p.price)}</strong> ₽/{s.unit}</span>
            <span className="mt-1 block text-xs font-semibold"><PriceChange point={p} unit={s.unit} /></span>
            <span className="mt-1 block break-words text-xs text-slate-600">{formatDate(p.doc.date)} · {p.doc.vendor}{s.terms && ' · ' + s.terms}</span>
          </button>;
        })}</div>
        {pages > 1 && <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
          <button className="btn" aria-label="Предыдущие позиции" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>←</button>
          <span className="text-xs text-slate-600">{currentPage + 1} / {pages}</span>
          <button className="btn" aria-label="Следующие позиции" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>→</button>
        </div>}
      </section>
      {active ? <HistoryChart key={active.id} initial={active} siblings={active.family ? series.filter(s => s.family === active.family) : [active]} onOpenDocument={onOpenDocument} /> :
        <p className="card p-6 text-sm text-slate-600">{series.length ? 'По этому запросу и фильтру позиций нет.' :
          'Для графика нужна строка заявки с названием, суммой, количеством и единицей измерения.'}</p>}
    </div>
  </>;
}
