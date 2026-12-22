import { documentNumberKey } from './filters';
import { inScopeOnDate, previousForPrice, type PositionHistory } from './positionHistory';

export type PriceFilter = 'changes' | 'up' | 'down' | 'all';
export type PriceSort = 'date' | 'percent';

export const priceDirection = (delta: number | null) =>
  delta === null ? 'first' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';

// Для каждого варианта товара берём ровно одну закупку в выбранном срезе.
// Базу, точность и пригодность для сравнения определяет общая история цен.
export function latestPurchases(series: PositionHistory[], ids: ReadonlySet<string>) {
  return series.flatMap(position => {
    if (position.service) return [];
    const match = inScopeOnDate(position, ids);
    if (!match) return [];
    const { point, index } = match;
    return [{
      position: match.series,
      point,
      previous: previousForPrice(match.series.history, index),
      movement: priceDirection(point.delta),
    }];
  }).sort((a, b) =>
    b.point.doc.date.localeCompare(a.point.doc.date) ||
    b.point.doc.createdAt - a.point.doc.createdAt ||
    a.position.name.localeCompare(b.position.name, 'ru') ||
    a.position.id.localeCompare(b.position.id),
  );
}

type Rows = ReturnType<typeof latestPurchases>;

export function priceBoard(purchases: Rows, category: string, chosen: PriceFilter | null, sort: PriceSort, limit: number) {
  const categories = [...new Set(purchases.flatMap(r => r.point.category ? [r.point.category] : []))]
    .sort((a, b) => a.localeCompare(b, 'ru'));
  const selectedCategory = categories.includes(category) ? category : '';
  const rows = selectedCategory ? purchases.filter(r => r.point.category === selectedCategory) : purchases;
  const names = new Map<string, number>();
  for (const { position } of rows) names.set(position.name, (names.get(position.name) ?? 0) + 1);
  const up = rows.filter(r => r.movement === 'up');
  const down = rows.filter(r => r.movement === 'down');
  const counts = { up: up.length, down: down.length, changes: up.length + down.length, all: rows.length };
  const filter = chosen ?? (counts.changes ? 'changes' : 'all');
  if (sort === 'percent') {
    // При равенстве процентов сохраняем порядок по дате. «Все» всегда идёт по дате.
    const strongest = (a: Rows[number], b: Rows[number]) =>
      Math.abs(b.point.percent ?? 0) - Math.abs(a.point.percent ?? 0);
    up.sort(strongest);
    down.sort(strongest);
  }

  const split = filter === 'changes' && up.length > 0 && down.length > 0;
  const visible: Rows = [];
  if (split) {
    // На узком экране одна колонка. В ней поочерёдно видны обе стороны сравнения.
    for (let i = 0; i < limit && (i < up.length || i < down.length); i++) {
      if (up[i]) visible.push(up[i]);
      if (down[i]) visible.push(down[i]);
    }
  } else {
    const lists = { all: rows, up, down, changes: up.length ? up : down };
    visible.push(...lists[filter].slice(0, limit));
  }
  return { categories, selectedCategory, counts, filter, split, visible, names, remaining: counts[filter] - visible.length };
}

const searchable = (s: string) => s.normalize('NFKC').toLowerCase().replace(/ё/gu, 'е').replace(/\s+/gu, ' ');

/** По номеру нужна цена именно на дату документа. При обычном поиске оставляем последнюю. */
export function historySearch(series: PositionHistory[], query: string) {
  const value = query.trim();
  const number = documentNumberKey(value);
  const explicit = /^[№#]/u.test(value);
  const ids = new Set<string>();
  if (number && (explicit || /\d/u.test(number))) {
    for (const item of series) {
      for (const day of item.history) {
        for (const { doc } of day.purchases ?? [day]) {
          if (documentNumberKey(doc.documentNumber) === number) ids.add(doc.id);
        }
      }
    }
  }
  const byNumber = explicit || ids.size > 0;
  const search = searchable(value);
  const rows = series.flatMap(source => {
    if (byNumber) {
      const match = inScopeOnDate(source, ids);
      return match ? [{ source, position: match.series, point: match.point, index: match.index }] : [];
    }
    const index = source.history.length - 1;
    const matches = !search || searchable(source.name + ' ' + source.terms).includes(search)
      || source.history.some(day => (day.purchases ?? [day]).some(p =>
        searchable([p.doc.vendor, p.doc.vendorInn, p.doc.documentNumber, ...p.rawNames].join(' ')).includes(search)));
    return matches && index >= 0 ? [{ source, position: source, point: source.history[index], index }] : [];
  });
  return { rows, number: byNumber ? value.replace(/^[№#]\s*/u, '') : '' };
}
