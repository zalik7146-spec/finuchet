import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis, usePlotArea, useXAxisScale, useYAxisScale, ZIndexLayer, DefaultZIndexes } from 'recharts';
import { costOnVolume, dayTitle, previousForPrice, type DocumentPrice, type PositionHistory } from '../lib/positionHistory';
import { SupplierNotice, SupplierSwitch, type SupplierScope } from './SupplierScope';
import { formatBucket, formatDate, formatSignedRub, divisionSymbol, formatRub, historyPriceText, unitPriceText as priceText } from '../lib/format';
import { priceScale, priceLabel, type PriceLabel } from '../lib/priceScale';
import { historySearch, priceDirection } from '../lib/priceBoard';
import { IconChevronDown } from './icons';
import { Modal } from './ui';
import { PriceChange, PriceReading } from './PriceReading';

const tabs = { all: 'Все', up: 'Подорожали', down: 'Подешевели', flat: 'Без изменений', first: 'Нет сравнения' };
const PAGE_SIZE = 5;

function ChartSelection({ count, index, value, onSelect, onHover }: {
  count: number; index: number; value: string;
  onSelect: (index: number) => void;
  onHover?: (index: number | null) => void;
}) {
  const plot = usePlotArea();
  if (!plot?.width) return null;
  const closest = (e: React.MouseEvent<SVGRectElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    const fraction = (e.clientX - bounds.left) / bounds.width;
    return Math.round(Math.max(0, Math.min(1, fraction)) * (count - 1));
  };
  return <rect {...plot} fill="transparent" className="cursor-pointer" tabIndex={0} role="slider" aria-label="Накладная на графике"
    aria-valuemin={1} aria-valuemax={count} aria-valuenow={index + 1} aria-valuetext={value}
    onKeyDown={event => {
      const step = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : 0;
      if (!step && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      onHover?.(null);
      onSelect(event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : Math.max(0, Math.min(count - 1, index + step)));
    }}
    onPointerMove={e => { if (e.pointerType === 'mouse') onHover?.(closest(e)); }}
    onPointerLeave={() => onHover?.(null)}
    onClick={e => onSelect(closest(e))} />;
}

function PriceMarkers({ history, index, unit, onSelect }: {
  history: DocumentPrice[]; index: number; unit: string; onSelect: (index: number) => void;
}) {
  const area = usePlotArea();
  const xScale = useXAxisScale();
  const yScale = useYAxisScale();
  const [hover, setHover] = useState<number | null>(null);
  if (!area || !xScale || !yScale) return null;

  const last = history.length - 1;
  const active = hover !== null && hover <= last ? hover : index;
  const selected = history[index];
  const selectedX = xScale(selected.doc.id);
  const selectedY = yScale(selected.price);
  const prior = !selected.taxGap && selected.delta !== null ? history[index - 1] : undefined;
  const fromX = prior && xScale(prior.doc.id);
  const fromY = prior && yScale(prior.price);
  const color = !prior || !selected.delta ? '#1d4ed8' : selected.delta > 0 ? '#b54b09' : '#047857';
  const labels: React.ReactNode[] = [];
  const occupied: PriceLabel[] = [];
  const points = history.map(p => {
    const x = xScale(p.doc.id), y = yScale(p.price);
    return x == null || y == null ? undefined : { x, y, gap: !!p.taxGap };
  });
  // Сначала подписываем выбранную и крайние покупки, затем заполняем свободное место.
  const candidates = new Set([active, index, 0, last]);
  const steps = Math.min(last, Math.max(1, Math.floor(area.width / 64)));
  for (let i = 1; i < steps; ++i) candidates.add(Math.round(i * last / steps));
  for (const i of candidates) {
    const value = displayedPrice(history, i);
    const pos = priceLabel(points, i, value.length * 4.4 + 3, area, occupied);
    if (!pos) continue;
    occupied.push(pos);
    labels.push(<text key={i} x={pos.x} y={pos.y} fill={i === index ? color : i === active ? '#1549b4' : '#354967'}
      stroke="white" strokeWidth={4} paintOrder="stroke" textAnchor="middle" fontSize={13}
      fontWeight={i === active ? 800 : 650} pointerEvents="none">{value}</text>);
  }
  const x = xScale(history[active].doc.id);
  const y = yScale(history[active].price);
  return <>
    {selectedX != null && selectedY != null && <g pointerEvents="none" aria-hidden="true">
      <line x1={selectedX} y1={selectedY} x2={selectedX} y2={area.y + area.height} stroke={color} opacity={0.45} strokeDasharray="3 4" />
      {fromX != null && fromY != null && <>
        <line x1={fromX} y1={fromY} x2={selectedX} y2={selectedY} stroke={color} strokeLinecap="round" strokeWidth={3.5} />
        <circle cx={fromX} cy={fromY} r={4.5} fill="white" stroke={color} strokeWidth={2.25} />
      </>}
      <circle cx={selectedX} cy={selectedY} r={10} fill={color} opacity={0.13} />
      <circle cx={selectedX} cy={selectedY} r={6.5} fill={color} stroke="white" strokeWidth={2} />
    </g>}
    {x != null && y != null && hover !== null && hover !== index && <g pointerEvents="none">
      <line x1={x} y1={y + 5} x2={x} y2={area.y + area.height} stroke="#8098ba" strokeDasharray="3 4" />
      <circle cx={x} cy={y} r={5} fill="white" stroke="#2563eb" strokeWidth={2} />
    </g>}
    <g aria-hidden="true">{labels}</g>
    <ChartSelection count={history.length} index={index} onSelect={onSelect} onHover={setHover}
      value={formatDate(selected.doc.date) + ' · ' + displayedPrice(history, index) + ' ₽/' + unit} />
  </>;
}

function displayedPrice(history: DocumentPrice[], index: number) {
  const pair = index === 0 ? 1 : index - 1;
  return historyPriceText(history[index].price, history[pair]?.price, history[index === 0 ? 1 : index]?.delta);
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

export function HistoryChart({ initial, siblings, onOpenDocument, initialDocumentId, embedded = false }: {
  initial: PositionHistory;
  siblings: PositionHistory[];
  onOpenDocument: (id: string, lineIds?: readonly string[]) => void;
  initialDocumentId?: string;
  embedded?: boolean;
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
  const shownPrice = displayedPrice(history, index);
  const ticks = useMemo(() => priceScale(history), [history]);
  const spansYears = history[0].doc.date.slice(0, 4) !== history.at(-1)!.doc.date.slice(0, 4);
  const labels = new Map(history.map(({ doc }) => [doc.id, formatBucket(doc.date) + (spansYears ? '.' + doc.date.slice(2, 4) : '')]));
  const choose = (i: number) => setDocId(i === history.length - 1 ? '' : history[i].doc.id);

  return <section id={embedded ? 'position-chart' : undefined} className={`price-chart min-w-0 p-4 sm:p-5 ${embedded ? 'card scroll-mt-24' : ''}`} aria-label="График выбранной позиции">
    {embedded && <h2 className="wrap-anywhere text-xl font-bold">{series.name}</h2>}
    <p className="wrap-anywhere text-sm text-slate-600">{[point.category,series.terms,'Документов '+countDocs].filter(Boolean).join(' · ')}</p>
    <div className="price-reading" aria-live="polite">
      <div className="chart-summary">
        <div className="chart-prices">
          {previous && <>
            <div className="chart-before">
              <time dateTime={previous.doc.date}>{formatDate(previous.doc.date)}</time>
              <span>{historyPriceText(previous.price, point.price, point.delta)}</span>
            </div>
            <span className="chart-to" aria-hidden="true">→</span>
          </>}
          <div className="chart-current">
            <time dateTime={point.doc.date}>{formatDate(point.doc.date)}</time>
            <span><strong>{shownPrice}</strong> ₽/{unit}</span>
          </div>
        </div>
        <PriceChange point={point} unit={unit} />
      </div>
      {previous && difference !== null && <div className="price-volume">
        <span>Разница за {point.quantity.toLocaleString('ru-RU')} {unit}</span>
        <strong className={difference > 0 ? 'text-warn' : difference < 0 ? 'text-ok' : undefined}>
          {formatSignedRub(difference)}
        </strong>
      </div>}
    </div>
    <SupplierNotice point={point} previous={previous} unit={unit}/>
    {point.taxGap && <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm">
      Нужно сверить НДС в предыдущей закупке. Цены не сравниваем.{' '}
      <button className="link" onClick={()=>onOpenDocument(point.taxGap!.id)}>
        Сверить {point.taxGap.documentNumber && '№ '+point.taxGap.documentNumber} от {formatDate(point.taxGap.date)}
      </button>
    </div>}
    {(history.length > 1 || siblings.length > 1) && <>
    <div className="chart-toolbar">
      <h3>{countDocs > history.length ? 'Средняя за день' : 'Цена по закупкам'}, <span className="whitespace-nowrap">₽/{unit}</span></h3>
      {history.length > 1 && <div className="chart-pager">
        <button className="btn" aria-label="Предыдущая накладная" disabled={!index} onClick={() => choose(index - 1)}>
          <IconChevronDown className="rotate-90" />
        </button>
        <span>{index + 1} / {history.length}</span>
        <button className="btn" aria-label="Следующая накладная" disabled={index === history.length - 1} onClick={() => choose(index + 1)}>
          <IconChevronDown className="-rotate-90" />
        </button>
      </div>}
    </div>
    {siblings.length > 1 && <div className="my-2 flex flex-wrap gap-2" role="group" aria-label="Маркировка обрези">
      {siblings.map(s => <button key={s.id} className="btn" aria-pressed={series.id === s.id}
        style={{ borderColor: series.id === s.id ? markColor(s.marking) : undefined }} onClick={() => selectLine(s.id)}>
        <span aria-hidden="true" style={{ color: markColor(s.marking) }}>●</span>{s.marking}
      </button>)}
    </div>}
    <div className="price-plot">
      {siblings.length > 1 ? <MarkedChart siblings={siblings} series={series} point={point} select={selectLine} /> : (
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={history} accessibilityLayer={false} margin={{ top: 31, bottom: 0, left: 0, right: spansYears ? 30 : 20 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="doc.id" tickFormatter={id => labels.get(id) ?? ''} interval="preserveStartEnd" minTickGap={16} tick={{ fontSize: 12, fill: "#52637a" }} tickLine={false} />
          <YAxis width="auto" domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickFormatter={n => n.toLocaleString('ru-RU', { maximumSignificantDigits: 6 })}
            tick={{ fontSize: 12, fill: '#52637a' }} axisLine={false} tickLine={false} />
          <Line dataKey="price" name="Цена за единицу" type="linear" stroke="#2563eb" strokeWidth={2.5}
            shape={taxAwareCurve(history)} dot={history.length <= 60 || history.some(p=>p.taxGap) ? { r: 3, fill: 'white' } : false}
            activeDot={false} isAnimationActive={false} />
          <ZIndexLayer zIndex={DefaultZIndexes.activeDot + 1}>
            <PriceMarkers key={series.id} history={history} index={index} unit={unit} onSelect={choose} />
          </ZIndexLayer>
        </LineChart>
      </ResponsiveContainer>)}
    </div>
    </>}
    <div className="chart-documents">
      {point.purchases && <p className="font-semibold">{dayTitle(point)}</p>}
      {(point.purchases??[point]).map(p=><div key={p.doc.id}>
        <button className="link text-left" onClick={() => onOpenDocument(p.doc.id, p.lineIds)}>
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
          <button className="link text-left" onClick={() => onOpenDocument(p.doc.id, p.lineIds)}>
            Предыдущий документ {p.doc.documentNumber && '№ '+p.doc.documentNumber} · {formatDate(p.doc.date)}
          </button>
          <div className="mt-0.5 text-sm text-slate-600">{p.doc.vendor} · {p.quantity.toLocaleString('ru-RU')} {unit} · <strong>{priceText(p.price)} ₽/{unit}</strong></div>
        </div>)}
      </div>}
    </div>
  </section>;
}

export function PriceReport({ series, onOpenDocument, onScope, scope }: {
  scope: SupplierScope;
  series: PositionHistory[];
  onOpenDocument: (id: string, lineIds?: readonly string[]) => void;
  onScope: (rows?: PositionHistory[]) => void;
}) {
  const [filter, setFilter] = useState<keyof typeof tabs>('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const { rows, number } = useMemo(() => historySearch(series, query), [series, query]);
  const categories = useMemo(() => [...new Set(series.flatMap(s => s.history.at(-1)?.category ?? [])
    .concat(rows.flatMap(r => r.point.category ?? [])))].sort((a, b) => a.localeCompare(b, 'ru')), [series, rows]);
  const categoryFilter = categories.includes(category) ? category : '';
  const [selection, setSelection] = useState('');
  const [page, setPage] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const changePage = (page: number) => {
    setPage(page);
    setSelection('');
    listHeading.current?.focus({ preventScroll: true });
    listHeading.current?.scrollIntoView({ block: 'start' });
  };
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  useLayoutEffect(() => {
    const viewport = window.matchMedia('(min-width: 1024px)');
    const resize = () => {
      setWide(viewport.matches);
      if (viewport.matches) setDrawerOpen(false);
    };
    viewport.addEventListener('change', resize);
    // Ширина могла измениться, пока загрузился модуль графика.
    resize();
    return () => viewport.removeEventListener('change', resize);
  }, []);
  const groups = useMemo(() => {
    const result: Record<keyof typeof tabs, typeof rows> = { all: [], up: [], down: [], flat: [], first: [] };
    for (const row of rows) {
      if (categoryFilter && row.point.category !== categoryFilter) continue;
      result.all.push(row);
      result[priceDirection(row.point.delta)].push(row);
    }
    // Позиции с изменением наверху. Внутри групп сохраняем порядок закупок.
    result.all.sort((a, b) => Number(!!b.point.delta) - Number(!!a.point.delta));
    return result;
  }, [rows, categoryFilter]);
  const visible = groups[filter];
  useEffect(() => {
    onScope(visible.map(row => row.source));
    return () => onScope();
  }, [onScope, visible]);
  const pages = Math.ceil(visible.length / PAGE_SIZE);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const slice = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const selected = slice.find(row => row.position.id === selection) ?? slice[0];
  const active = selected?.position;
  const activeDoc = selected?.point.doc.id;
  const siblings = active?.family ? series.filter(s => s.family === active.family)
    .map(s => s.id === active.id ? active : s) : active ? [active] : [];
  const chart = active && <HistoryChart key={JSON.stringify([active.id, activeDoc])} initial={active} siblings={siblings}
    initialDocumentId={activeDoc} embedded={wide} onOpenDocument={onOpenDocument} />;
  return <>
    <section className="card min-w-0 history-filters" aria-label="Фильтры цен">
      <div className="history-controls">
        <input className="field" type="search" aria-label="Поиск позиции" placeholder="Товар, поставщик или № документа"
          value={query} onChange={e => { setQuery(e.target.value); setPage(0); setSelection(''); }} />
        <select value={categoryFilter} className="field" aria-label="Товарная категория" title={categoryFilter || 'Все категории'}
          onChange={e => { setCategory(e.target.value); setPage(0); setSelection(''); }}>
          <option value="">Все категории</option>
          {categories.map(name => <option key={name}>{name}</option>)}
        </select>
        <SupplierSwitch scope={{ ...scope, choose: same => {
          if (same === scope.same) return;
          setPage(0);
          setSelection('');
          scope.choose(same);
        } }} />
        <div className="history-options" role="group" aria-label="Последнее изменение цены по позициям">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key =>
            <button key={key} aria-pressed={filter === key} className="btn price-filter" data-direction={key}
              onClick={() => { setFilter(key); setPage(0); setSelection(''); }}>
              {tabs[key]} <span className="tabular-nums">{groups[key].length}</span>
            </button>
          )}
        </div>
      </div>
    </section>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(285px,1fr)_minmax(0,1.55fr)]">
      <section className="card min-w-0 overflow-hidden" aria-label="Позиции с ценами">
        <div className="history-list-heading">
          <h2 ref={listHeading} className="price-page-anchor" tabIndex={-1}>{number ? 'Цены по документу' : 'Последние цены'}</h2>
          <span className="wrap-anywhere">{number ? '№ ' + number : 'За всё время'}</span>
        </div>
        <ul className="position-list divide-y divide-line">{slice.map(({ position: s, point: p, index }) => {
          const previous = previousForPrice(s.history, index);
          return <li key={s.id}><button type="button" aria-pressed={wide ? active?.id === s.id : undefined}
            aria-haspopup={wide ? undefined : 'dialog'} onClick={() => {
              setSelection(s.id);
              if (!wide) setDrawerOpen(true);
            }}
            className="price-list-row reading-row">
            <PriceReading position={s} point={p} previous={previous} />
          </button></li>;
        })}</ul>
        {!active && <p className="px-4 py-5 text-sm text-slate-600">{series.length ? 'По этому запросу и фильтру позиций нет.' :
          'Для графика нужна строка накладной с названием, суммой, количеством и единицей измерения.'}</p>}
        {pages > 1 && <div className="flex items-center justify-between border-t border-line px-4 py-3">
          <button className="btn" aria-label="Предыдущие позиции" disabled={!currentPage} onClick={() => changePage(currentPage - 1)}><IconChevronDown className="rotate-90" /></button>
          <span className="text-sm text-slate-600" aria-live="polite">{currentPage + 1} / {pages}</span>
          <button className="btn" aria-label="Следующие позиции" disabled={currentPage + 1 >= pages} onClick={() => changePage(currentPage + 1)}><IconChevronDown className="-rotate-90" /></button>
        </div>}
      </section>
      {wide && chart}
    </div>
    {!wide && drawerOpen && active && (
      <Modal title={active.name} onClose={() => setDrawerOpen(false)} width="max-w-2xl" drawer="right">
        {chart}
      </Modal>
    )}
  </>;
}
