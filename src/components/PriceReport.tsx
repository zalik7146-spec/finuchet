import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, LabelList, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis, usePlotArea, ZIndexLayer, DefaultZIndexes } from 'recharts';
import { costOnVolume, dayTitle, previousForPrice, type DocumentPrice, type PositionHistory } from '../lib/positionHistory';
import { SupplierNotice, SupplierSwitch, type SupplierScope } from './SupplierScope';
import { formatBucket, formatDate, formatSignedRub, divisionSymbol, formatRub, historyPriceText, unitPriceText as priceText } from '../lib/format';
import { Modal } from './ui';

const precision = (n: number, digits: number) =>
  Math.abs(n) > 0 && Math.abs(n) < 10 ** -digits
    ? n.toLocaleString('ru-RU', { maximumSignificantDigits: 2 })
    : n.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (n: number, digits: number) => (n > 0 ? '+' : '') + (digits===2 ? priceText(n) : precision(n, digits));
export const priceDirection = (delta: number | null) => delta === null ? 'first' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
const tabs = { all: 'Все', up: 'Подорожали', down: 'Подешевели', flat: 'Без изменений', first: 'Нет предыдущей цены' };
const PAGE_SIZE = 5;

export function PriceChange({ point, unit, compact = false, amount = false }: { point: DocumentPrice; unit: string; compact?: boolean; amount?: boolean }) {
  if (point.taxGap) return <span className="price-status">Сверить НДС</span>;
  if (point.delta === null || point.percent === null) return <span className="price-status">Первая цена</span>;
  if (point.delta === 0) return <span className="price-status">Без изменений</span>;
  const rising = point.delta > 0;
  const label = rising ? 'Подорожало' : 'Подешевело';
  if (compact) return (
    <span className="price-status flex-col items-start px-2 py-1 font-semibold" data-tone={rising ? 'up' : 'down'}>
      <span className="tabular-nums">{amount ? <>
        <span className="sr-only">{label} </span>
        <svg className="price-arrow" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
          <path d={rising ? 'M8 14V2m-5 5 5-5 5 5' : 'M8 2v12m-5-5 5 5 5-5'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        {signed(point.percent, 1)}%
      </> : label}</span>
      <span className="tabular-nums">{amount ? <>{signed(point.delta, 2)} ₽/{unit}</> : <>{signed(point.percent, 1)}%</>}</span>
    </span>
  );
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span className="price-status" data-tone={rising ? 'up' : 'down'}>
        {label}
      </span>
      <span className="num">{signed(point.delta, 2)} ₽/{unit} · {signed(point.percent, 1)}%</span>
    </span>
  );
}

function ChartSelection({ count, index, value, onSelect }: { count: number; index: number; value: string; onSelect: (index: number) => void }) {
  const plot = usePlotArea();
  if (!plot?.width) return null;
  return <rect {...plot} fill="transparent" className="cursor-pointer" tabIndex={0} role="slider" aria-label="Накладная на графике"
    aria-valuemin={1} aria-valuemax={count} aria-valuenow={index + 1} aria-valuetext={value}
    onKeyDown={event => {
      const step = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : 0;
      if (!step && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      onSelect(event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : Math.max(0, Math.min(count - 1, index + step)));
    }}
    onClick={e => {
      const bounds = e.currentTarget.getBoundingClientRect();
      const fraction = (e.clientX - bounds.left) / bounds.width;
      onSelect(Math.round(Math.max(0, Math.min(1, fraction)) * (count - 1)));
    }} />;
}

function PointPrice({ history, value, viewBox, index }: {
  history: DocumentPrice[]; value?: unknown; viewBox?: {x?:number; y?:number}; index?: number;
}) {
  const area = usePlotArea();
  if (!area || typeof value !== 'number' || typeof index !== 'number' || viewBox?.x === undefined || viewBox.y === undefined) return null;
  const first = index === 0;
  const count = history.length;
  const last = index === count - 1;
  if (!first && !last && area.width / (count - 1) < 112) return null;
  const text = historyPriceText(value,history[first?1:index-1]?.price,history[first?1:index]?.delta);
  if (area.width < 18 * text.length) return null;
  return <text x={viewBox.x} y={viewBox.y - 12} fill="#183777" stroke="#fff" strokeWidth={4} paintOrder="stroke"
    textAnchor={first ? 'start' : last ? 'end' : 'middle'} fontSize={13} fontWeight={600} pointerEvents="none">{text}</text>;
}

const markColor = (mark?: string) => mark === 'ОФ' ? '#2563eb' : mark === 'ФБ' ? '#a21caf' : '#047857';

// Не соединяем линией две цены, если между ними есть покупка с другой базой НДС.
function taxAwareCurve(history: DocumentPrice[], rows: {doc:{date:string}}[]=history) {
  const breaks=new Set(history.filter(p=>p.taxGap).map(p=>p.doc.date));
  if (!breaks.size) return;
  type Path = {points?:ReadonlyArray<{x:number|null; y:number|null}>;stroke?: string;strokeWidth?:number|string};
  return ({points,stroke,strokeWidth}:Path) => {
    let d='';
    points?.forEach(({x,y},i)=>{
      if (x==null || y==null) return;
      d += (!d || breaks.has(rows[i]?.doc.date) ? 'M' : 'L')+x+','+y;
    });
    return <path d={d} stroke={stroke} strokeWidth={strokeWidth} fill="none"/>;
  };
}

function MarkedChart({ siblings, series, point, select }: {
  siblings: PositionHistory[]; series: PositionHistory; point: DocumentPrice;
  select: (id: string, docId: string) => void;
}) {
  type Row = { doc: DocumentPrice['doc']; prices: Record<string, number> };
  const documents = new Map<string, Row>();
  for (const sibling of siblings) {
    for (const p of sibling.history) {
      const row = documents.get(p.doc.date) ?? { doc: p.doc, prices: {} };
      row.prices[sibling.marking!] = p.price;
      documents.set(p.doc.date, row);
    }
  }
  const rows = [...documents.values()].sort((a, b) => a.doc.date.localeCompare(b.doc.date) ||
    a.doc.documentNumber.localeCompare(b.doc.documentNumber, 'ru', { numeric: true }) || a.doc.createdAt - b.doc.createdAt || a.doc.id.localeCompare(b.doc.id));
  return <ResponsiveContainer width="100%" height="100%" minWidth={0}>
    <LineChart data={rows} accessibilityLayer={false} margin={{ top: 12, bottom: 0, left: 0, right: 18 }}>
      <CartesianGrid stroke="#e2e8f0" vertical={false} />
      <XAxis dataKey="doc.date" tickFormatter={formatBucket} minTickGap={30} tick={{ fontSize: 11 }} />
      <YAxis width={65} domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
      <Tooltip labelFormatter={id => { const row = documents.get(String(id)); return row ? formatDate(row.doc.date) : ''; }}
        formatter={v => priceText(Number(v)) + ' ₽/' + series.unit} />
      {siblings.map(s => <Line key={s.id} name={s.marking} dataKey={row => row.prices[s.marking!]} connectNulls
        shape={taxAwareCurve(s.history,rows)}
        stroke={markColor(s.marking)} strokeWidth={s.id === series.id ? 3 : 2} dot={{ r: 4 }} isAnimationActive={false} />)}
      <ReferenceDot x={point.doc.date} y={point.price} r={6} fill={markColor(series.marking)} stroke="white" strokeWidth={2} />
      <ZIndexLayer zIndex={DefaultZIndexes.activeDot + 1}><ChartSelection count={rows.length}
        index={rows.findIndex(row => row.doc.date === point.doc.date)}
        value={[series.marking,formatDate(point.doc.date),priceText(point.price) + ' ₽/' + series.unit].join(' · ')} onSelect={i => {
        const row = rows[i];
        const target = row.prices[series.marking!] !== undefined ? series : siblings.find(s => row.prices[s.marking!] !== undefined)!;
        const selected = target.history.find(p=>p.doc.date===row.doc.date);
        if (selected) select(target.id, selected.doc.id);
      }} /></ZIndexLayer>
    </LineChart>
  </ResponsiveContainer>;
}

export function HistoryChart({ initial, siblings, onOpenDocument, initialDocumentId }: {
  initial: PositionHistory;
  siblings: PositionHistory[];
  onOpenDocument: (id: string) => void;
  initialDocumentId?: string;
}) {
  const [docId, setDocId] = useState(initialDocumentId ?? '');
  const [selectedLine, setSelectedLine] = useState(initial.id);
  const series = siblings.find(s => s.id === selectedLine) ?? initial;
  const { history, unit } = series;
  const selectLine = (id: string, doc = '') => { setSelectedLine(id); setDocId(doc); };
  const selected = history.findIndex(p => p.doc.id === docId);
  const index = selected < 0 ? history.length - 1 : selected;
  const point = history[index];
  const previous = previousForPrice(history, index);
  const countDocs = history.reduce((n,p)=>n+(p.purchases?.length ?? 1),0);
  const difference = costOnVolume(point,previous);
  const displayedPrice = (p:DocumentPrice,i:number) =>
    historyPriceText(p.price,history[i===0?1:i-1]?.price,history[i===0?1:i]?.delta);
  const shownPrice = displayedPrice(point,index);
  const labels = new Map(history.map(p => [p.doc.id, formatBucket(p.doc.date)]));
  const choose = (i: number) => setDocId(i === history.length - 1 ? '' : history[i].doc.id);

  return <section id={initialDocumentId ? undefined : 'position-chart'} className={`min-w-0 p-4 sm:p-5 ${initialDocumentId ? '' : 'card scroll-mt-24'}`} aria-label="График выбранной позиции">
    {!initialDocumentId && <h2 className="wrap-anywhere text-xl font-bold">{series.name}</h2>}
    <p className="wrap-anywhere text-sm text-slate-600">{[point.category,series.terms,'Документов '+countDocs].filter(Boolean).join(' · ')}</p>
    <div className="price-reading" aria-live="polite">
      <div>
        <div className="text-sm text-slate-600">{point.purchases ? 'Средняя за день' : initialDocumentId || index !== history.length - 1 ? 'Выбранная цена' : 'Последняя цена'} · {formatDate(point.doc.date)}</div>
        <div className="mt-1 text-2xl font-bold tabular-nums">{shownPrice} <span className="text-base font-medium">₽/{unit}</span></div>
        <div className="mt-1.5 text-sm font-semibold"><PriceChange point={point} unit={unit} /></div>
      </div>
      {previous && difference!==null && <div className="price-volume">
        <span className="text-sm text-slate-600">Разница за {point.quantity.toLocaleString('ru-RU')} {unit}</span>
        <strong className={'mt-1 block text-xl tabular-nums '+(difference>0?'text-warn':difference<0?'text-ok':'')}>{formatSignedRub(difference)}</strong>
        <span className="mt-1 block text-sm text-slate-600">К цене {formatDate(previous.doc.date)} · {historyPriceText(previous.price,point.price,point.delta)} ₽/{unit}</span>
      </div>}
    </div>
    <SupplierNotice point={point} previous={previous} unit={unit}/>
    {point.taxGap && <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm">
      В предыдущей закупке НДС учтён иначе. Цены не сравниваем.{' '}
      <button className="link" onClick={()=>onOpenDocument(point.taxGap!.id)}>
        Сверить {point.taxGap.documentNumber && '№ '+point.taxGap.documentNumber} от {formatDate(point.taxGap.date)}
      </button>
    </div>}
    {(history.length > 1 || siblings.length > 1) && <>
    <div className="mt-4 text-sm font-semibold text-slate-700">{countDocs > history.length ? 'Средняя цена в дни закупок' : 'Цена по накладным'}, ₽/{unit}</div>
    {siblings.length > 1 && <div className="my-2 flex flex-wrap gap-2" role="group" aria-label="Маркировка обрези">
      {siblings.map(s => <button key={s.id} className="btn" aria-pressed={series.id === s.id}
        style={{ borderColor: series.id === s.id ? markColor(s.marking) : undefined }} onClick={() => selectLine(s.id)}>
        <span aria-hidden="true" style={{ color: markColor(s.marking) }}>●</span>{s.marking}
      </button>)}
    </div>}
    <div className="mt-2 h-52 overflow-clip sm:h-64">
      {siblings.length > 1 ? <MarkedChart siblings={siblings} series={series} point={point} select={selectLine} /> : (
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={history} accessibilityLayer={false} margin={{ top: 28, bottom: 0, left: 0, right: 18 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="doc.id" tickFormatter={id => labels.get(id) ?? ''} interval="preserveStartEnd" minTickGap={30} tick={{ fontSize: 11 }} tickLine={false} />
          <YAxis width={65} domain={['auto', 'auto']} tickFormatter={n => n.toLocaleString('ru-RU', { maximumFractionDigits: 3 })} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
          <Tooltip content={({ active, payload }) => {
            const p = payload?.[0]?.payload as DocumentPrice | undefined;
            return active && p ? <div className="card px-3 py-2 text-xs shadow-sm">
              <div>{formatDate(p.doc.date)} {p.purchases ? ' · средняя за день' : p.doc.documentNumber && ' · № ' + p.doc.documentNumber}</div>
              <strong>{displayedPrice(p,history.indexOf(p))} ₽/{unit}</strong>
              <div><PriceChange point={p} unit={unit} /></div>
            </div> : null;
          }} />
          <Line dataKey="price" name="Цена за единицу" type="linear" stroke="#2563eb" strokeWidth={2.5}
            shape={taxAwareCurve(history)} dot={history.length <= 60 || history.some(p=>p.taxGap) ? { r: 3, fill: 'white' } : false}
            activeDot={{ r: 5 }} isAnimationActive={false}>
            {history.length <= 6 && <LabelList dataKey="price" content={<PointPrice history={history} />} />}
          </Line>
          <ZIndexLayer zIndex={DefaultZIndexes.activeDot + 1}>
            <ChartSelection count={history.length} index={index} value={formatDate(point.doc.date) + ' · ' + shownPrice + ' ₽/' + unit} onSelect={choose} />
          </ZIndexLayer>
          <ReferenceDot pointerEvents="none" x={point.doc.id} y={point.price} r={5} fill="#1d4ed8" stroke="white" strokeWidth={2} />
        </LineChart>
      </ResponsiveContainer>)}
    </div>
    </>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-slate-50 p-3">
      <div className="min-w-0">
        {point.purchases && <p className="font-semibold">{dayTitle(point)}</p>}
        {(point.purchases??[point]).map(p=><div key={p.doc.id}>
          <button className="link text-left" onClick={() => onOpenDocument(p.doc.id)}>
            {p.doc.documentNumber ? 'Документ № ' + p.doc.documentNumber : 'Документ'} · {formatDate(p.doc.date)}
          </button>
          <div className="break-words text-sm text-slate-600">{p.doc.vendor}
            {point.purchases && ' · '+p.quantity.toLocaleString('ru-RU')+' '+unit+' по '+priceText(p.price)+' ₽/'+unit}</div>
        </div>)}
        {point.rawNames.some(n => n !== series.name) && <div className="mt-1 break-words text-xs text-slate-600">В накладной · {point.rawNames.join(' / ')}</div>}
        <p className="mt-1 text-sm tabular-nums">{formatRub(point.total)} ÷ {point.quantity.toLocaleString('ru-RU')} {unit} {divisionSymbol(point.price,point.quantity,point.total,shownPrice)} {shownPrice} ₽/{unit}</p>
        {previous && <div className="mt-2 border-t border-line pt-2">
          {previous.purchases && <p className="font-semibold">Средняя за {formatDate(previous.doc.date)} · {priceText(previous.price)} ₽/{unit}</p>}
          {(previous.purchases??[previous]).map(p=><div key={p.doc.id}>
            <button className="link text-left" onClick={() => onOpenDocument(p.doc.id)}>
              Предыдущий документ {p.doc.documentNumber && '№ '+p.doc.documentNumber} · {formatDate(p.doc.date)}
            </button>
            <div className="mt-0.5 text-sm text-slate-600">{p.doc.vendor} · {p.quantity.toLocaleString('ru-RU')} {unit} · <strong>{priceText(p.price)} ₽/{unit}</strong></div>
          </div>)}
        </div>}
      </div>
      {history.length > 1 && <div className="flex items-center gap-2">
        <button className="btn" aria-label="Предыдущая накладная" disabled={!index} onClick={() => choose(index - 1)}>←</button>
        <span className="text-xs text-slate-600">{index + 1} / {history.length}</span>
        <button className="btn" aria-label="Следующая накладная" disabled={index === history.length - 1} onClick={() => choose(index + 1)}>→</button>
      </div>}
    </div>
  </section>;
}

export function PriceReport({ series, onOpenDocument, onScope, scope }: {
  scope: SupplierScope;
  series: PositionHistory[];
  onOpenDocument: (id: string) => void;
  onScope: (rows?: PositionHistory[]) => void;
}) {
  const [filter, setFilter] = useState<keyof typeof tabs>('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const categories = useMemo(() => [...new Set(series.flatMap(s => s.history.at(-1)?.category ?? []))].sort((a,b) => a.localeCompare(b,'ru')), [series]);
  const categoryFilter = categories.includes(category) ? category : '';
  const [selection, setSelection] = useState('');
  const [page, setPage] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const viewport = window.matchMedia('(min-width: 1024px)');
    const resize = (event: MediaQueryListEvent) => {
      setWide(event.matches);
      if (event.matches) setDrawerOpen(false);
    };
    viewport.addEventListener('change', resize);
    return () => viewport.removeEventListener('change', resize);
  }, []);
  const normalize = (s:string) => s.normalize('NFKC').toLowerCase().replace(/ё/gu, 'е').replace(/\s+/gu, ' ');
  const search = normalize(query.trim());
  const last = (s: PositionHistory) => s.history[s.history.length - 1];
  const groups = useMemo(() => {
    const result: Record<keyof typeof tabs, PositionHistory[]> = { all: [], up: [], down: [], flat: [], first: [] };
    for (const item of series) {
      if (categoryFilter && last(item).category !== categoryFilter) continue;
      const matches = !search || normalize(item.name + ' ' + item.terms).includes(search)
        || item.history.some(day => (day.purchases ?? [day]).some(p => normalize([p.doc.vendor, p.doc.vendorInn, p.doc.documentNumber, ...p.rawNames].join(' ')).includes(search)));
      if (!matches) continue;
      result.all.push(item);
      result[priceDirection(item.history[item.history.length - 1].delta)].push(item);
    }
    // Keep the original date order inside the changed and unchanged groups.
    result.all.sort((a, b) => Number(!!last(b).delta) - Number(!!last(a).delta));
    return result;
  }, [series, search, categoryFilter]);
  const visible = groups[filter];
  useEffect(() => {
    onScope(visible);
    return () => onScope();
  }, [onScope, visible]);
  const pages = Math.ceil(visible.length / PAGE_SIZE);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const slice = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const active = slice.find(s => s.id === selection) ?? slice[0];
  const siblings = active?.family ? series.filter((item) => item.family === active.family) : active ? [active] : [];
  return <>
    <section className="card flex min-w-0 flex-col gap-3 p-3 sm:p-4" aria-label="Фильтры цен">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
      <label className="grid gap-1">
        <span className="text-sm font-semibold">Товар, поставщик или документ</span>
        <input className="field" type="search" aria-label="Поиск позиции" placeholder="Например, мука"
          value={query} onChange={e => { setQuery(e.target.value); setPage(0); setSelection(''); }} />
      </label>
      <label className="grid gap-1">
        <span className="text-sm font-semibold">Товарная категория</span>
        <select value={categoryFilter} className="field" onChange={e => { setCategory(e.target.value); setPage(0); setSelection(''); }}>
          <option value="">Все категории</option>
          {categories.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
      <SupplierSwitch scope={{...scope,choose:same=>{
        if (same===scope.same) return;
        setPage(0);setSelection('');setFilter('all');scope.choose(same);
      }}}/>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Последнее изменение цены по позициям">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key => <button key={key} aria-pressed={filter === key}
          className="btn price-filter" data-direction={key} onClick={() => { setFilter(key); setPage(0); setSelection(''); }}>
          {tabs[key]} <span className="tabular-nums">{groups[key].length}</span>
        </button>)}
      </div>
      </div>
    </section>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(285px,1fr)_minmax(0,1.55fr)]">
      <section className="card min-w-0 overflow-hidden" aria-label="Позиции с ценами">
        <div className="border-b border-line px-4 py-3"><h2 className="text-base font-bold">Цены за единицу</h2></div>
        <ul className="divide-y divide-line">{slice.map(s => {
          const p = last(s);
          const previous = previousForPrice(s.history, s.history.length - 1);
          return <li key={s.id}><button type="button" aria-pressed={wide ? active?.id === s.id : undefined}
            aria-haspopup={wide ? undefined : 'dialog'} onClick={() => {
              setSelection(s.id);
              if (!wide) setDrawerOpen(true);
            }}
            className={`price-list-row ${wide && s.id === active?.id ? 'bg-blue-50' : ''}`}>
            <span className="min-w-0">
              <span className="block wrap-anywhere text-base font-semibold">{s.name}</span>
              <span className="mt-0.5 block wrap-anywhere text-sm text-slate-600">{formatDate(p.doc.date)} · {dayTitle(p)}</span>
              <SupplierNotice point={p} previous={previous} unit={s.unit}/>
              {s.terms && <span className="mt-0.5 block wrap-anywhere text-xs text-slate-600">{s.terms}</span>}
              <span className="mt-1.5 block text-sm tabular-nums">
                {previous && `${historyPriceText(previous.price,p.price,p.delta)} → `}<strong>{historyPriceText(p.price,previous?.price,p.delta)}</strong> ₽/{s.unit}
              </span>
              <span className="mt-1.5 block text-xs"><PriceChange point={p} unit={s.unit} compact /></span>
            </span>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-lg text-accent" aria-hidden="true">›</span>
          </button></li>;
        })}</ul>
        {!active && <p className="px-4 py-5 text-sm text-slate-600">{series.length ? 'По этому запросу и фильтру позиций нет.' :
          'Для графика нужна строка накладной с названием, суммой, количеством и единицей измерения.'}</p>}
        {pages > 1 && <div className="flex items-center justify-between border-t border-line px-4 py-3">
          <button className="btn" aria-label="Предыдущие позиции" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>←</button>
          <span className="text-xs text-slate-600">{currentPage + 1} / {pages}</span>
          <button className="btn" aria-label="Следующие позиции" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>→</button>
        </div>}
      </section>
      {wide && active && <HistoryChart key={active.id} initial={active} siblings={siblings} onOpenDocument={onOpenDocument} />}
    </div>
    {!wide && drawerOpen && active && (
      <Modal title={active.name} onClose={() => setDrawerOpen(false)} width="max-w-2xl" drawer="right">
        <HistoryChart key={active.id} initial={active} siblings={siblings} onOpenDocument={onOpenDocument}
          initialDocumentId={last(active).doc.id} />
      </Modal>
    )}
  </>;
}
