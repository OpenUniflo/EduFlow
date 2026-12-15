import { classRequest } from "./client";
import {
  receiptWorkflowSummaries,
  type ClassReceiptSummary,
} from "./receiptLinks";
import { BrowserWorkflowApi } from "@/features/workflow/browser/BrowserWorkflowApi";
import type { WorkflowApiV2 } from "@/features/workflow/repository/v2/WorkflowApiV2";
import type { WorkflowSummaryV2 } from "@/features/workflow/domain/v2/types";

export const STUDENT_WORK_PAGE_SIZE = 24;
const SERVER_PAGE_SIZE = 48;

export type StudentWorkCollection = {
  items: WorkflowSummaryV2[];
  /** A remote receipt read failed, but the local works are still usable. */
  warning?: string;
};

type ReceiptsResponse = { receipts: ClassReceiptSummary[] };
type BrowserPortfolioApi = {
  portfolioWorkflows(submitted: WorkflowSummaryV2[]): Promise<WorkflowSummaryV2[]>;
};

export function studentWorkMeta(item: WorkflowSummaryV2) {
  const parts = [`v${item.revision}`];
  if (item.sourceName) parts.push(item.sourceName);
  if (typeof item.nodeCount === "number") parts.push(`${item.nodeCount} 个节点`);
  return parts.join(" · ");
}

/** Search the complete collection, not only the page currently on screen. */
export function filterStudentWorks(
  items: readonly WorkflowSummaryV2[],
  query: string,
) {
  const search = query.trim().toLocaleLowerCase();
  if (!search) return [...items];
  return items.filter((item) =>
    `${item.name} ${item.description} ${item.sourceName ?? ""}`
      .toLocaleLowerCase()
      .includes(search),
  );
}

export function pageStudentWorks(
  items: readonly WorkflowSummaryV2[],
  query: string,
  page: number,
  pageSize = STUDENT_WORK_PAGE_SIZE,
) {
  const filtered = filterStudentWorks(items, query);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return {
    items: filtered.slice((current - 1) * pageSize, current * pageSize),
    total: filtered.length,
    page: current,
    pages,
    pageSize,
  };
}

/** Archived, deleted and duplicate identities never reach the picker. */
function availableWorks(items: readonly WorkflowSummaryV2[]) {
  const byId = new Map<string, WorkflowSummaryV2>();
  for (const item of items) {
    if (item.archived) byId.delete(item.workflowId);
    else byId.set(item.workflowId, item);
  }
  return [...byId.values()];
}

/**
 * One personal collection like Works: submitted class works plus the account's
 * local documents, with the local document supplying the current revision.
 */
export async function loadBrowserStudentWorks(
  api: BrowserPortfolioApi,
  receipts: readonly ClassReceiptSummary[],
) {
  return availableWorks(
    await api.portfolioWorkflows(receiptWorkflowSummaries([...receipts])),
  );
}

/** The server keeps pagination authoritative; walk it so search sees every page. */
export async function loadServerStudentWorks(
  api: Pick<WorkflowApiV2, "listPage">,
) {
  const items: WorkflowSummaryV2[] = [];
  let fetched = 0;
  for (let page = 1; page <= 10_000; page += 1) {
    const result = await api.listPage({
      search: "",
      scope: "all",
      sort: "updated",
      page,
      pageSize: SERVER_PAGE_SIZE,
    });
    items.push(...result.items);
    fetched += result.items.length;
    if (!result.items.length || fetched >= result.total) break;
  }
  return availableWorks(items);
}

/**
 * A remote receipt failure must not hide local works. The warning is explicit
 * and the caller can offer a retry without discarding the local collection.
 */
export async function collectStudentWorks({
  api,
  browser,
  readReceipts,
}: {
  api: WorkflowApiV2;
  browser: boolean;
  readReceipts(): Promise<ReceiptsResponse>;
}): Promise<StudentWorkCollection> {
  if (!browser) return { items: await loadServerStudentWorks(api) };

  let receipts: ClassReceiptSummary[] = [];
  let warning: string | undefined;
  try {
    const response = await readReceipts();
    if (Array.isArray(response?.receipts)) receipts = response.receipts;
  } catch {
    warning =
      "云端提交记录暂时无法读取；已显示本机作品，可以继续选择或重试同步。";
  }
  return {
    items: await loadBrowserStudentWorks(
      api as WorkflowApiV2 & BrowserPortfolioApi,
      receipts,
    ),
    warning,
  };
}

export function loadStudentWorks(
  api: WorkflowApiV2,
  readReceipts: () => Promise<ReceiptsResponse> = () =>
    classRequest<ReceiptsResponse>("my-receipts"),
) {
  return collectStudentWorks({
    api,
    browser: api instanceof BrowserWorkflowApi,
    readReceipts,
  });
}

/** Resolve the real name/revision for the selected work after a reload. */
export async function loadStudentWorkSummary(
  api: Pick<WorkflowApiV2, "get">,
  workflowId: string,
): Promise<WorkflowSummaryV2> {
  const document = await api.get(workflowId);
  return {
    workflowId,
    name: document.definition.name || workflowId,
    revision: document.definition.revision,
    description: document.definition.description,
  };
}
