import { useState } from 'react';
import { formatDate, formatSignedRub } from '../lib/format';
import type { InvoicePriceImpact } from '../lib/invoicePrices';
import { coverageStatus, type PriceCoverageRow } from '../lib/priceCoverage';
import { summarizePriceImpacts, type PriceImpact, type PurchasePrice } from '../lib/prices';

const pageSize = 15;
const unitPrice = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const quantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });

function DocumentLink({ point, open }: { point: PurchasePrice; open: (id: string) => void }) {
  return (
    <button className="link text-left" onClick={() => open(point.expenseId)}>
      {point.documentNumber ? '№ ' + point.documentNumber + ' · ' : ''}{formatDate(point.date)} · {point.vendor}
    </button>
  );
}

export function PriceImpactReport({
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
  period: string;
  estimates: InvoicePriceImpact[];
  estimateEligibleCount: number;
  confirmed: PriceImpact[];
  confirmedEligibleCount: number;
  coverage: PriceCoverageRow[];
  disputedCount: number;
  onOpenDocument: (id: string) => void;
  onEditLine: (expenseId: string, lineId: string) => void;
}) {
  const [mode, setMode] = useState<'estimate' | 'confirmed'>('estimate');
  const [page, setPage] = useState(0);
  const estimated = mode === 'estimate';
  const rows: (PriceImpact | InvoicePriceImpact)[] = estimated ? estimates : confirmed;
  const eligibleCount = estimated ? estimateEligibleCount : confirmedEligibleCount;
  const { rise, fall, net, unchanged } = summarizePriceImpacts(rows);
  const pages = Math.ceil(rows.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const visible = rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const unconfirmed = estimated ? estimates.filter((row) => row.termsUnconfirmed).length : 0;

  return (
    <section className="card min-w-0 space-y-4 p-3 sm:p-4" aria-label="Влияние цен за период">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Изменение затрат</h2>
          <p className="mt-0.5 text-sm text-slate-600">{period} (МСК)</p>
        </div>
        <div className="section-switch" role="group" aria-label="Метод сравнения">
          <button className="section-option" aria-pressed={estimated} onClick={() => { setMode('estimate'); setPage(0); }}>Оценка по накладным</button>
          <button className="section-option" aria-pressed={!estimated} onClick={() => { setMode('confirmed'); setPage(0); }}>Подтверждённое сравнение</button>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 sm:gap-3">
        {([['Итого', net], ['Подорожание', rise], ['Снижение цен', fall]] as const).map(([label, amount], index) => (
          <div className={`min-w-0 rounded-lg border border-line p-3 ${index === 0 ? 'col-span-2 bg-blue-50/65 sm:col-span-1' : ''}`} key={label}>
            <dt className="text-slate-600">{label}</dt>
            <dd className={`mt-1 wrap-anywhere text-xl font-bold tracking-tight tabular-nums ${index === 1 ? 'text-warn' : index === 2 ? 'text-ok' : ''}`}>{rows.length ? formatSignedRub(amount) : '—'}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-slate-600">
        С базой сравнения {rows.length} из {eligibleCount} допущенных строк · нулевой эффект у {unchanged}
      </p>
      {unconfirmed > 0 && <p className="text-sm text-warn">Сравнений с неподтверждёнными условиями в текущем документе или базе: {unconfirmed}.</p>}
      {disputedCount > 0 && <p className="text-sm text-warn">Документов исключено из-за расхождения со строками: {disputedCount}.</p>}
      {visible.length > 0 ? (
        <div className="table-scroll adaptable-table-region rounded-lg border border-line" role="region" tabIndex={0} aria-label="Таблица влияния цен">
          <table className="adaptable-table w-full min-w-[690px] text-left text-sm">
            <thead className="table-head border-b border-line text-xs">
              <tr><th scope="col" className="px-3 py-2.5">Позиция и текущий счёт</th><th scope="col" className="px-3 py-2.5">База сравнения</th><th scope="col" className="px-3 py-2.5 text-right">Влияние, ₽</th></tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const { product, current, previous, amount } = row;
                const baseline = 'baselineRows' in row ? row.baselineRows : [previous];
                const documents = [...new Map(baseline.map((point) => [point.expenseId, point])).values()];
                const review = 'termsToReview' in row ? row.termsToReview : [];
                const currentTerms = review.find(({ point }) => point.lineId === current.lineId);
                return (
                  <tr className="border-b border-line align-top last:border-b-0" key={current.lineId ?? JSON.stringify([current.expenseId, current.productId])}>
                    <td className="table-row-main px-3 py-2.5">
                      <p className="font-semibold">{current.rawName || product.name}</p>
                      <DocumentLink point={current} open={onOpenDocument} />
                      <p className="num text-xs">{quantity.format(current.quantity)} {product.unit} · {unitPrice.format(current.unitPrice)} ₽/{product.unit}</p>
                      {currentTerms && (
                        <div className="mt-1 text-xs text-warn">
                          Проверьте {currentTerms.issues.join(', ')}
                          {current.lineId && <button className="link block text-left" onClick={() => onEditLine(current.expenseId, current.lineId!)}>Открыть условия строки</button>}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5" data-label="Предыдущая цена">
                      <p className="num">{unitPrice.format(previous.unitPrice)} ₽/{product.unit}</p>
                      <ul className="text-xs">{documents.map((point) => <li key={point.expenseId}><DocumentLink point={point} open={onOpenDocument} /></li>)}</ul>
                      {review.some(({ point }) => point.lineId !== current.lineId) && (
                        <details className="mt-1 text-xs text-warn">
                          <summary className="cursor-pointer">Условия базы требуют проверки</summary>
                          <ul className="mt-1 space-y-1">
                            {review.filter(({ point }) => point.lineId !== current.lineId).map(({ point, issues }) => (
                              <li key={point.lineId}>
                                <DocumentLink point={point} open={onOpenDocument} /> · проверьте {issues.join(', ')}
                                {point.lineId && <button className="link block text-left" onClick={() => onEditLine(point.expenseId, point.lineId!)}>Открыть условия базы</button>}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums" data-label="Влияние">{formatSignedRub(amount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-slate-600">{eligibleCount ? 'За период есть подходящие строки, но для них нет более ранней сопоставимой цены.' : 'За период нет строк, подходящих для этого способа сравнения.'}</p>}
      {pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button className="btn" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Назад</button>
          <span>{currentPage + 1} / {pages}</span>
          <button className="btn" disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>Далее</button>
        </div>
      )}
      <details className="rounded-lg border border-line px-3 py-2.5 text-sm">
        <summary className="cursor-pointer font-semibold">Как считается</summary>
        <p className="mt-2 text-slate-600">
          {estimated
            ? 'База — средняя цена за последний более ранний день у того же поставщика. Средняя взвешена по количеству. Для вывода об экономии нужны сопоставимые условия и подтверждённая закупка.'
            : 'База — последняя сопоставимая закупка этой модели по предприятию, включая закупки у других поставщиков.'}
          {' '}Влияние строки = её сумма − количество × цена базы. Базовые счета могут быть старше выбранного периода.
        </p>
        <p className="mt-2 text-slate-600">Всего строк: {coverage.length} · допущено к оценке: {estimateEligibleCount} · с базой: {estimates.length} · подтверждено: {confirmed.length}</p>
      </details>
      <CoverageList key={mode} coverage={coverage} estimated={estimated} onOpenDocument={onOpenDocument} onEditLine={onEditLine} />
    </section>
  );
}

function CoverageList({ coverage, estimated, onOpenDocument, onEditLine }: {
  coverage: PriceCoverageRow[];
  estimated: boolean;
  onOpenDocument: (id: string) => void;
  onEditLine: (expenseId: string, lineId: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [page, setPage] = useState(0);
  const excluded = coverage.filter((row) => !(estimated ? row.estimateCompared : row.confirmedCompared));
  const getReason = (row: PriceCoverageRow) => coverageStatus(estimated ? row.estimateIssue : row.confirmedIssue, false);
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
              <button className="link text-left" onClick={() => onOpenDocument(row.document.id)}>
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
