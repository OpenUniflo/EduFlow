import {courseEditionLabel,positionLinks} from "@/shared/learning/courseLocations";
import {selectedSubmission} from "@/shared/learning/submissionHistory";
import {browserTimeZone,dateKeyInTimeZone,formatTimeInTimeZone} from "@/shared/learning/records";
import {practiceDestination} from "@/shared/learning/practiceLink";
import {courseGroups,taskHistoryUrl} from "@/shared/learning/courseGroups";
import { readAccountData } from "@/shared/browser/accountStore";
import { runStatusLabels } from "../editor/v2/executionObservation";
import "../editor/v2/runDetails.css";
import { CloudVersionChoice } from "../browser/BrowserWorkflowSync";
import type { SyncConflict } from "../browser/browserDraftSync";
import { WorkflowTransfer, resumeImport } from "../editor/v2/WorkflowTransfer";
import {TemplateGallery} from "@/features/course/classroom/TeachingSources";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { browserWorkflow } from "@/shared/browser/release";
import { BrowserWorkflowApi } from "../browser/BrowserWorkflowApi";
import { Fragment, type MouseEventHandler, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, ChevronDown, Clock3, FileText, FolderOpen, GitBranch, History, Link2, MoreHorizontal, Paperclip, Plus, Search, X } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiRequestError } from "@/shared/api/apiClient";
import { workflowApiV2 } from "../application/v2/useWorkflowV2Controller";
import { workflowErrorMessage } from "../repository/v2/WorkflowApiV2";
import { WorkflowDependencyList } from "../editor/v2/WorkflowDependencyList";
import type { WorkflowDeleteImpact, WorkflowEditorFocus, WorkflowLibraryPage as LibraryPage, WorkflowSummaryV2 } from "../domain/v2/types";
import type { MyPracticeSubmission, PracticeSubmissionStatus } from "@/shared/learning/practiceSubmission";
import { Button } from "@/shared/ui/Button";
import { COMMAND_PALETTE_COURSE_EVENT } from "@/shared/ui/commandPaletteEvents";
import { Pill, PreviewBadge, TextField, type PillTone } from "@/shared/ui";
import { WorkflowDialog } from "../editor/v2/WorkflowDialog";
import { WorkflowCreateDialog } from "./WorkflowCreateDialog";
import { WorkflowRelationsDialog } from "./WorkflowRelationsDialog";
import { relationSummaryText } from "./workflowRelations";
import type { WorkflowVersionPreview } from "./worksPreview";
import { thumbnailNodes } from "./worksThumbnail";
import "./worksOverview.css";

import type { StudentDelivery } from "@/features/course/classroom/model";
import { currentTasks, deliveryKey, roundLabel, studentTaskStatus } from "@/features/course/classroom/studentCourseTasks";
import { classRequest, statusText, observeClasswork } from "@/features/course/classroom/client";
import { receiptUrl, receiptTaskKey, receiptWorkflowSummaries, type ClassReceiptSummary } from "@/features/course/classroom/receiptLinks";

type PortfolioTask = MyPracticeSubmission & { classTask?: { classId:string; receiptId?:string; delivery?:StudentDelivery; due?:number; key: string; deliveryId: string; className: string; revision: number; withdrawnAt: string | null } };

function receiptTimestamp(receipt: ClassReceiptSummary) {
  const parsed = Date.parse(receipt.time);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Summarize receipt metadata. The live task list scopes receipts to current deliveries first.
 */
export function classPortfolioItems(receipts: readonly ClassReceiptSummary[]): PortfolioTask[] {
  const groups = new Map<string, ClassReceiptSummary[]>();
  for (const receipt of receipts) {
    const key = receiptTaskKey(receipt);
    const group = groups.get(key);
    if (group) group.push(receipt);
    else groups.set(key, [receipt]);
  }
  return [...groups].map(([key, history]) => {
    const latest=history.sort((a,b)=>receiptTimestamp(b)-receiptTimestamp(a))[0];
    const currentDelivery = history.filter(receipt => receipt.delivery === latest.delivery).sort((a,b)=>b.attempt-a.attempt);

    const receipt=selectedSubmission(currentDelivery,row=>row.id,row=>!!row.withdrawnAt)??currentDelivery[0];
    const withdrawnAt=receipt.withdrawnAt??null;
    return {
      classTask: {key,classId:receipt.classId, receiptId:receipt.id, deliveryId: receipt.delivery, className: receipt.className, revision: receipt.revision, withdrawnAt},
      courseId: receipt.courseId, assignmentId: receipt.taskId, courseTitle: receipt.course,
      positions:receipt.positions,
      assignmentTitle: receipt.title, status: receipt.status, attemptNumber: receipt.attempt,
      updatedAt: withdrawnAt ?? receipt.time, submittedAt: receipt.time,
      content: {kind:receipt.mode==="instruction"?"answer":"workflow", attachmentCount:0},
    };
  });
}

export function classDeliveryItems(rows: StudentDelivery[], receipts: ClassReceiptSummary[]): PortfolioTask[] {
  const current = currentTasks(rows);
  const ids = new Set(current.map(d => d.id));
  const due = new Map<string,number>();
  for (const d of rows) {
    if (ids.has(d.id) || (d.latest && d.latest.status !== "needs_revision")) continue;
    const key = deliveryKey(d);
    due.set(key, (due.get(key) ?? 0) + 1);
  }
  const metadata = new Map(classPortfolioItems(receipts.filter(r => ids.has(r.delivery))).map(item => [item.classTask?.deliveryId, item]));
  const live = current.map<PortfolioTask>(d => {
    const key = deliveryKey(d);
    const prior = metadata.get(d.id);
    // The live delivery owns the effective attempt, even if history is one fetch behind.
    const withdrawnAt = d.latest ? null : prior?.classTask?.withdrawnAt ?? null;
    const receiptId = d.latest?.id ?? (withdrawnAt ? prior?.classTask?.receiptId : undefined);
    return {
      classTask: {key,classId:d.classId, deliveryId:d.id, delivery:d, className:d.className, revision:d.revision, withdrawnAt, receiptId, due:due.get(key)},
      courseId:d.courseId, assignmentId:d.taskId, courseTitle:d.courseTitle, assignmentTitle:d.choiceLabel ?? d.title,
      positions:receiptId && receiptId===prior?.classTask?.receiptId && prior.classTask.revision===d.revision?
        prior.positions:undefined,
      status:d.latest?.status??"draft", attemptNumber:d.latest && d.latest.id===prior?.classTask?.receiptId ? prior.attemptNumber:null,
      updatedAt:d.latest?.created_at??prior?.updatedAt??d.publishedAt, submittedAt:d.latest?.created_at,
      content:{kind:d.mode==="instruction"?"answer":"workflow",attachmentCount:0},
    };
  });
  // A receipt remains readable by its owner when access to teaching content ends.
  const liveKeys = new Set(current.map(deliveryKey));
  const history = classPortfolioItems(receipts.filter(r => !liveKeys.has(receiptTaskKey(r))));
  return [...live, ...history];
}

export function portfolioStatus(item: PortfolioTask): { label: string; tone: PillTone } {
  if (item.classTask?.delivery) return {label:studentTaskStatus(item.classTask.delivery),tone:statusTone[item.status].tone};
  if (item.classTask?.withdrawnAt) return {label: "已撤回", tone: "quiet"};
  if (item.classTask) return {label: statusText(item.status), tone: statusTone[item.status].tone};
  return statusTone[item.status];
}

export function portfolioSearchText(item: PortfolioTask) {
  const status = portfolioStatus(item).label;
  const history = item.withdrawnAttemptId || item.classTask?.delivery && item.classTask.withdrawnAt ? " 上次提交已撤回" : "";
  const date = ` ${item.classTask?.delivery ? roundLabel(item.classTask.delivery) : ""} ${item.updatedAt} ${formatTime(item.updatedAt)}`;
  return `${item.courseTitle} ${item.assignmentTitle} ${item.classTask?.className ?? ""} ${status}${history}${date}`.toLocaleLowerCase();
}

type WorksTab = "all" | "workflow" | "practice";
type WorksSort = "updated" | "name";
type Action = { kind: "rename" | "copy" | "delete"; item: WorkflowSummaryV2 };
type WorksItem = { kind: "workflow"; item: WorkflowSummaryV2 } | { kind: "practice"; item: PortfolioTask };
const scrollPositions = new Map<string, number>();
// Only the next matching library visit may claim the control. Never retain a
// detached DOM node or derive the selected submission from a URL.
let pendingFocus: { key: string; control: string } | undefined;
function rememberPosition(key: string, source?: HTMLElement) {
  scrollPositions.set(key, window.scrollY);
  const control = source?.dataset.worksFocus;
  pendingFocus = control ? { key, control } : undefined;
}
const tabItems: { id: WorksTab; label: string }[] = [{ id: "all", label: "全部" }, { id: "workflow", label: "工作流" }, { id: "practice", label: "任务" }];
const statusTone: Record<PracticeSubmissionStatus, { label: string; tone: PillTone }> = {
  draft: { label: "草稿", tone: "quiet" },
  unverified: {label:"课程完成依据待核对",tone:"warn"},
  completed: {label:"历史完成记录",tone:"quiet"},
  submitted: { label: "待评价", tone: "warn" },
  needs_revision: { label: "需修改", tone: "warn" },
  accepted: { label: "已通过", tone: "ok" },
};
const nodeTone: Record<string, string> = {
  "core.start": "target",
  "core.end": "pending",
  "core.llm": "brand",
  "core.tool": "cyan",
  "core.router": "orange",
  "core.transform": "acquired",
};

function formatTime(value?: string) {
  if (!value) return "时间未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  const tz=browserTimeZone();
  return dateKeyInTimeZone(value,tz).slice(5)+" "+formatTimeInTimeZone(value,tz);

}

function timestamp(value?: string) {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

type TaskLinks = Record<string, { id: string; title: string; preset?: boolean }>;

export function withTaskSources(items: WorkflowSummaryV2[], deliveries: StudentDelivery[], links: TaskLinks) {
  const courses = new Map(deliveries.map(d => [d.id, d]));
  const sources = new Map<string, string[]>();
  for (const [id, link] of Object.entries(links)) {
    const delivery = courses.get(id);
    const source = [link.preset ? "教师预设任务副本" : "关联任务", delivery?.courseTitle, delivery?.choiceLabel ?? delivery?.title ?? link.title];
    sources.set(link.id, [...(sources.get(link.id) ?? []), source.filter(Boolean).join(" · ")]);
  }
  return items.map(item => sources.has(item.workflowId)
    ? { ...item, sourceName: sources.get(item.workflowId)!.join("、") }
    : item);
}

function workflowSource(item: WorkflowSummaryV2) {
  if (item.sourceTemplateId) return `课程模板${item.sourceName ? `：${item.sourceName}` : ""}`;
  return item.sourceName ?? "独立作品";
}

function workflowStatus(item: WorkflowSummaryV2): { label: string; tone: PillTone } {
  if (item.group === "test") return { label: "测试", tone: "warn" };
  if (item.sourceTemplateId) return { label: "模板", tone: "brand" };
  return { label: item.revision ? "已保存 · v"+item.revision : "工作流", tone: "quiet" };
}

function practiceAttemptMeta(item: MyPracticeSubmission) {
  if (item.attemptNumber === null) return item.status === "draft" ? "任务草稿" : "任务历史";
  return `第 ${item.attemptNumber} 次`;
}

function practiceAttemptThumbnail(item: MyPracticeSubmission) {
  if (item.attemptNumber === null) return item.status === "draft" ? "任务草稿" : "任务历史";
  return `回执 · 第 ${item.attemptNumber} 次`;
}

function practiceMetaParts(item: MyPracticeSubmission) {
  return {
    copy: item.courseTitle,
    tail: [courseEditionLabel(item.courseRevision),item.chapterNumber ? `第 ${item.chapterNumber} 章` : null, practiceAttemptMeta(item), typeof item.score === "number" ? `${item.score} 分` : null].filter(Boolean).join(" · ")
  };
}

function practiceContentSummary(item: MyPracticeSubmission) {
  const content = item.content;
  if (!content) return { Icon: FileText, summary: "" };
  if (content.fileName) return { Icon: Paperclip, summary: content.attachmentCount > 1 ? `${content.fileName} 等 ${content.attachmentCount} 份` : content.fileName };
  if (content.linkDomain) return { Icon: Link2, summary: content.linkDomain };
  if (content.attachmentCount) return { Icon: Paperclip, summary: `${content.attachmentCount} 份交付物` };
  if (content.text) return { Icon: FileText, summary: content.text };
  if (content.kind === "workflow") return { Icon: GitBranch, summary: "" };
  if (content.kind === "code") return { Icon: Paperclip, summary: "" };
  return { Icon: FileText, summary: "" };
}

function compareItems(left: WorksItem, right: WorksItem, sort: WorksSort) {
  if (sort === "name") {
    const leftName = left.kind === "workflow" ? left.item.name : left.item.assignmentTitle;
    const rightName = right.kind === "workflow" ? right.item.name : right.item.assignmentTitle;
    const byName = leftName.localeCompare(rightName, "zh-CN");
    if (byName !== 0) return byName;
  }
  const byTime = timestamp(right.item.updatedAt) - timestamp(left.item.updatedAt);
  if (byTime !== 0) return byTime;
  return (left.kind === "workflow" ? left.item.workflowId : `${left.item.courseId}:${left.item.assignmentId}`).localeCompare(right.kind === "workflow" ? right.item.workflowId : `${right.item.courseId}:${right.item.assignmentId}`);
}

async function loadAllWorkflows() {
  const items: WorkflowSummaryV2[] = [];
  for (let page = 1; ; page += 1) {
    const result: LibraryPage = await workflowApiV2.listPage({ search: "", scope: "all", sort: "updated", page, pageSize: 48 });
    items.push(...result.items);
    if (!result.items.length || items.length >= result.total) return items;
  }
}

type PracticeSubmissionSource = { listMyPracticeSubmissions(): Promise<{ items: MyPracticeSubmission[] }> };

export function WorkflowLibraryPage({ userId, learnerStateService, onOpenWorkflow, versionPreviews = [] }: { userId: string; learnerStateService: PracticeSubmissionSource; onOpenWorkflow: (id: string, returnTo?: string, focus?: WorkflowEditorFocus) => void; versionPreviews?: readonly WorkflowVersionPreview[] }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const search = (params.get("q") ?? "").slice(0, 200);
  const gallery=params.get("type")==="templates";
  const tab: WorksTab = params.get("type") === "workflow" ? "workflow" : params.get("type") === "practice" ? "practice" : "all";
  const scope = params.get("scope") === "course" ? "course" : params.get("scope") === "personal" ? "personal" : "all";
  const sort: WorksSort = params.get("sort") === "name" ? "name" : "updated";
  const requestedPage = Math.max(1, Math.min(1000000, Number(params.get("page")) || 1));
  const pageSize = params.get("size") === "24" ? 24 : 12;
  const [workflows, setWorkflows] = useState<WorkflowSummaryV2[] | null>(null);
  const [practice, setPractice] = useState<PortfolioTask[] | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [classroomError, setClassroomError] = useState(false);
  const [importing, setImporting]=useState(()=>resumeImport(userId));
  const [retry, setRetry] = useState(0), [creating, setCreating] = useState(false), [action, setAction] = useState<Action | null>(null);
  const [runsFor,showRuns]=useState<WorkflowSummaryV2>();
  const [menu, setMenu] = useState<string | null>(null), [versions, setVersions] = useState<WorkflowSummaryV2 | null>(null), [relations, setRelations] = useState<WorkflowSummaryV2 | null>(null), [notice, setNotice] = useState("");
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [readRequest, setReadRequest] = useState(0);
  useEffect(() => {
    const api = workflowApiV2;
    if (!browserWorkflow || !(api instanceof BrowserWorkflowApi)) return;
    let active = true;
    setSyncing(true);
    setConflicts([]);
    void api.checkCloudDocuments(readRequest ? "import" : "auto").then(result => {
      if (!active) return;
      setConflicts(result.conflicts);
      if (result.updated) {
        setNotice(`已从云端更新 ${result.updated} 个工作流。`);
        setRetry(value => value + 1);
      } else if (readRequest) {
        setNotice(result.count ? "已检查云端工作流，保留本机修改。" : "云端暂无已同步的工作流。");
      }
    }).catch(reason => {
      if (active) setNotice(readRequest ? workflowErrorMessage(reason) : "暂时无法检查云端更新，仍可使用本机工作流。");
    }).finally(() => { if (active) setSyncing(false); });
    return () => { active = false; };
  }, [userId, readRequest]);
  const restored = useRef(false);
  const returnTo = `/works${params.size ? `?${params.toString()}` : ""}`;
  const scrollKey = `${userId}:${returnTo}`;
  const library = useRef<HTMLElement>(null);
  const [origin] = useState(() => pendingFocus?.key === scrollKey ? pendingFocus : undefined);
  useLayoutEffect(() => { pendingFocus = undefined; }, []);

  useLayoutEffect(() => {
    const page = library.current;
    function leaving(event: Event) {
      if (event.target instanceof HTMLElement && event.target.dataset.worksFocus) rememberPosition(scrollKey, event.target);
    }
    page?.addEventListener(COMMAND_PALETTE_COURSE_EVENT, leaving);
    return () => page?.removeEventListener(COMMAND_PALETTE_COURSE_EVENT, leaving);
  }, [scrollKey]);

  useEffect(() => {
    if (params.get("create") !== "1") return;
    setCreating(true);
    const next = new URLSearchParams(params);
    next.delete("create");
    setParams(next, { replace: true });
  }, [params, setParams]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setClassroomError(false);
    let generation = 0;
    async function loadPortfolio() {
      const request = ++generation;
      const latest = () => active && request === generation;
      try {
        const api = workflowApiV2;
        let failed = false;
        const receipts = classRequest<{receipts:ClassReceiptSummary[]}>("my-receipts")
          .then(result=>result.receipts).catch(()=>{failed=true;return [];});
        const rows = classRequest<{deliveries:StudentDelivery[]}>("mine")
          .then(result=>result.deliveries).catch(()=>{failed=true;return [];});
        const works = browserWorkflow && api instanceof BrowserWorkflowApi
          ? receipts.then(items => api.portfolioWorkflows(receiptWorkflowSummaries(items))) : loadAllWorkflows();
        const links = browserWorkflow ? readAccountData<TaskLinks>(userId, "practice-links") : undefined;
        const [workflowItems, submissions, deliveries, history, bindings] = await Promise.all([
          works, learnerStateService.listMyPracticeSubmissions(), rows, receipts, links
        ]);
        if (!latest()) return;
        setClassroomError(failed);
        setError("");
        setWorkflows(withTaskSources(workflowItems, deliveries, bindings ?? {}));
        setPractice([...submissions.items, ...classDeliveryItems(deliveries,history)]);
      } catch (reason) {
        if (latest()) setError(workflowErrorMessage(reason));
      } finally {
        if (latest()) setLoading(false);
      }
    }
    void loadPortfolio();
    const stop = observeClasswork(() => void loadPortfolio());
    return () => { active = false; stop?.(); };
  }, [retry, learnerStateService, userId]);

  useEffect(() => {
    if (restored.current || loading || (origin && syncing)) return;
    const position = scrollPositions.get(scrollKey) ?? 0;
    const frame = requestAnimationFrame(() => {
      if (restored.current) return;
      restored.current = true;
      if (origin && (origin.key !== scrollKey || document.activeElement !== document.body)) return;
      if (position) window.scrollTo({ top: position });
      if (!origin) return;
      const target = Array.from(library.current?.querySelectorAll<HTMLElement>("[data-works-focus]") ?? [])
        .find(element => element.dataset.worksFocus === origin.control);
      if (target?.getClientRects().length) {
        target.focus({ preventScroll: true });
        const card = target.closest<HTMLElement>(".ef-works-card") ?? target;
        const rect = card.getBoundingClientRect();
        if (rect.top<0 || rect.bottom>window.innerHeight) {
          (rect.height>window.innerHeight ? target : card).scrollIntoView({block:"nearest",behavior:"instant"});
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, syncing, scrollKey, origin]);

  useEffect(() => {
    if (!menu) return;
    function outside(event: PointerEvent) { if (!(event.target instanceof Element) || !event.target.closest(".ef-works-menu")) setMenu(null); }
    function escape(event: KeyboardEvent) { if (event.key === "Escape") { setMenu(null); document.querySelector<HTMLButtonElement>(".ef-works-menu-button[aria-expanded='true']")?.focus(); } }
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [menu]);

  useEffect(() => {
    if (!versions) return;
    function outside(event: PointerEvent) { if (!(event.target instanceof Element) || !event.target.closest(".ef-works-version-pop, .ef-works-menu")) setVersions(null); }
    function escape(event: KeyboardEvent) { if (event.key === "Escape") setVersions(null); }
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [versions]);

  const latestFilters = useRef(params);
  useLayoutEffect(() => { latestFilters.current = params; }, [params]);
  function applyFilters(next: URLSearchParams) {
    latestFilters.current = next;
    setParams(next, {replace:true, flushSync:true});
    setMenu(null);
    setVersions(null);
  }
  function change(key: string, value: string) {
    const next = new URLSearchParams(latestFilters.current);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "page") next.delete("page");
    applyFilters(next);
  }
  function chooseTab(nextTab: WorksTab) {
    const next = new URLSearchParams(latestFilters.current);
    if (nextTab === "all") next.delete("type"); else next.set("type", nextTab);
    if (nextTab !== "workflow") next.delete("scope");
    if(nextTab!=="practice")next.delete("course");
    next.delete("page"); applyFilters(next);
  }
  function clearFilters() { applyFilters(new URLSearchParams()); }
  function refresh(message: string) { setNotice(message); setLoading(true); setAction(null); setVersions(null); setRetry(value => value + 1); }
  function openWorkflow(item: WorkflowSummaryV2, source: HTMLButtonElement) { rememberPosition(scrollKey, source); onOpenWorkflow(item.workflowId, returnTo); }
  function openRelatedWorkflow(id: string, focus?: WorkflowEditorFocus) { setRelations(null); setMenu(null); setVersions(null); rememberPosition(scrollKey); onOpenWorkflow(id, returnTo, focus); }
  function openDependencyWorkflow(id: string, focus?: WorkflowEditorFocus) { setAction(null); openRelatedWorkflow(id, focus); }
  function openPractice(item: PortfolioTask, source: HTMLButtonElement) { rememberPosition(scrollKey, source);
    if (item.classTask) {
      const delivery = item.classTask.deliveryId;
      if (!item.classTask.delivery && item.classTask.receiptId) {
        navigate(receiptUrl(delivery, item.classTask.receiptId), {state:{receiptOrigin:"works"}});
        return;
      }
      navigate(practiceDestination({kind:"class",deliveryId:delivery}),{state:{returnTo}});
      return;
    }
    navigate(practiceDestination({kind:"platform",courseId:item.courseId,assignmentId:item.assignmentId,
      attemptId:coursePreviewEnabled?item.attemptId:undefined}),{state:{returnTo}}); }

  const searchText = search.trim().toLocaleLowerCase();
  const workflowCount = workflows?.length ?? 0;
  const practiceCount = practice?.length ?? 0;
  const scopedWorkflows = (workflows ?? []).filter(item => scope === "all" || (scope === "course" ? Boolean(item.sourceTemplateId || item.sourceName) : !item.sourceTemplateId && !item.sourceName));
  const filteredWorkflows = scopedWorkflows.filter(item => `${item.name} ${item.description} ${workflowSource(item)} ${workflowStatus(item).label} ${item.updatedAt} ${formatTime(item.updatedAt)}`.toLocaleLowerCase().includes(searchText));
  const courseFilter=tab==="practice"?params.get("course")??"":"";
  const options=courseGroups(practice??[]);
  const filteredPractice = (practice ?? []).filter(item => (!courseFilter || item.courseId===courseFilter) && portfolioSearchText(item).includes(searchText));
  const filtered: WorksItem[] = tab === "workflow"
    ? filteredWorkflows.map(item => ({ kind: "workflow" as const, item }))
    : tab === "practice"
      ? filteredPractice.map(item => ({ kind: "practice" as const, item }))
      : [...filteredWorkflows.map(item => ({ kind: "workflow" as const, item })), ...filteredPractice.map(item => ({ kind: "practice" as const, item }))];
  filtered.sort((left, right) => compareItems(left, right, sort));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(requestedPage, pages);
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const totalCount = workflowCount + practiceCount;
  const filtering = !!courseFilter || Boolean(search.trim()) || (tab === "workflow" && scope !== "all");
  const counts: Record<WorksTab, number> = { all: totalCount, workflow: workflowCount, practice: practiceCount };

  function cancelRestore() { if (origin) restored.current = true; }
  return <main className="ef-works-page" ref={library} onFocusCapture={cancelRestore} onPointerDownCapture={cancelRestore} onWheelCapture={cancelRestore}>
    <header className="ef-works-head">
      <div className="ef-works-copy">
        <nav className="ef-works-crumb" aria-label="面包屑"><Link to="/">首页</Link><span aria-hidden="true">/</span><b>作品</b><span aria-hidden="true">/</span><span>总览</span></nav>
        <div className="ef-works-title-row"><h1>我的作品</h1><p className="ef-works-sum" aria-live="polite">{error ? <b>作品暂时不可用</b> : <><b>{loading && !workflows ? "正在读取…" : `${workflowCount} 个工作流`}</b><span aria-hidden="true" className="ef-works-sep" /><span>{loading && !practice ? "…" : `${practiceCount} 项任务`}</span></>}</p></div>
      </div>
      <div className="ef-works-actions">
        <TextField className="ef-works-search" data-works-focus="search" icon={<Search size={16} aria-hidden="true" />} aria-label="搜索作品" placeholder={gallery?"搜索模板名称或说明":"搜索作品、课程、状态或日期"} maxLength={200} value={search} onChange={event => change("q", event.target.value)} />
        {browserWorkflow && workflowApiV2 instanceof BrowserWorkflowApi &&
          <Button variant="secondary" disabled={syncing} onClick={() => setReadRequest(value => value + 1)}>读取云端工作流</Button>}
        {browserWorkflow&&workflowApiV2 instanceof BrowserWorkflowApi&&<Button variant="secondary" onClick={()=>setImporting(true)}>导入工作流</Button>}
        <Button variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={() => setCreating(true)}>新建作品</Button>
      </div>
    </header>

    <div className="ef-works-toolbar">
      <div className="ef-works-tabs" role="group" aria-label="作品类型">
        {tabItems.map(item => <button key={item.id} type="button" className="ef-works-tab" aria-pressed={!gallery&&tab === item.id} onClick={() => chooseTab(item.id)}>{item.label} <b>{error || workflows === null || practice === null ? "…" : counts[item.id]}</b></button>)}
        {browserWorkflow&&<button className="ef-works-tab" aria-pressed={gallery} onClick={()=>change("type","templates")}>模板库</button>}
      </div>
      <div className="ef-works-tools" style={gallery?{display:"none"}:undefined}>
        {tab === "workflow" ? <label className="ef-works-select"><span>来源</span><select aria-label="工作流来源" value={scope} onChange={event => change("scope", event.target.value)}><option value="all">全部来源</option><option value="personal">独立作品</option><option value="course">来自课程</option></select></label> : null}
        {tab==="practice" && <label className="ef-works-sort"><select aria-label="筛选课程" value={courseFilter} onChange={e=>change("course",e.target.value)}>
          <option value="">全部课程</option>
          {options.map(course=><option key={course.id} value={course.id}>{course.title}</option>)}
        </select></label>}
        <label className="ef-works-sort"><Clock3 size={14} aria-hidden="true" /><select aria-label="作品排序" value={sort} onChange={event => change("sort", event.target.value)}><option value="updated">最近更新</option><option value="name">名称</option></select><ChevronDown size={14} aria-hidden="true" /></label>
      </div>
    </div>

    {gallery?<TemplateGallery search={searchText} open={id=>onOpenWorkflow(id,returnTo)}/>:<>
    {classroomError && !error && <div className="ef-works-notice" role="alert">班级任务或回执未读取完整，下方仅列出已确认的内容。 <Button size="32" variant="secondary" onClick={() => setRetry(value => value + 1)}>重新读取</Button></div>}
    {notice ? <p className="ef-works-notice" role="status">{notice}</p> : null}
    {error ? <section className="ef-works-state ef-works-state--error" role="alert"><AlertTriangle size={26} aria-hidden="true" /><h2>作品暂时无法加载</h2><p>{error}</p><Button variant="secondary" onClick={() => { setLoading(true); setRetry(value => value + 1); }}>重试</Button></section>
      : loading ? <div className="ef-works-grid" aria-busy="true" aria-label="正在加载作品">{Array.from({ length: 8 }, (_, index) => <div className="ef-works-skeleton" key={index}><span /><span /><span /><span /></div>)}</div>
      : visible.length ? <>
        <section className="ef-works-grid" aria-label={tab==="practice"?"我的任务列表":"我的作品列表"}>
          {visible.map(entry => entry.kind === "workflow"
            ? <WorkflowCard key={entry.item.workflowId} item={entry.item} menuOpen={menu === entry.item.workflowId} versionsOpen={versions?.workflowId === entry.item.workflowId} onHistory={()=>{setMenu(null);showRuns(entry.item)}} onOpen={event => openWorkflow(entry.item, event.currentTarget)} onRelations={() => { setMenu(null); setVersions(null); setRelations(entry.item); }} onMenu={() => { setVersions(null); setRelations(null); setMenu(menu === entry.item.workflowId ? null : entry.item.workflowId); }} onVersions={() => { setMenu(null); setRelations(null); setVersions(versions?.workflowId === entry.item.workflowId ? null : entry.item); }} onCloseVersions={() => setVersions(null)} versionPreviews={versionPreviews} onAction={kind => { setMenu(null); setVersions(null); setRelations(null); setAction({ kind, item: entry.item }); }} />
            : <PracticeCard returnTo={returnTo} key={entry.item.classTask?.key ?? `${entry.item.courseId}:${entry.item.assignmentId}`} item={entry.item} onReceipt={event => rememberPosition(scrollKey,event.currentTarget)} onOpen={event => openPractice(entry.item, event.currentTarget)} />)}
        </section>
        <nav className="ef-works-pagination" aria-label={tab==="practice"?"任务分页":"作品分页"}>
          <label>每页 <select aria-label="每页数量" value={pageSize} onChange={event => change("size", event.target.value)}><option value="12">12 条</option><option value="24">24 条</option></select></label>
          <span>共 {filtered.length} 项 · 第 {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} 项</span>
          {pages>1 && <div className="ef-works-pager"><Button size="32" variant="secondary" disabled={page <= 1} onClick={() => change("page", String(page - 1))}>上一页</Button><span>第 {page} / {pages} 页</span><Button size="32" variant="secondary" disabled={page >= pages} onClick={() => change("page", String(page + 1))}>下一页</Button></div>}
        </nav>
      </> : classroomError && tab!=="workflow" ? null : <section className="ef-works-state">
        <FolderOpen size={30} aria-hidden="true" />
        <h2 role="status">{filtering ? "没有匹配的" : "还没有"}{tab === "practice" ? "任务" : tab === "workflow" ? "工作流" : "作品"}</h2>
        <p>{filtering ? "调整搜索词或来源后再试。" : tab === "practice" ? "这里列出已开放的任务和历史回执。个人保存的成果可在原实践中查看。" : "从空白画布或起步模板开始搭建第一个工作流。"}</p>
        <div className="ef-works-state-actions">{filtering ? <Button variant="secondary" onClick={clearFilters}>清除筛选</Button> : null}{tab !== "practice" ? <Button variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={() => setCreating(true)}>新建作品</Button> : null}</div>
      </section>}
    </>}
    {conflicts[0]?.account === userId && workflowApiV2 instanceof BrowserWorkflowApi &&
      <CloudVersionChoice key={conflicts[0].remote.workflow_id} api={workflowApiV2} conflict={conflicts[0]}
        onClose={() => setConflicts(current => current.slice(1))}
        onDone={useCloud => {
          setConflicts(current => current.slice(1));
          refresh(useCloud ? "已备份本机并使用云端版本。" : "已保留本机版本，未上传。");
        }}/>}
    {importing && workflowApiV2 instanceof BrowserWorkflowApi && <WorkflowTransfer api={workflowApiV2} request={{mode:"import",open:id=>onOpenWorkflow(id,returnTo)}} close={()=>setImporting(false)}/>}
    {creating ? <WorkflowCreateDialog onClose={() => setCreating(false)} onCreated={id => onOpenWorkflow(id, returnTo)} /> : null}
    {relations ? <WorkflowRelationsDialog key={`${relations.workflowId}:${relations.revision}`} item={relations} onClose={() => setRelations(null)} onOpenWorkflow={openRelatedWorkflow} /> : null}
    {runsFor&&<WorkRuns work={runsFor} close={()=>showRuns(undefined)} open={runId=>{
      rememberPosition(scrollKey);
      navigate("/works/"+encodeURIComponent(runsFor.workflowId)+"?run="+encodeURIComponent(runId),{state:{workflowLibraryReturn:returnTo}});
    }}/>}
    {action ? <WorkflowLibraryAction key={`${action.kind}:${action.item.workflowId}`} action={action} onClose={() => setAction(null)} onDone={refresh} onOpenWorkflow={openDependencyWorkflow} /> : null}
  </main>;
}

function useThumbnailWidth() {
  const ref = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.getBoundingClientRect().width);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function WorkRuns({work,close,open}:{work:WorkflowSummaryV2;close:()=>void;open:(runId:string)=>void}){
  const [runs,setRuns]=useState<Awaited<ReturnType<typeof workflowApiV2.history>>["items"]>();
  const [error,fail]=useState("");
  useEffect(()=>{
    let live=true;
    workflowApiV2.history(work.workflowId).then(result=>{if(live)setRuns(result.items)},()=>{if(live)fail("读取失败，请关闭后重试。")});
    return ()=>{live=false};
  },[work.workflowId]);
  return <WorkflowDialog title="运行记录" onClose={close} className="wf-library-dialog" error={error}>
    <section className="rd-work-list"><h3>{work.name}</h3>
    {!error && !runs && <p role="status">正在读取运行记录…</p>}
    {runs?.length===0&&<p>当前浏览器没有这件作品的运行记录。</p>}
    {runs?.map(run=><button key={run.runId} type="button" onClick={()=>open(run.runId)}>
      <span>{new Date(run.startedAt??run.createdAt).toLocaleString("zh-CN")} · v{run.revision}</span>
      <strong>{runStatusLabels[run.status]??run.status}</strong></button>)}
    </section>
  </WorkflowDialog>;
}

function WorkRevisions({item}:{item:WorkflowSummaryV2}){
  const [rows,setRows]=useState<Awaited<ReturnType<typeof workflowApiV2.revisions>>["items"]>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    void workflowApiV2.revisions(item.workflowId).then(
      result=>{if(active)setRows(result.items)},
      ()=>{if(active)setFailed(true)}
    );
    return ()=>{active=false};
  },[item.workflowId]);
  if(failed)return <p role="alert">暂时无法读取版本历史，请稍后重新打开。</p>;
  if(!rows)return <p role="status">正在读取版本历史…</p>;
  return <>
    <p>当前作品 · {item.name} v{item.revision}。已提交的作品保持当时的版本。</p>
    {!rows.some(row=>row.revision<item.revision) && <p role="status">没有可查询的早期版本。</p>}
    <ol>{rows.map(row=><li key={row.revision}>
      <span className="ef-works-version-label">v{row.revision}{row.revision===item.revision && " · 当前"}</span>
      <span className="ef-works-version-summary">{row.name}</span>
    </li>)}</ol>
  </>;
}

function WorkflowCard({ item, onHistory, menuOpen, versionsOpen, onOpen, onRelations, onMenu, onVersions, onCloseVersions, versionPreviews, onAction }: {
  item: WorkflowSummaryV2;
  onHistory:()=>void;
  menuOpen: boolean;
  versionsOpen: boolean;
  onOpen: MouseEventHandler<HTMLButtonElement>;
  onRelations: () => void;
  onMenu: () => void;
  onVersions: () => void;
  onCloseVersions: () => void;
  versionPreviews: readonly WorkflowVersionPreview[];
  onAction: (kind: Action["kind"]) => void;
}) {
  const nodes = item.nodes ?? [];
  const { ref: thumbRef, width } = useThumbnailWidth();
  const { visible, remaining } = thumbnailNodes(nodes, width);
  const status = workflowStatus(item);
  return <article className={`ef-works-card${versionsOpen ? " is-overlay-open" : ""}`}>
    <div className="ef-works-thumb ef-works-thumb--flow">
      <button ref={thumbRef} type="button" className="ef-works-thumb-button" data-works-focus={`flow-thumb:${item.workflowId}`} onClick={onOpen} aria-label={`打开工作流 ${item.name}`}>
        <span className="ef-works-kind">工作流</span>
        <span className="ef-works-flow" aria-hidden="true">{visible.length ? visible.map((node, index) => <Fragment key={`${node.id}:${index}`}>{index ? <span className="ef-works-line" /> : null}<span className="ef-works-node"><span className={`ef-works-dot ef-works-dot--${nodeTone[node.type] ?? "pending"}`} /></span></Fragment>) : <GitBranch size={22} />}{remaining > 0 ? <><span className="ef-works-line" /><span className="ef-works-more">+{remaining}</span></> : null}</span>
      </button>
    </div>
    <div className="ef-works-menu">
      <button type="button" className="ef-works-menu-button" aria-label={`管理 ${item.name}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMenu}><MoreHorizontal size={18} /></button>
      {menuOpen ? <div className="ef-works-menu-pop" role="menu">
        <button type="button" role="menuitem" onClick={onHistory}><History size={14}/>运行记录</button>
        <button type="button" role="menuitem" className="ef-works-menu-versions" aria-haspopup="dialog" onClick={onVersions}><History size={14} aria-hidden="true" />版本历史</button>
        {(['rename', 'copy', 'delete'] as const).map(kind => <button key={kind} type="button" role="menuitem" className={kind === "delete" ? "is-danger" : ""} onClick={() => onAction(kind)}>{kind === "rename" ? "重命名" : kind === "copy" ? "复制" : "删除"}</button>)}
      </div> : null}
      {versionsOpen ? <section className="ef-works-version-pop" role="dialog" aria-label="版本历史">
        <header><div><strong>版本历史</strong></div><button type="button" className="ef-works-version-close" aria-label="关闭版本历史" onClick={onCloseVersions}><X size={14} /></button></header>
        <WorkRevisions key={item.workflowId} item={item}/>
        {versionPreviews.length ? <details><summary><PreviewBadge /> 独立示例，不属于本作品</summary><ol>{versionPreviews.map(version => <li key={version.id}>
          <span className="ef-works-version-label">{version.label}</span>
          <span className="ef-works-version-summary">{version.summary}</span>
          <span className="ef-works-version-meta">{version.nodeCount} 个节点 · {formatTime(version.createdAt)}</span>
        </li>)}</ol></details> : null}
      </section> : null}
    </div>
    <button type="button" className="ef-works-card-main" data-works-focus={`flow-title:${item.workflowId}`} onClick={onOpen}>
      <span className="ef-works-title" role="heading" aria-level={2} title={item.name}>{item.name}</span>
      <span className="ef-works-meta" title={workflowSource(item)}><span className="ef-works-meta-copy">{workflowSource(item)}{item.nodeCount !== undefined || item.nodes ? ` · ${item.nodeCount ?? nodes.length} 个节点` : ""}</span></span>
      <span className="ef-works-foot"><Pill tone={status.tone} dot>{status.label}</Pill>{item.storage && <small title={item.syncedAt ? "上次同步 " + formatTime(item.syncedAt) : undefined}>
        {{local:"仅本机", synced:"已同步云端", modified:"本机有修改"}[item.storage]}
      </small>}<time title="最近修改时间" dateTime={item.updatedAt}>{formatTime(item.updatedAt)}</time></span>
    </button>
    <button type="button" className="ef-works-relations" onClick={onRelations} aria-label={`查看 ${item.name} 的引用关系`}>
      <GitBranch size={13} aria-hidden="true" />
      <span>{relationSummaryText(item.relations)}</span>
    </button>
  </article>;
}

function PracticeCard({ item, onOpen, onReceipt,returnTo }: { returnTo:string;item: PortfolioTask; onOpen: MouseEventHandler<HTMLButtonElement>; onReceipt: MouseEventHandler<HTMLAnchorElement> }) {
  const task = item.classTask;
  const target = JSON.stringify([item.courseId, item.courseRevision, item.assignmentId, item.attemptId,
    item.withdrawnAttemptId, task?.classId, task?.revision, task?.deliveryId, task?.receiptId]);
  const status = portfolioStatus(item);
  const { Icon, summary } = item.classTask ? {Icon: FileText, summary: item.content?.kind==="answer" ? "一般实践" : "工作流实践"} : practiceContentSummary(item);
  const meta = task ? {copy:item.courseTitle, tail:""} : practiceMetaParts(item);
  const action = task && !task.delivery ? "查看回执" : item.status==="needs_revision" ? "查看修改要求"
    : item.status==="submitted" || item.status==="accepted" || item.attemptId ? "查看提交"
    : task?.delivery ? "查看任务" : "打开任务";
  const revision=task?.delivery ? roundLabel(task.delivery) : task ? "历史回执 · 题面 v"+task.revision : practiceAttemptThumbnail(item);
  return <article className="ef-works-card ef-works-task">
    <button type="button" className="ef-works-card-main" data-works-focus={`task-title:${target}`} onClick={onOpen}>
      <span className="ef-works-task-top">
        <span className="ef-works-practice-icon" aria-hidden="true"><Icon size={17} /></span>
        <span>{task?.className || summary || "实践任务"}</span>
        <Pill tone={status.tone} dot>{status.label}</Pill>
      </span>
      <span className="ef-works-title" role="heading" aria-level={2}>{item.assignmentTitle}</span>
      <span className="ef-works-task-context">{[meta.copy,meta.tail].filter(Boolean).join(" · ")}</span>
      <span className="ef-works-task-context">{task && summary+" · "}{revision}{task?.due ? " · 历史待补交 "+task.due : ""}</span>
      <span className="ef-works-foot">
        <strong>{action}<ArrowRight size={14} aria-hidden/></strong>
        <time dateTime={item.updatedAt}>{formatTime(item.updatedAt)}</time>
      </span>
    </button>
    <footer className="ef-works-relations">
    {coursePreviewEnabled && positionLinks(item.positions,task?
      {deliveryId:task.deliveryId,taskId:item.assignmentId,receiptId:task.receiptId}:
      {courseId:item.courseId,taskId:item.assignmentId,attemptId:item.attemptId,edition:item.courseRevision})
      .map(link=><Link className="ef-works-receipt" data-works-focus={`position:${target}:${link.to}`} key={link.to} to={link.to} state={{returnTo}} onClick={onReceipt}>
        {link.label}</Link>)}
    <Link className="ef-works-receipt" data-works-focus={`history:${target}`} to={taskHistoryUrl(item.courseId,item.assignmentId,task?.classId)}
      state={{returnTo}} onClick={onReceipt}><History size={14} aria-hidden/>提交记录</Link>
    {!task && item.withdrawnAttemptId && coursePreviewEnabled && <Link className="ef-works-receipt" data-works-focus={`withdrawn:${target}`}
      to={practiceDestination({kind:"platform",courseId:item.courseId,assignmentId:item.assignmentId,attemptId:item.withdrawnAttemptId})}
      state={{returnTo}} onClick={onReceipt}>上次提交已撤回 · 查看提交详情</Link>}
    {!task && item.attemptId && coursePreviewEnabled && <Link className="ef-works-receipt" data-works-focus={`current:${target}`}
      to={practiceDestination({kind:"platform",courseId:item.courseId,assignmentId:item.assignmentId})}
      state={{returnTo}} onClick={onReceipt}>进入当前任务</Link>}
    {task?.delivery && task.receiptId && (
      <Link className="ef-works-receipt" data-works-focus={`receipt:${target}`} to={receiptUrl(task.deliveryId, task.receiptId)} state={{receiptOrigin:"works"}} onClick={onReceipt}
        aria-label={`${task.className} ${item.assignmentTitle} ${roundLabel(task.delivery)} ${task.withdrawnAt ? "上次提交已撤回，" : ""}查看提交详情`}>
        {task.withdrawnAt ? "上次提交已撤回 · " : ""}查看提交详情
      </Link>
    )}
    </footer>
  </article>;
}

function WorkflowLibraryAction({ action: { kind, item }, onClose, onDone, onOpenWorkflow }: { action: Action; onClose: () => void; onDone: (message: string) => void; onOpenWorkflow: (workflowId: string, focus?: WorkflowEditorFocus) => void }) {
  const [name, setName] = useState(kind === "copy" ? `${item.name.slice(0, 117)} 副本` : item.name), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [impact, setImpact] = useState<WorkflowDeleteImpact | null>(null), [retry, setRetry] = useState(0), [impactLoading, setImpactLoading] = useState(kind === "delete"), [staleNotice, setStaleNotice] = useState("");
  const pending = useRef(false), creationId = useRef(crypto.randomUUID());
  useEffect(() => {
    if (kind !== "delete") return;
    let active = true;
    setImpactLoading(true);
    setImpact(null);
    void workflowApiV2.deleteImpact(item.workflowId).then(value => { if (active) { setImpact(value); setError(""); } }).catch(reason => { if (active) setError(workflowErrorMessage(reason)); }).finally(() => { if (active) setImpactLoading(false); });
    return () => { active = false; };
  }, [kind, item.workflowId, retry]);
  async function submit() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try {
      if (kind === "delete") await workflowApiV2.remove(item.workflowId, impact!.revision);
      else if (kind === "rename") await workflowApiV2.rename(item.workflowId, item.revision, name.trim());
      else await workflowApiV2.copy(item.workflowId, item.revision, name.trim(), creationId.current);
      onDone(kind === "delete" ? "工作流已删除。" : kind === "rename" ? "名称已更新。" : "副本已创建，可在列表中打开。若未显示，请检查当前筛选条件。");
    } catch (reason) {
      if (kind === "delete" && reason instanceof ApiRequestError && reason.code === "WORKFLOW_REFERENCED") {
        setError("");
        setStaleNotice("删除被服务器阻止：预览之后新增了固定版本引用。引用关系已刷新，请先打开引用方移除引用并保存，再确认删除。");
        setImpact(null);
        setImpactLoading(true);
        setRetry(value => value + 1);
      } else setError(workflowErrorMessage(reason));
    }
    finally { pending.current = false; setBusy(false); }
  }
  const title = kind === "delete" ? "删除工作流" : kind === "rename" ? "重命名工作流" : "复制工作流";
  return <WorkflowDialog title={title} className={`wf-library-dialog wf-action-dialog${kind === "delete" ? " wf-delete-dialog" : ""}`} error={error} onClose={() => { if (!pending.current) onClose(); }}>
    {kind === "delete" ? <><p>删除“{item.name}”会移除它的全部修订，此操作不可恢复。</p>{impact ? <p>将删除 {impact.revisions} 个版本及 {impact.runs} 条运行记录和调试详情。共享模板、课程实践任务和已有学习证据会保留；引用此作品的旧运行仍使用自己的快照。</p> : impactLoading ? <p role="status">正在检查删除范围与当前引用…</p> : !error ? <p role="status">尚未读取删除范围。</p> : <button onClick={() => setRetry(value => value + 1)}>重新检查</button>}{impact?.referenceCount ? <div className="wf-delete-reference-block">{staleNotice ? <p role="alert" className="wf-delete-stale">{staleNotice}</p> : null}<p>此作品仍被当前可到达的固定版本引用，不能删除。当前由 {impact.referencedBy ?? 0} 个根作品经固定版本引用。</p><WorkflowDependencyList blocks={impact.blockingReferences ?? []} totalCount={impact.referenceCount} onOpenWorkflow={onOpenWorkflow}/><p>请打开引用方作品，移除对应调用节点或更换目标，保存后再删除。历史修订中的旧引用不会永久阻止删除。</p><button type="button" onClick={() => setRetry(value => value + 1)} disabled={impactLoading}>{impactLoading ? "正在刷新…" : "刷新引用关系"}</button></div> : null}{impact && !impact.referenceCount ? <p className="wf-reference-ready" role="status">当前没有可达的固定版本引用阻止删除。</p> : null}{impact?.activeRuns ? <p role="alert">当前有 {impact.activeRuns} 条运行尚未结束，请结束后再删除。</p> : null}</> : <><p>{kind === "copy" ? "复制当前保存的节点配置和布局，运行记录不会复制。" : "更新名称会创建一个新修订，已有运行记录会保留。"}</p><label className="wf-dialog-name">工作流名称<input disabled={busy} maxLength={120} value={name} onChange={event => { setName(event.target.value); creationId.current = crypto.randomUUID(); }} onKeyDown={event => { if (event.key === "Enter" && name.trim()) void submit(); }} /></label></>}
    <footer className="wf-dialog-actions"><button disabled={busy} onClick={onClose}>取消</button><button className={kind === "delete" ? "danger" : "primary"} disabled={busy || impactLoading || (kind === "delete" ? !impact || Boolean(impact.activeRuns) || Boolean(impact.referenceCount) : !name.trim())} onClick={() => void submit()}>{busy ? "正在处理…" : kind === "delete" ? "确认删除" : kind === "copy" ? "创建副本" : "保存名称"}</button></footer>
  </WorkflowDialog>;
}
