import { dataOrThrow } from "./query.js";
type Row = Record<string,unknown>;
type RangeQuery = { range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: { code?: string; message: string } | null }> };

export async function fetchAllNavigationRows(query: RangeQuery, label: string) {
  const rows: Row[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const result = await query.range(from, from + pageSize - 1);
    const page = dataOrThrow(result.data as Row[] | null, result.error as never, label);
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export async function fetchNavigationRowsByChunks(values: string[], queryForChunk: (chunk: string[]) => RangeQuery, label: string) {
  const rows: Row[] = [];
  const uniqueValues = [...new Set(values)].sort();
  const maximumIds = 100;
  const maximumEncodedCharacters = 4_000;
  let chunk: string[] = [];
  let encodedCharacters = 0;
  for (const value of uniqueValues) {
    const encodedSize = encodeURIComponent(value).length + 3;
    if (chunk.length && (chunk.length >= maximumIds || encodedCharacters + encodedSize > maximumEncodedCharacters)) {
      rows.push(...await fetchAllNavigationRows(queryForChunk(chunk), label));
      chunk = [];
      encodedCharacters = 0;
    }
    chunk.push(value);
    encodedCharacters += encodedSize;
  }
  if (chunk.length) rows.push(...await fetchAllNavigationRows(queryForChunk(chunk), label));
  return rows;
}
