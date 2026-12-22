import { expect, test } from 'vitest';
import { priceScale, priceLabel } from './priceScale';

test('горизонтальная линия показана в центре, микросдвиг не выглядит скачком', () => {
  const ticks = priceScale([{price: 500}, {price: 500}]);
  expect(ticks.at(-1)! - 500).toBe(500 - ticks[0]);
  const micro = priceScale([{price: 26.61802}, {price: 26.61801}]);
  expect(micro.at(-1)! - micro[0]).toBeGreaterThan(1);
});

test('ось вмещает весь ряд, подписи различимы для крупных и мелких цен', () => {
  for (const prices of [[0.000172,0.000171], [9,21000], [0.09,0.11], [179.576,179.575], [0], [5450000,5450001], [1, 1.01, 11]]) {
    const ticks = priceScale(prices.map(price => ({price})));
    expect(ticks[0]).toBeGreaterThanOrEqual(0);
    expect(ticks[0]).toBeLessThanOrEqual(Math.min(...prices));
    expect(ticks.at(-1)!).toBeGreaterThanOrEqual(Math.max(...prices));
    expect(ticks.length).toBeLessThanOrEqual(7);
    expect(new Set(ticks.map(n => n.toLocaleString('ru-RU', {maximumSignificantDigits:6}))).size).toBe(ticks.length);
  }
});

test('при крутом спаде у нижнего края цена рядом с точкой, а не на уровне соседней покупки', () => {
  const area = {x: 40, y: 30, width: 270, height: 130};
  const points = [{x: 40, y: 80}, {x: 130, y: 55}, {x: 220, y: 30}, {x: 310, y: 145}];
  const last = priceLabel(points, 3, 29, area, [])!;
  expect(last.x + last.half).toBeLessThan(310);
  expect(Math.abs(last.y - 145)).toBeLessThanOrEqual(6);
  expect(priceLabel(points, 2, 29, area, [last])?.y).toBe(16);
  const rising = points.map(p => ({x: p.x, y: 175 - p.y}));
  expect(priceLabel(rising, 3, 29, area, [])?.y).toBe(16);
});

test('подписи пропускаются, если перекроют другую цену или выйдут за границу', () => {
  const area = {x: 0, y: 30, width: 100, height: 100};
  const points = [{x: 50, y: 130}];
  const label = priceLabel(points, 0, 40, area, [])!;
  expect(priceLabel(points, 0, 40, area, [label])).toBeUndefined();
  expect(priceLabel(points, 0, 60, area, [])).toBeUndefined();
});
