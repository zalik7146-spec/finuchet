import { useRef, useState } from 'react';
import { IconTrendUp } from './icons';
import { SupplierSwitch, type SupplierScope } from './SupplierScope';
import { comparedPriceText, formatDate, formatSignedRub } from '../lib/format';
import type { InvoicePriceImpact } from '../lib/invoicePrices';
import { coverageStatus, type PriceCoverageRow } from '../lib/priceCoverage';
import { comparisonDocuments, priceChangeAmount, summarizePriceImpacts, type PriceImpact, type PurchasePrice } from '../lib/prices';

const pageSize = 15;
const quantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });

function DocumentLink({ point, open, previous = false }: { previous?: boolean; point: PurchasePrice; open: (id: string, lineIds?: readonly string[]) => void }) {
  return (
    <button className="link text-left" onClick={() => open(point.expenseId, point.lineIds ?? (point.lineId ? [point.lineId] : undefined))}>
      {previous && 'Ранее · '}{point.documentNumber ? '№ ' + point.documentNumber + ' · ' : ''}{formatDate(point.date)} · {point.vendor}
    </button>
  );
}

export function PriceImpactReport({
  scope,
  period,
  estimates,
  estimateEligibleCount,
  confirmed,
  confirmedEligibleCount,
  coverage,
  disputedCount,
  onOpenDocument,
  onEditLine,
}: {
  scope: SupplierScope;
  period: string;
  estimates: InvoicePriceImpact[];
  estimateEligibleCount: number;
  confirmed: PriceImpact[];
  confirmedEligibleCount: number;
  coverage: PriceCoverageRow[];
  disputedCount: number;
  onOpenDocument: (id: string, lineIds?: readonly string[]) => void;
  onEditLine: (expenseId: string, lineId: string) => void;
}) {
  const [page, setPage] = useState(0);
  const [includeFlat, setIncludeFlat] = useState(false);
  const table = useRef<HTMLDivElement>(null);
  const changePage = (next: number) => {
    setPage(next);
    table.current?.focus({ preventScroll: true });
    table.current?.scrollIntoView({ block: 'start' });
  };
  const [chosen, setDirection] = useState<'all' | 'up' | 'down'>('all');
  const estimated = scope.same;
  const rows: (PriceImpact | InvoicePriceImpact)[] = estimated ? estimates : confirmed;
  const eligibleCount = estimated ? estimateEligibleCount : confirmedEligibleCount;
  const { rise, fall, net, unchanged } = summarizePriceImpacts(rows);
  const comparedLines = rows.reduce((n,r) => n + (r.current.lineIds?.length ?? 1), 0);
  const direction = (chosen === 'up' && !rise) || (chosen === 'down' && !fall) ? 'all' : chosen;
  const shown = rows.filter(row => {
    const amount = priceChangeAmount(row);
    if (direction === 'up') return amount > 0;
    if (direction === 'down') return amount < 0;
    return includeFlat || amount !== 0;
  });
  const pages = Math.ceil(shown.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const visible = shown.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  return (
    <section className="card impact-report min-w-0 space-y-3 p-3 sm:p-4" aria-label="Разница в рублях за период">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Разница из-за цен</h2>
          <p className="mt-0.5 text-sm text-slate-600">{period} (МСК)</p>
        </div>
        <SupplierSwitch scope={{...scope,choose:same=>{scope.choose(same);setPage(0);}}}/>
      </div>
      <p className="text-sm text-slate-600">Сравниваем один и тот же объём по новой и предыдущей цене.{!estimated && ' Сравниваются товары из справочника.'}</p>
      <div className="impact-totals" role="group" aria-label="Разница по направлениям изменения цен">
        {([['all', 'Итого', net], ['up', 'Подорожало', rise], ['down', 'Подешевело', fall]] as const).map(([key, label, amount]) => (
          <button type="button" key={key} data-tone={key} aria-pressed={direction === key}
            disabled={!rows.length || (key !== 'all' && !amount)}
            onClick={() => { setDirection(direction === key ? 'all' : key); setPage(0); }}>
            <span>{key !== 'all' && <IconTrendUp />}{label}</span>
            <strong>{rows.length ? formatSignedRub(amount) : '—'}</strong>
          </button>
        ))}
      </div>
      <div className="impact-options">
        <span aria-live="polite">
          {direction === 'all'
            ? <>Сравнений {rows.length} · Изменений {rows.length - unchanged}</>
            : (direction === 'up' ? 'Подорожало' : 'Подешевело') + ' · ' + shown.length}
        </span>
        {direction !== 'all'
          ? <button className="link" onClick={() => { setDirection('all'); setPage(0); }}>Показать все</button>
          : unchanged > 0 && <label className="flex min-h-10 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4 accent-accent" checked={includeFlat}
              onChange={e => { setIncludeFlat(e.target.checked); setPage(0); }} />
            Показать без изменений · {unchanged}
          </label>}
      </div>
      {disputedCount > 0 && <p className="text-sm text-warn">Не сходятся суммы в документах · {disputedCount}</p>}
      {visible.length > 0 ? (
        <div ref={table} className="price-page-anchor table-scroll adaptable-table-region rounded-lg border border-line" role="region" tabIndex={0} aria-label="Разница по товарам">
          <table className="adaptable-table impact-table w-full min-w-[690px] text-left text-sm">
            <thead className="table-head border-b border-line text-xs">
              <tr>
                <th scope="col" className="px-3 py-2.5">Товар и накладная</th>
                <th scope="col" className="px-3 py-2.5">Цена за единицу</th>
                <th scope="col" className="px-3 py-2.5 text-right">Разница за объём</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const { product, current, previous } = row;
                const amount = priceChangeAmount(row);
                const baseline = row.baselineRows ?? [previous];
                const documents = comparisonDocuments(baseline);
                const priorOwners = new Set(baseline.map(p=>p.vendorId));
                const change = !estimated && current.vendorId && !priorOwners.has(undefined) &&
                  (priorOwners.size>1 ? 'Несколько поставщиков' : !priorOwners.has(current.vendorId) ? 'Сменился поставщик' : '');
                return (
                  <tr className="border-b border-line align-top last:border-b-0" key={current.lineId ?? JSON.stringify([current.expenseId, current.productId])}>
                    <td className="table-row-main px-3 py-3">
                      <p className="text-base font-semibold">{current.rawName || product.name}</p>
                      <DocumentLink point={current} open={onOpenDocument} />
                      {current.basis === 'net' && <p className="text-xs text-slate-600">До начисления НДС</p>}
                    </td>
                    <td className="px-3 py-3" data-label="Цена за единицу">
                      <p className="reading-pair">
                        <span className="reading-before">{comparedPriceText(previous.unitPrice, current.unitPrice)} → </span>
                        <span className="reading-after"><strong>{comparedPriceText(current.unitPrice, previous.unitPrice)}</strong> ₽/{product.unit}</span>
                      </p>
                      {change && <p className="text-sm font-semibold">{change}{baseline.length === 1 && ' · ' + quantity.format(previous.quantity) + ' ' + product.unit}</p>}
                      {baseline.length > 1 && <p className="text-sm text-slate-600">Средняя за день · {quantity.format(previous.quantity)} {product.unit}</p>}
                      <ul>{documents.map(point => <li key={point.expenseId}>
                        <DocumentLink point={point} open={onOpenDocument} previous />
                      </li>)}</ul>
                    </td>
                    <td className="impact-amount px-3 py-3 text-right tabular-nums" data-label="Разница за объём"
                      data-tone={amount > 0 ? 'up' : amount < 0 ? 'down' : undefined}>
                      {row.roundingOnly ? <span className="text-sm text-slate-600">В пределах округления</span>
                        : <strong>{formatSignedRub(amount)}</strong>}
                      <div className="text-sm text-slate-600">за {quantity.format(current.quantity)} {product.unit}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-slate-600">{rows.length ? 'По сопоставимым закупкам разницы нет.' : eligibleCount ? 'Нет предыдущих закупок с той же единицей и условиями.' : 'Нет подходящих строк за этот период.'}</p>}
      {pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button className="btn" disabled={currentPage === 0} onClick={() => changePage(currentPage - 1)}>Назад</button>
          <span aria-live="polite">{currentPage + 1} / {pages}</span>
          <button className="btn" disabled={currentPage + 1 === pages} onClick={() => changePage(currentPage + 1)}>Далее</button>
        </div>
      )}
      <details className="rounded-lg border border-line px-3 py-2.5 text-sm">
        <summary className="cursor-pointer font-semibold">Как считается</summary>
        <p className="mt-2 text-slate-600">
          {estimated
            ? 'Для каждой строки берём среднюю цену того же товара у этого поставщика за предыдущий день закупки. Общую сумму делим на общее количество.'
            : 'Объединяем одинаковые позиции в накладной. За предыдущий день закупки у всех поставщиков делим общую сумму на общее количество этого товара.'}
          {' '}Разницу цен умножаем на купленное количество. Предыдущая закупка может быть до начала периода.
        </p>
        <p className="mt-2 text-slate-600">Для расчёта подошло {eligibleCount} из {coverage.length} строк. С предыдущей ценой · {comparedLines}. Без неё · {Math.max(0, eligibleCount - comparedLines)}.</p>
        {comparedLines > rows.length && <p className="mt-2 text-slate-600">Строк до объединения · {comparedLines}. Сравнений после объединения · {rows.length}.</p>}
        {rows.some(r => r.roundingOnly) && <p className="mt-2 text-slate-600">Если разница до копейки объясняется округлением сумм двух накладных, считаем цену прежней.</p>}
      </details>
      <CoverageList key={String(estimated)} coverage={coverage} estimated={estimated} onOpenDocument={onOpenDocument} onEditLine={onEditLine} />
    </section>
  );
}

function CoverageList({ coverage, estimated, onOpenDocument, onEditLine }: {
  coverage: PriceCoverageRow[];
  estimated: boolean;
  onOpenDocument: (id: string, lineIds?: readonly string[]) => void;
  onEditLine: (expenseId: string, lineId: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [page, setPage] = useState(0);
  const excluded = coverage.filter((row) => !(estimated ? row.estimateCompared : row.confirmedCompared));
  const getReason = (row: PriceCoverageRow) => coverageStatus(estimated ? row.estimateIssue : row.confirmedIssue, false,
    estimated ? row.estimateTaxGap : row.confirmedTaxGap);
  const reasons = new Map<string, number>();
  for (const row of excluded) {
    const text = getReason(row);
    reasons.set(text, (reasons.get(text) ?? 0) + 1);
  }
  const selected = reasons.has(reason) ? reason : '';
  const rows = selected ? excluded.filter((row) => getReason(row) === selected) : excluded;
  const pages = Math.ceil(rows.length / pageSize);
  const index = Math.min(page, Math.max(0, pages - 1));
  if (!excluded.length) return null;
  return (
    <details className="rounded-md border border-line p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Почему строки не вошли в сравнение · {excluded.length}</summary>
      <label className="mt-3 block max-w-lg">
        Причина
        <select className="field mt-1" value={selected} onChange={(event) => { setReason(event.target.value); setPage(0); }}>
          <option value="">Все причины</option>
          {[...reasons].sort((a, b) => b[1] - a[1]).map(([text, count]) => <option key={text} value={text}>{text} · {count}</option>)}
        </select>
      </label>
      <ul className="mt-2 divide-y divide-line">
        {rows.slice(index * pageSize, (index + 1) * pageSize).map((row) => (
          <li className="py-2" key={row.line.id}>
            <div className="font-medium">{row.line.rawName}</div>
            <div className="text-slate-600">{getReason(row)}</div>
            <div className="flex flex-wrap gap-x-3">
              <button className="link text-left" onClick={() => onOpenDocument(row.document.id, [row.line.id])}>
                {formatDate(row.document.date)} · {row.document.documentNumber ? `№ ${row.document.documentNumber} · ` : ''}{row.document.vendor}
              </button>
              {!row.line.meta?.service && (estimated ? row.estimateIssue : row.confirmedIssue) && (
                <button className="link" onClick={() => onEditLine(row.document.id, row.line.id)}>Проверить строку</button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between">
          <button className="btn" disabled={index === 0} onClick={() => setPage(index - 1)}>Назад</button>
          <span>{index + 1} / {pages}</span>
          <button className="btn" disabled={index + 1 === pages} onClick={() => setPage(index + 1)}>Далее</button>
        </div>
      )}
    </details>
  );
}
