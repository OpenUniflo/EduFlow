import {hintsFor} from "./portableResources.js";
import {
  fixedDrafts,
  workflowDocumentIdentity,
  syncedDraftDocument,
} from "./browserDraftDependencies.js";
import { refs } from "./files.js";
import { validateWorkflowDraft } from "./validation.js";
import type { WorkflowDocumentV2, JsonValue } from "./types.js";

export type TeachingPack = {
  root: WorkflowDocumentV2;
  children: WorkflowDocumentV2[];
};

export function resourceList(pack: TeachingPack) {
  return [
    ...new Set(
      [pack.root, ...pack.children].flatMap((d) =>
        d.definition.nodes.flatMap((n) =>
          n.type === "core.llm"
            ? ["AI 模型 · " + n.label]
            : n.type === "core.tool"
              ? ["MCP / API · " + n.label]
              : [],
        ),
      ),
    ),
  ];
}

// Project on both sides of the API. Never serialize connection profiles, run inputs or live state.
export function teachingPack(source: TeachingPack): TeachingPack {
  const clean = (raw: WorkflowDocumentV2) => {
    const doc = structuredClone(syncedDraftDocument(raw));
    if(raw.resourceHints)doc.resourceHints=hintsFor(raw);
    const { definition: d, editor: e } = doc;
    if (
      !d.workflowId ||
      d.schemaVersion !== "2.0" ||
      !Number.isSafeInteger(d.revision) ||
      d.revision < 1 ||
      e.workflowId !== d.workflowId ||
      e.definitionRevision !== d.revision ||
      d.nodes.length > 300 ||
      d.transitions.length > 1200 ||
      !d.nodes.some((n) => n.id === d.entryNodeId) ||
      !d.nodes.some((n) => n.type === "core.end")
    )
      throw Error("请先保存完整的工作流和布局。");
    const issue = validateWorkflowDraft(d).find((x) => x.severity === "error");
    if (issue) throw Error(issue.message);
    if (refs(doc as unknown as JsonValue).length)
      throw Error("请将工作流中固定的个人文件移至案例输入。");
    for (const n of d.nodes) {
      const c = n.config;
      if (
        c.graph ||
        c.functionRef ||
        (Array.isArray(c.allowedToolRefs) && c.allowedToolRefs.length)
      )
        throw Error(
          "「" +
            n.label +
            "」引用了不可分发的资源，请改用固定子流程、内联函数或独立工具节点。",
        );
      if (n.type === "core.llm") {
        c.providerRef = "";
        c.modelRef = "";
      }
      if (n.type === "core.tool") {
        c.toolRef = "";
        delete c.contractDigest;
      }
    }
    return doc;
  };
  const root = clean(source.root);
  const children = source.children.map(clean);
  const byId = new Map(children.map((d) => [workflowDocumentIdentity(d), d]));
  const fixed = fixedDrafts(root, (id, v) => byId.get(id + "@" + v));
  if (fixed.size !== children.length) throw Error("存在重复或未使用的子流程。");
  return { root, children: [...fixed.values()] };
}
