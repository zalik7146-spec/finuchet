import { formatDate, historyPriceText, unitPriceText as priceText } from '../lib/format';
import { dayTitle, type DocumentPrice, type PositionHistory } from '../lib/positionHistory';
import { IconChevronDown } from './icons';
import { SupplierNotice } from './SupplierScope';

const precision = (n: number, digits: number) =>
  Math.abs(n) > 0 && Math.abs(n) < 10 ** -digits
    ? n.toLocaleString('ru-RU', { maximumSignificantDigits: 2 })
    : n.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (n: number, digits: number) => (n > 0 ? '+' : '') + (digits===2 ? priceText(n) : precision(n, digits));

export function PriceChange({ point, unit, compact = false }: { point: DocumentPrice; unit: string; compact?: boolean }) {
  if (point.taxGap) return <span className="price-status" data-tone="check">Сверить НДС</span>;
  if (point.delta === null || point.percent === null) return <span className="price-status">Первая цена</span>;
  if (point.delta === 0) return <span className="price-status">Без изменений</span>;
  const rising = point.delta > 0;
  const label = rising ? 'Подорожало' : 'Подешевело';
  return (
    <span className={compact ? 'price-shift' : 'price-shift price-shift-detail'} data-tone={rising ? 'up' : 'down'}>
      <span className="price-shift-percent">
        <span className={compact ? 'sr-only' : undefined}>{label} </span>
        <svg className="price-arrow" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
          <path d={rising ? 'M8 14V2m-5 5 5-5 5 5' : 'M8 2v12m-5-5 5 5 5-5'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        {signed(point.percent, 1)}%
      </span>
      <span className="price-shift-delta">{signed(point.delta, 2)} ₽/{unit}</span>
    </span>
  );
}

export function PriceReading({ position, point, previous, showTerms = true }: {
  position: PositionHistory;
  point: DocumentPrice;
  previous?: DocumentPrice;
  showTerms?: boolean;
}) {
  const old = previous && historyPriceText(previous.price, point.price, point.delta);
  const current = historyPriceText(point.price, previous?.price, point.delta);
  const from = previous && ('Было ' + formatDate(previous.doc.date) +
    (previous.purchases || dayTitle(previous) !== dayTitle(point) ? ' · ' + dayTitle(previous) : ''));
  return <>
    <span className="reading-name">
      <strong>{position.name}</strong>
      {showTerms && position.terms && <span className="reading-terms">{position.terms}</span>}
    </span>
    <span className="reading-vendor">
      <time dateTime={point.doc.date}>{formatDate(point.doc.date)}</time> · {dayTitle(point)}
      <SupplierNotice point={point} previous={previous} unit={position.unit} />
    </span>
    <span className="reading-prices" title={from}>
      <span className="reading-pair">
        {previous && <span className="reading-before">{old} → </span>}
        <span className="reading-after"><strong>{current}</strong> ₽/{position.unit}</span>
      </span>
      {from && <span className="reading-base">{from}</span>}
    </span>
    <span className="reading-status"><PriceChange point={point} unit={position.unit} compact /></span>
    <IconChevronDown className="reading-more" width={18} height={18} />
  </>;
}
