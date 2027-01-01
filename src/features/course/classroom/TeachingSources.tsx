import { usePracticeConfirmation } from "../practice/PracticeConfirmDialog";
import { useState, useEffect, useRef } from "react";
import { Workflow, Plus, Play, Eye, Copy } from "lucide-react";
import {
  type TeachingPack,
  resourceList,
} from "@/features/workflow/domain/v2/teachingPack";
import {
  createEditorV2,
  createWorkflowV2,
} from "@/features/workflow/domain/v2/factory";
import { obj, caseSchema } from "@/features/workflow/domain/v2/files";
import { validateSchemaValue } from "@/features/workflow/domain/v2/validation";
import type {
  WorkflowTemplateSummary,
  WorkflowSummaryV2,
  JsonSchema,
} from "@/features/workflow/domain/v2/types";
import { workflowApiV2 as api } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { TeachingCanvas, EditWork, loadPack } from "./TeachingCanvas";
import { browserApi } from "./taskReview";
import { classRequest } from "./client";
import type { PracticeCase, PracticeSettings } from "./model";
import { stableJson } from "./assessment";

function fields(schema: JsonSchema) {
  return (
    Object.entries(obj(schema.properties))
      .map(([k, v]) => String(obj(v).title || k))
      .join("、") || "无"
  );
}
function Overview({ pack }: { pack: TeachingPack }) {
  const d = pack.root.definition,
    resources = resourceList(pack);
  return (
    <div className="ef-teach-summary">
      <strong>
        <Workflow size={16} />
        {d.name} {d.revision > 0 && <small>v{d.revision}</small>}
      </strong>
      <p>{d.nodes.map((n) => n.label).join(" · ")}</p>
      <small>
        输入　{fields(d.inputSchema)}　　输出　{fields(d.outputSchema)}
      </small>
      {resources.length > 0 && <p>需自行绑定　{resources.join("、")}</p>}
    </div>
  );
}

async function copyForEditing(pack: TeachingPack, open: (id: string) => void, ask:ReturnType<typeof usePracticeConfirmation>["ask"]) {
  const { name, revision } = pack.root.definition;
  const scope = pack.children.length ? `及其 ${pack.children.length} 个子工作流` : "";
  if (!await ask(`将“${name}”${revision > 0 ? " v" + revision : ""}${scope}复制到本机的“我的作品”？\n副本可独立编辑。原工作流不变，凭据和运行记录不会复制。`,{kicker:"工作流",title:"复制到我的作品？",confirmLabel:"确认复制"})) return;
  const { workflowId } = await browserApi().openClassStarter(crypto.randomUUID(), pack.root, pack.children);
  open(workflowId);
}

export function TemplateGallery({
  search,
  open,
}: {
  search: string;
  open(id: string): void;
}) {
  const {ask,dialog}=usePracticeConfirmation();
  const [packs, set] =
      useState<
        { item: WorkflowTemplateSummary; pack: TeachingPack | null }[]
      >(),
    [error, fail] = useState(""),
    [retry, reload] = useState(0);
  const [active, preview] = useState<{ pack: TeachingPack; trial: boolean }>(),
    [kind, filter] = useState(""),
    [busy, lock] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.all([api.templates("course"), api.templates("starter")])
      .then(([c, s]) =>
        Promise.all(
          [...c.items, ...s.items].map(async (item) => ({
            item,
            pack: await loadPack(item.workflowId, item.purpose).catch(
              () => null,
            ),
          })),
        ),
      )
      .then((rows) => {
        if (live) set(rows);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [retry]);
  async function copy(pack: TeachingPack) {
    if (busy) return;
    lock(true);
    fail("");
    try {
      await copyForEditing(pack, open, ask);
    } catch (e) {
      fail((e as Error).message);
      preview(undefined);
    } finally {
      lock(false);
    }
  }
  const shown = packs?.filter(
    ({ item }) =>
      (!kind || kind === item.purpose) &&
      (item.name + " " + item.description).toLowerCase().includes(search),
  );
  return (
    <section className="rf ef-teach-gallery">
      {dialog}
      <div className="rf-line">
        <div className="rf-row">
          {["", "course", "starter"].map((k, i) => (
            <button
              key={k}
              aria-pressed={kind === k}
              className={kind === k ? "rf-soft" : ""}
              onClick={() => filter(k)}
            >
              {["全部模板", "课程模板", "起步模板"][i]}
            </button>
          ))}
        </div>
        <small>预览和试运行不会创建作品</small>
      </div>
      {(error || packs?.some((p) => !p.pack)) && (
        <p role="alert">
          {error || "部分模板读取失败。"}{" "}
          <button
            onClick={() => {
              set(undefined);
              fail("");
              reload(retry + 1);
            }}
          >
            重新加载
          </button>
        </p>
      )}
      {!error && !packs && <p role="status">正在读取模板…</p>}
      {shown?.length === 0 && (
        <p>{packs?.length ? "没有匹配的模板" : "暂无可用模板"}</p>
      )}
      <div className="ef-teach-grid">
        {shown?.map(({ item, pack }) => (
          <article className="rf-card" key={item.workflowId}>
            <small>
              {item.purpose === "starter" ? "起步模板" : "课程模板"}
            </small>
            {pack ? (
              <>
                <Overview pack={pack} />
                <p>{item.description}</p>
                <div className="rf-row">
                  <button onClick={() => preview({ pack, trial: false })}>
                    <Eye />
                    查看画布
                  </button>
                  <button onClick={() => preview({ pack, trial: true })}>
                    <Play />
                    试运行
                  </button>
                  <button
                    className="rf-soft"
                    disabled={busy}
                    onClick={() => void copy(pack)}
                  >
                    <Copy />
                    复制到我的作品
                  </button>
                </div>
              </>
            ) : (
              <p>{item.name} · 暂不可用</p>
            )}
          </article>
        ))}
      </div>
      {active && (
        <TeachingCanvas
          {...active}
          close={() => preview(undefined)}
          copy={() => void copy(active.pack)}
        />
      )}
    </section>
  );
}

export function mismatches(pack: TeachingPack, cases: PracticeCase[]) {
  const d = pack.root.definition;
  return cases.flatMap((c) => {
    const issues = validateSchemaValue(
      caseSchema(d.inputSchema, c.input),
      c.input,
    ).errors;
    const output =
      c.expected === undefined
        ? []
        : validateSchemaValue({ ...d.outputSchema, required: [] }, c.expected)
            .errors;
    return [...issues, ...output].map((x) => c.name + " · " + x);
  });
}
function diff(old: TeachingPack, next: TeachingPack) {
  const a = old.root.definition,
    b = next.root.definition;
  const changed = [
    ...new Set([...a.nodes, ...b.nodes].map((n) => n.id)),
  ].flatMap((id) => {
    const prev = a.nodes.find((n) => n.id === id),
      nextNode = b.nodes.find((n) => n.id === id);
    if (!prev) return ["新增 " + nextNode!.label];
    if (!nextNode) return ["移除 " + prev.label];
    if (stableJson(prev) === stableJson(nextNode)) return [];
    return [
      prev.label === nextNode.label
        ? "修改 " + prev.label
        : prev.label + " → " + nextNode.label,
    ];
  });
  return (
    [
      [
        changed.length ? "节点（" + changed.join("、") + "）" : "节点顺序",
        a.nodes,
        b.nodes,
      ],
      ["连线", a.transitions, b.transitions],
      ["输入", a.inputSchema, b.inputSchema],
      ["输出", a.outputSchema, b.outputSchema],
      ["子流程", old.children, next.children],
      ["资源", resourceList(old), resourceList(next)],
    ]
      .filter(([, x, y]) => stableJson(x) !== stableJson(y))
      .map(([name]) => name)
      .join("、") || "布局或其他配置"
  );
}

export function TeachingSource({
  id,
  settings,
  select,
}: {
  id: string;
  settings: PracticeSettings;
  select(id: string, pack: TeachingPack): void;
}) {
  const {ask,dialog}=usePracticeConfirmation();
  const [pack, set] = useState<TeachingPack>(),
    [next, offer] = useState<TeachingPack>(),
    [candidate, compare] = useState<TeachingPack>(),
    [mode, show] = useState<"view" | "trial">();
  const [editing, edit] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [hint, info] = useState("");
  const [works, list] = useState<WorkflowSummaryV2[]>(),
    [tick, refresh] = useState(0);
  const confirmation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (candidate)
      confirmation.current?.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
  }, [candidate]);
  const personal = id.startsWith("teach:");
  useEffect(() => {
    let live = true;
    async function check() {
      set(undefined);
      offer(undefined);
      info("");
      fail("");
      compare(undefined);
      if (!id) return;
      const saved = await loadPack(id);
      if (!live) return;
      set(saved);
      if (!personal) return;
      const d = saved.root.definition;
      try {
        const current = await browserApi().teachingSource(d.workflowId);
        if (live && stableJson(current) !== stableJson(saved)) offer(current);
      } catch (e) {
        if (live) info((e as Error).message + " 已保留选定版本。");
      }
    }
    void check().catch((e) => {
      if (live) fail(e.message);
    });
    return () => {
      live = false;
    };
  }, [id, personal, tick]);
  async function action(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function browse(cloud = false) {
    const sync=await browserApi().checkCloudDocuments(cloud?"import":"auto").catch((reason:Error)=>{
      fail("读取云端失败，暂时只显示本机作品。"+reason.message);
    });
    if(sync?.conflicts.length) fail("部分作品存在版本冲突，已保留本机版本。请在作品页选择要使用的版本。");
    list((await browserApi().list()).items);
  }
  async function pin(p: TeachingPack) {
    const result = await classRequest<{ id: string }>(
      "pin-workflow",
      {},
      { document: p },
    );
    select(result.id, p);
    list(undefined);
    compare(undefined);
  }
  const d = pack?.root.definition;
  const problems = pack ? mismatches(pack, settings.cases) : [];
  return (
    <div className="ef-teach-source">
      {dialog}
      <div className="rf-row">
        <button
          className={works ? "rf-soft" : ""}
          disabled={busy}
          onClick={() =>
            works ? list(undefined) : void action(() => browse())
          }
        >
          我的作品
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void action(async () => {
              const def = createWorkflowV2();
              const x = await browserApi().create(def, createEditorV2(def));
              edit(x.workflowId);
            })
          }
        >
          <Plus />
          新建工作流
        </button>
        <small>
          {personal
            ? "来自我的作品 · 已固定版本"
            : "也可在上方选择模板库中的工作流"}
        </small>
      </div>
      {works && (
        <div className="ef-teach-list">
          <div className="rf-line">
            <b>选择个人工作流</b>
            <button
              disabled={busy}
              onClick={() => void action(() => browse(true))}
            >
              读取云端工作流
            </button>
          </div>
          {!works.length && <p>本机还没有个人工作流，可新建或复制模板。</p>}
          {works.map((w) => (
            <button
              disabled={busy}
              key={w.workflowId}
              onClick={() =>
                void action(async () =>
                  compare(await browserApi().teachingSource(w.workflowId)),
                )
              }
            >
              {w.name} · v{w.revision}
            </button>
          ))}
        </div>
      )}
      {pack && d && (
        <>
          <Overview pack={pack} />
          <div className="rf-row">
            <button onClick={() => show("view")}>查看画布</button>
            <button onClick={() => show("trial")}>试运行</button>
            {personal && !hint ? (
              <button onClick={() => edit(d.workflowId)}>编辑原作</button>
            ) : (
              <button
                disabled={busy}
                onClick={() => void action(() => copyForEditing(pack, edit, ask))}
              >
                复制并编辑
              </button>
            )}
            {personal && (
              <button className="rf-link" onClick={() => refresh((x) => x + 1)}>
                检查更新
              </button>
            )}
          </div>
          {hint && <small>{hint}</small>}
          {next && (
            <div className="rf-call">
              原作有变更 · 当前使用 v{d.revision}{" "}
              <button onClick={() => compare(next)}>
                查看版本差异 · v{next.root.definition.revision}
              </button>
            </div>
          )}
          {problems.length > 0 && (
            <p role="alert">请核对案例　{problems.join("、")}</p>
          )}
          {mode && (
            <TeachingCanvas
              pack={pack}
              trial={mode === "trial"}
              cases={settings.cases}
              close={() => show(undefined)}
            />
          )}
        </>
      )}
      {candidate && (
        <div ref={confirmation} className="rf-call ef-teach-confirm">
          <Overview pack={candidate} />
          {Array.from(new Set([candidate.root,...candidate.children].flatMap(d=>d.resourceHints?.flatMap(h=>h.url?[h.url]:[])??[]))).map(url=>
            <p key={url} style={{overflowWrap:"anywhere"}}>将向学生显示服务地址　{url}</p>)}
          {pack && (
            <p>
              v{pack.root.definition.revision} → v
              {candidate.root.definition.revision}　{diff(pack, candidate)}
            </p>
          )}
          <p>
            将选定版本保存到私有教学空间。所有案例保留，请核对输入和预期输出。学生会获得节点和代码，请先检查内容。
          </p>
          {mismatches(candidate, settings.cases).map((x, i) => (
            <p key={i}>{x}</p>
          ))}
          <div className="rf-row">
            <button onClick={() => compare(undefined)}>取消选择</button>
            <button
              disabled={busy}
              className="rf-primary"
              onClick={() => void action(() => pin(candidate))}
            >
              {candidate === next
                ? "更新至 v" + candidate.root.definition.revision
                : "使用此版本"}
            </button>
          </div>
        </div>
      )}
      {editing && (
        <EditWork
          id={editing}
          back={() => {
            edit("");
            list(undefined);
            if (personal && editing === d?.workflowId) refresh((x) => x + 1);
            else
              void action(async () =>
                compare(await browserApi().teachingSource(editing)),
              );
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
