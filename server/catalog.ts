interface CatalogCandidate {
  id: string;
  name: string;
  aliases: string[];
  unit: string;
}

const words = (value: string) => value.toLocaleLowerCase('ru').match(/[\p{L}\p{N}]{3,}/gu) ?? [];

/** При текстовом источнике поднимает совпадения, для сканов сохраняет приоритет,
 * переданный клиентом по истории закупок. Размер каталога ограничен до промпта. */
export function shortlistProducts<T extends CatalogCandidate>(products: T[], context: string): T[] {
  const search = new Set(words(context));
  const ranked = products.map((product) => ({
    product,
    matches: Math.max(...[product.name, ...product.aliases].map((name) =>
      words(name).reduce((score, word) => score + (search.has(word) ? word.length : 0), 0))),
  })).sort((a, b) => b.matches - a.matches);
  const selected: T[] = [];
  let characters = 0;
  for (const { product } of ranked) {
    const length = product.id.length + product.name.length + product.unit.length
      + product.aliases.reduce((sum, alias) => sum + alias.length + 2, 0) + 18;
    if (selected.length >= 300 || characters + length > 36_000) break;
    characters += length;
    selected.push(product);
  }
  return selected;
}
