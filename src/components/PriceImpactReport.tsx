import { useState } from 'react';
import { formatDate, formatSignedRub } from '../lib/format';
import type { InvoicePriceImpact } from '../lib/invoicePrices';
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
  estimates,
  estimateEligibleCount,
  confirmed,
  confirmedEligibleCount,
  disputedCount,
  onOpenDocument,
}: {
  estimates: InvoicePriceImpact[];
  estimateEligibleCount: number;
  confirmed: PriceImpact[];
  confirmedEligibleCount: number;
  disputedCount: number;
  onOpenDocument: (id: string) => void;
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
    <section className="card min-w-0 space-y-4 p-4" aria-label="Влияние цен за период">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Метод сравнения">
        <button className="btn" aria-pressed={estimated} onClick={() => { setMode('estimate'); setPage(0); }}>Оценка по накладным</button>
        <button className="btn" aria-pressed={!estimated} onClick={() => { setMode('confirmed'); setPage(0); }}>Подтверждённое сравнение</button>
      </div>
      <p className="text-sm text-slate-600">
        {estimated
          ? 'База — средняя цена за последний более ранний день у того же поставщика. Средняя взвешена по количеству.'
          : 'База — последняя сопоставимая закупка этой модели по предприятию, включая закупки у других поставщиков.'}
        {' '}Влияние строки = её сумма − количество × цена базы. Базовые счета могут быть старше выбранного периода.
      </p>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {([['Итого', net], ['Подорожание', rise], ['Удешевление', fall]] as const).map(([label, amount]) => (
          <div className="rounded-md border border-line p-3" key={label}>
            <dt className="text-slate-600">{label}</dt>
            <dd className="num font-bold">{rows.length ? formatSignedRub(amount) : '—'}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        С базой сравнения {rows.length} из {eligibleCount} допущенных строк · нулевой эффект у {unchanged}
      </p>
      {unconfirmed > 0 && <p className="text-sm text-warn">У {unconfirmed} сравнений требуют подтверждения НДС, доставка или итог после скидки.</p>}
      {disputedCount > 0 && <p className="text-sm text-warn">Документов исключено из-за расхождения со строками: {disputedCount}.</p>}
      {visible.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[690px] text-left text-sm">
            <thead className="border-b border-line text-xs text-slate-600">
              <tr><th className="p-2">Позиция и текущий счёт</th><th className="p-2">База сравнения</th><th className="p-2 text-right">Влияние</th></tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const { product, current, previous, amount } = row;
                const baseline = 'baselineRows' in row ? row.baselineRows : [previous];
                const documents = [...new Map(baseline.map((point) => [point.expenseId, point])).values()];
                return (
                  <tr className="border-b border-line align-top" key={current.lineId ?? JSON.stringify([current.expenseId, current.productId])}>
                    <td className="p-2">
                      <p className="font-semibold">{current.rawName || product.name}</p>
                      <DocumentLink point={current} open={onOpenDocument} />
                      <p className="num text-xs">{quantity.format(current.quantity)} {product.unit} · {unitPrice.format(current.unitPrice)} ₽/{product.unit}</p>
                      {'termsUnconfirmed' in row && row.termsUnconfirmed && <p className="text-xs text-warn">Уточнить условия цены</p>}
                    </td>
                    <td className="p-2">
                      <p className="num">{unitPrice.format(previous.unitPrice)} ₽/{product.unit}</p>
                      <ul className="text-xs">{documents.map((point) => <li key={point.expenseId}><DocumentLink point={point} open={onOpenDocument} /></li>)}</ul>
                    </td>
                    <td className="num p-2 text-right whitespace-nowrap">{formatSignedRub(amount)}</td>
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
    </section>
  );
}
