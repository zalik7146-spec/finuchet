import { useMemo, useState } from 'react';
import { latestPurchases, priceBoard, type PriceFilter, type PriceSort } from '../lib/priceBoard';
import type { PositionHistory } from '../lib/positionHistory';
import { IconChevronDown, IconTrendUp } from './icons';
import { PriceReading } from './PriceReading';
import { HistoryChart } from './PriceReport';
import { SupplierSwitch, type SupplierScope } from './SupplierScope';
import { Modal } from './ui';

const labels = { changes: 'Изменились', up: 'Подорожали', down: 'Подешевели', all: 'Все' };
const pageSize = 5;

export function LatestPrices({ series, documentIds, onOpenDocument, onOpenHistory, scope }: {
  scope: SupplierScope;
  series: PositionHistory[];
  documentIds: ReadonlySet<string>;
  onOpenDocument: (id: string, lineIds?: readonly string[]) => void;
  onOpenHistory: () => void;
}) {
  const [chosen, setFilter] = useState<PriceFilter | null>(null);
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<PriceSort>('percent');
  const [limit, setLimit] = useState(pageSize);
  const [selection, setSelection] = useState<{ seriesId: string; documentId: string } | null>(null);
  const purchases = useMemo(() => latestPurchases(series, documentIds), [series, documentIds]);
  const board = useMemo(() => priceBoard(purchases, category, chosen, sort, limit),
    [purchases, category, chosen, sort, limit]);
  const { filter, categories, selectedCategory, counts, visible, split } = board;
  const selected = selection && purchases.find(r => r.position.id === selection.seriesId)?.position;
  const changeFilter = (next: PriceFilter | null) => {
    setFilter(next);
    setLimit(pageSize);
  };

  return (
    <section className="card latest-list" aria-label="Изменения цен">
      <header className="board-header">
        <div className="board-title">
          <h2>Цены</h2>
          <div className="board-tabs" role="group" aria-label="Изменения в последних закупках">
            {(['changes', 'all'] as const).map(key =>
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => changeFilter(key)}>
                {labels[key]} <span>{counts[key]}</span>
              </button>
            )}
          </div>
        </div>
        <SupplierSwitch scope={{...scope, choose: same => {
          if (same === scope.same) return;
          setLimit(pageSize);
          setSelection(null);
          scope.choose(same);
        }}} />
        <div className="board-options">
          {categories.length > 1 && <select className="field" aria-label="Категория в изменениях цен" title={selectedCategory || 'Все категории'} value={selectedCategory}
            onChange={e => { setCategory(e.target.value); setLimit(pageSize); }}>
            <option value="">Все категории</option>
            {categories.map(name => <option key={name}>{name}</option>)}
          </select>}
          {filter !== 'all' && counts.changes > 1 &&
            <select className="field" aria-label="Сортировка изменений" value={sort}
              title={sort === 'percent' ? 'Сначала самые сильные изменения в каждой группе' : 'Сначала новые закупки в каждой группе'}
              onChange={e => { setSort(e.target.value === 'date' ? 'date' : 'percent'); setLimit(pageSize); }}>
              <option value="percent">По величине, %</option>
              <option value="date">По дате</option>
            </select>}
        </div>
      </header>
      <div className="board-headings" role="group" aria-label="Направление изменения цены">
        {(['up', 'down'] as const).map(key => {
          const active = filter === key;
          return <button type="button" key={key} className="board-direction" data-tone={key}
            aria-pressed={active} aria-controls="latest-purchases"
            title={active ? 'Показать оба направления' : 'Только те, что ' + labels[key].toLowerCase()}
            onClick={() => changeFilter(active ? null : key)}>
            <IconTrendUp className="board-trend" width={21} height={21} />
            <span>{labels[key]} <b>{counts[key]}</b></span>
            <span className="board-direction-hint" aria-hidden="true">
              {active ? 'Сбросить' : 'Показать'}<IconChevronDown width={16} height={16} />
            </span>
          </button>;
        })}
      </div>
      <div id="latest-purchases">
        {visible.length > 0 ? (
          <ul className="board-items" data-split={split || undefined}>
            {visible.map(({ position, point, previous, movement }) => (
              <li key={position.id} data-direction={movement}>
                <button type="button" className="latest-price-row reading-row" aria-haspopup="dialog"
                  onClick={() => setSelection({ seriesId: position.id, documentId: point.doc.id })}>
                  <PriceReading position={position} point={point} previous={previous}
                    showTerms={!!position.marking || (board.names.get(position.name) ?? 0) > 1 || position.terms.includes('НДС')} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="board-empty" role="status">
            {counts.all ? 'За выбранный период таких изменений нет.' : 'За этот период нет закупок с ценой за единицу.'}
            {counts.all > 0 && <button className="link" onClick={() => changeFilter('all')}>Все позиции</button>}
          </div>
        )}
      </div>
      {series.length > 0 && <div className="board-footer">
        {board.remaining > 0 && <button type="button" className="link" onClick={() => setLimit(n => n + pageSize)}>
          Показать ещё <IconChevronDown />
        </button>}
        <span aria-live="polite" className="board-pages">{visible.length} из {counts[filter]}</span>
        <button type="button" className="link" onClick={onOpenHistory}>Вся история цен <IconChevronDown /></button>
      </div>}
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
