import type { McpMarketItem, McpMarketPage } from "../domain/v2/types";

type Category = McpMarketPage["categories"][number];
type Snapshot = { items: McpMarketItem[]; updatedAt: string; total: number; categories: Category[] };
let firstPage: Promise<Snapshot> | undefined;
let entireCatalog: Promise<Snapshot> | undefined;

async function fetchCatalog(file: string, compressed = false): Promise<Snapshot> {
  const response = await fetch(`${import.meta.env.BASE_URL}${file}`, { signal: AbortSignal.timeout(compressed ? 40_000 : 10_000) });
  if (!response.ok) throw new Error("MCP 目录暂时无法读取。");
  const source = compressed && response.body ? new Response(response.body.pipeThrough(new DecompressionStream("gzip"))) : response;
  const data = await source.json() as Snapshot;
  if (!Array.isArray(data.items) || !Array.isArray(data.categories) || !data.updatedAt) throw new Error("MCP 目录格式无效。");
  return data;
}

export async function readBrowserMcpMarket(query: { auth?:string; q?: string; category?: string; page?: number; limit?: number } = {}): Promise<McpMarketPage> {
  const term = query.q?.trim().toLocaleLowerCase() ?? "";
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.max(1, Math.min(query.limit ?? 36, 120));
  const isRecommended = query.category === "recommended";
  const useFirstPage = !query.auth && (isRecommended || !term && !query.category && page === 1 && limit <= 36);
  const data = useFirstPage
    ? await (firstPage ??= fetchCatalog("mcp-market.json").catch(error => { firstPage = undefined; throw error; }))
    : await (entireCatalog ??= fetchCatalog("mcp-market.pack", true).catch(error => { entireCatalog = undefined; throw error; }));
  const pool = query.auth ? data.items.filter(item => query.auth==="key" ? ["api-key","bearer"].includes(item.authHint) : item.authHint===query.auth) : data.items;
  const matches = term
    ? pool.filter(item => `${item.title} ${item.name} ${item.description} ${item.url}`.toLocaleLowerCase().includes(term))
    : pool;
  const recommended = matches.filter(item => item.recommended);
  const filtered = isRecommended ? recommended : query.category ? matches.filter(item => item.category === query.category) : matches;
  const total = useFirstPage && !isRecommended ? data.total : filtered.length;
  const start = (page - 1) * limit;
  const termCategories = new Map<string, Category>();
  if (term || query.auth) for (const item of matches) {
    const current = termCategories.get(item.category);
    termCategories.set(item.category, { key: item.category, label: item.categoryLabel, count: (current?.count ?? 0) + 1 });
  }
  return { page, limit, total, items: filtered.slice(start, start + limit), hasMore: start + limit < total,
    categories: term || query.auth ? [...termCategories.values()] : data.categories, recommendedIds: recommended.map(item => item.id), recommendedTotal: recommended.length,
    sync: { status: "ok", cursor: null, hasMore: false, pageCount: 1, serverCount: data.total, fullSyncCompleted: true,
      lastSuccessAt: data.updatedAt, lastAttemptAt: data.updatedAt, error: null }, canAdmin: false };
}
