import { expect, test } from 'vitest';
import { shortlistProducts } from './catalog';

test('редкое точное совпадение по алиасу попадает в ограниченный каталог', () => {
  const entries = Array.from({ length: 500 }, (_, n) => ({
    id: String(n), name: `Позиция ${n}`, unit: 'кг', aliases: n === 420 ? ['Гречневая крупа'] : [],
  }));
  const current = shortlistProducts(entries, 'Партия — гречневая крупа');
  expect(current).toHaveLength(300);
  expect(current[0].id).toBe('420');
  expect(shortlistProducts(entries, '')[0].id).toBe('0');
});
