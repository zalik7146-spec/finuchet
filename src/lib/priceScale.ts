/** Изменение в доли копейки не должно занимать всю высоту графика.
 * Нижняя граница неотрицательна, шаг подписей соответствует масштабу цены. */
export function priceScale(points: ReadonlyArray<{ price: number }>) {
  let min = Infinity, max = 0;
  for (const {price} of points) {
    if (!Number.isFinite(price) || price < 0) continue;
    min = Math.min(min, price);
    max = Math.max(max, price);
  }
  if (!max) return [0, 0.25, 0.5, 0.75, 1];
  const span = Math.max(max - min, max * 0.04);
  const approxStep = span / 4;
  const power = 10 ** Math.floor(Math.log10(approxStep));
  const step = ([1, 2, 2.5, 5, 10].find(n => n * power >= approxStep) ?? 10) * power;
  const middle = (min + max) / 2;
  const start = Math.max(0, Math.floor((middle - span / 2) / step + 1e-10));
  const end = Math.max(start + 2, Math.ceil((middle + span / 2) / step - 1e-10));
  return Array.from({length: end - start + 1}, (_, i) => Number(((start + i) * step).toPrecision(12)));
}

type PlotPoint = { x: number; y: number; gap?: boolean };
export type PriceLabel = { x: number; y: number; half: number };

/** Координаты в пикселях. Подпись остаётся рядом с точкой даже у края шкалы.
 * Если свободного места нет, цена по-прежнему доступна в сводке над графиком. */
export function priceLabel(
  points: (PlotPoint | undefined)[], index: number, half: number,
  area: { x: number; y: number; width: number; height: number }, occupied: PriceLabel[],
): PriceLabel | undefined {
  const point = points[index];
  if (!point || 2 * half > area.width) return;
  const {x, y} = point;
  const left = area.x + half, right = area.x + area.width - half;
  const center = Math.max(left, Math.min(right, x));
  const options = [
    [center, y - 14], [center, y + 23],
    [x - half - 16, y + 4], [x + half + 16, y + 4],
    [center, y - 22], [center, y + 30],
  ];
  for (const [cx, cy] of options) {
    if (cx < left || cx > right || cy < 14 || cy + 6 > area.y + area.height) continue;
    if (occupied.some(p => Math.abs(cx - p.x) < half + p.half + 4 && Math.abs(cy - p.y) < 20)) continue;
    const l = cx - half, r = cx + half;
    const intersects = points.some((p, i) => {
      if (!p) return false;
      if (p.x >= l - 7 && p.x <= r + 7 && p.y > cy - 20 && p.y < cy + 12) return true;
      const a = points[i - 1];
      if (!a || p.gap || p.x < l || a.x > r || p.x === a.x) return false;
      const heightAt = (v: number) => a.y + (p.y - a.y) * (v - a.x) / (p.x - a.x);
      const y1 = heightAt(Math.max(a.x, l)), y2 = heightAt(Math.min(p.x, r));
      return Math.min(y1, y2) < cy + 6 && Math.max(y1, y2) > cy - 14;
    });
    if (!intersects) return { x: cx, y: cy, half };
  }
}
