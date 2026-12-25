/**
 * Where focus may go when the entry at `index` disappears, best first: the
 * entries after it in order, then those before it, nearest first.
 */
export function neighbours<T>(entries: readonly T[], index: number): T[] {
  return [...entries.slice(index + 1), ...entries.slice(0, index).reverse()];
}
