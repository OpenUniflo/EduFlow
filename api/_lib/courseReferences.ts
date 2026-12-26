import {platformEditions} from "./platformEdition.js";
import {editionDraft} from "../../src/features/course/authoring/editionDraft.js";
import { readPointBatches } from "./classCourseGraph.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CourseAuthoringDraftState } from "../../src/features/course/authoring/courseAuthoringDraft.js";
import { referenceBody } from "../../src/features/course/learningPoints/reference.js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";

function invalid() {
  return new ApiError(409,"reference_changed","原学习点的修订或正文无法核对，请重新引用或创建独立副本。");
}

export function verifyReference(
  ref: NonNullable<CourseAuthoringDraftState["pointReferences"]>[string],
  original: {id:string; node_id:string; title:string; description:string} | undefined,
  id:string,
) {
  if (!original || original.node_id !== id || original.id !== ref.revisionId ||
      ref.title !== original.title || ref.description !== original.description ||
      typeof ref.supplement !== "string") throw invalid();
  return referenceBody(ref);
}

type ReusablePoint = {
  id: string; title: string; description: string; current_revision_id: string;
  revision_id: string; authored: boolean;
};
type Audience = "draft" | "class" | "public";

/** Only the authenticated teacher identity reaches this service-role RPC.
 * A selected revision is distinct from the current library head. */
type PinRequest = { nodeId:string; revisionId?:string };

async function readAllowedRevisions(db: SupabaseClient, actor: string, audience: Audience,
  requests: readonly PinRequest[]) {
  const pins = new Map(requests.map(pin => [JSON.stringify([pin.nodeId, pin.revisionId]), pin]));
  return readPointBatches([...pins.keys()], async batch => {
    const result = await db.rpc("reusable_point_revisions", {
      p_actor: actor, p_audience: audience,
      p_points: batch.map(key => {
        const pin = pins.get(key)!;
        return { node_id: pin.nodeId, revision_id: pin.revisionId ?? null };
      }),
    });
    return (dataOrThrow(result.data, result.error, "Resolve learning point reuse") ?? []) as ReusablePoint[];
  });
}

export function reusablePoints(db: SupabaseClient, actor: string, audience: Audience,
  ids: readonly string[], pins: CourseAuthoringDraftState["pointReferences"] = {}) {
  return readAllowedRevisions(db, actor, audience, ids.map(nodeId => ({nodeId, revisionId:pins[nodeId]?.revisionId})));
}

/** Copies do not carry their source as a placement. Check each original
 * revision separately, including when duplicating a whole course. */
async function checkCopySources(db: SupabaseClient, actor: string, audience: Audience, state: CourseAuthoringDraftState) {
  const copies = state.addedKnowledgeCandidates.flatMap(c => c.copiedFrom ? [c.copiedFrom] : []);
  if (!copies.length) return;
  if (copies.some(pin => !pin.nodeId || !pin.revisionId)) throw invalid();
  const resolved = await readAllowedRevisions(db, actor, audience, copies);
  const allowed = new Set(resolved.map(row => JSON.stringify([row.id,row.revision_id])));
  if (copies.some(pin => !allowed.has(JSON.stringify([pin.nodeId,pin.revisionId])))) throw invalid();
}

export async function resolveReferences(db: SupabaseClient, actor: string, audience: Audience,
  state: CourseAuthoringDraftState, ids: readonly string[], previous?: CourseAuthoringDraftState) {
  await checkCopySources(db, actor, audience, state);
  const notes = {...state.learningNotes};
  const references = state.pointReferences ?? {};
  if (Object.keys(references).some(id => !ids.includes(id))) throw invalid();
  const nodes = await reusablePoints(db, actor, audience, ids, references);
  if (nodes.length !== new Set(ids).size) throw invalid();
  for (const node of nodes) {
    const ref = references[node.id];
    if (!ref || notes[node.id] !== undefined) throw invalid();
    // Only a retained pin may refer to an older edition of another author's work.
    if (!node.authored && ref.revisionId !== node.current_revision_id &&
        ref.revisionId !== previous?.pointReferences?.[node.id]?.revisionId) throw invalid();
    notes[node.id] = verifyReference(ref, { ...node, id: node.revision_id, node_id: node.id }, node.id);
  }
  return { nodes, notes };
}

export function assertSharedEdgesIntact(state:CourseAuthoringDraftState, shared:readonly {id:string}[]) {
  const changed=new Set([...state.removedDependencyIds,...state.addedDependencies.map(edge=>edge.id)]);
  if(shared.some(edge=>changed.has(edge.id)))
    throw new ApiError(409,"shared_prerequisite","不能修改引用学习点的原有先修关系。请保留原关系，或先创建独立副本。");
}

async function checkSharedEdges(db:SupabaseClient,state:CourseAuthoringDraftState,platformCoverage?:ReadonlySet<string>) {
  const ids=[...new Set([...state.removedDependencyIds,...state.addedDependencies.map(edge=>edge.id)])];
  const positions=platformCoverage ?? new Set(state.addedKnowledgeNodeIds.map(point=>point.nodeId));
  if(positions.size<2) return;
  for(let i=0;i<ids.length;i+=50) {
    const result=await db.from("knowledge_edges").select("id,source_node_id,target_node_id")
      .eq("relation","prerequisite").eq("lifecycle_status","active").in("id",ids.slice(i,i+50));
    const rows=dataOrThrow(result.data,result.error,"Verify shared prerequisites")??[];
    assertSharedEdgesIntact(state,rows.filter(edge=>positions.has(edge.source_node_id)&&positions.has(edge.target_node_id)));
  }
}

export async function validateReferenceEdits(db:SupabaseClient, actor:string, state:CourseAuthoringDraftState,
  previous:CourseAuthoringDraftState | undefined, platformCoverage?:ReadonlySet<string>,
  audience:Audience="draft") {
  const refs=state.pointReferences ?? {};
  const before=previous?.pointReferences ?? {};
  const keys=Object.keys(refs);
  // Platform placements include the published base. The coverage set locates
  // references, never authorizes them. The server checks source rights below.
  const positioned=(id:string)=>platformCoverage?.has(id) ?? state.addedKnowledgeNodeIds.some(item=>item.nodeId===id);
  const existing=new Set(previous?.addedKnowledgeNodeIds?.map(item=>item.nodeId));
  // New overlay positions require a pin in either editor. Published positions
  // without a pin remain subject to explicit legacy review before release.
  for(const {nodeId} of state.addedKnowledgeNodeIds ?? []) {
    if (platformCoverage && !positioned(nodeId)) continue;
    if(!existing.has(nodeId) && !Object.prototype.hasOwnProperty.call(refs,nodeId)) throw invalid();
  }
  await checkSharedEdges(db,state,platformCoverage);
  for(const id of Object.keys(before)) {
    if(!Object.prototype.hasOwnProperty.call(refs,id) && positioned(id)) throw invalid();
  }

  if (keys.some(id => !positioned(id))) throw invalid();
  await resolveReferences(db, actor, audience, state, keys, previous);
}

// A draft candidate can introduce a new identity. It cannot relabel a
// private or retired identity as public, even for readiness previews.
export async function assertPublicPoints(db: SupabaseClient, positions: readonly string[], candidates: readonly string[] = []) {
  const fresh = new Set(candidates);
  const ids = [...new Set([...positions,...candidates])];
  const unavailable = () => new ApiError(422,"course_knowledge_invalid","课程含无法公开的学习点，请核对来源或仅向班级发布。");
  if (ids.some(id => typeof id !== "string" || !id.trim()) || fresh.size !== candidates.length) throw unavailable();
  const rows = await readPointBatches(ids, async batch => {
    const result = await db.from("knowledge_nodes").select("id,status,scope").in("id",batch);
    return dataOrThrow(result.data,result.error,"Public course learning points") ?? [];
  });
  const known = new Map(rows.map(row => [row.id,row]));
  for (const id of ids) {
    const node = known.get(id);
    if (fresh.has(id) ? !!node : node?.status !== "active" || node.scope !== "global") throw unavailable();
  }
}

export async function publishedBase(db:SupabaseClient,id:string,revision?:string,draftActor?:string) {
  const readDraft=async(actor:string)=>{
    const result=await db.rpc("course_draft_edition",{p_actor:actor,p_course:id}).maybeSingle();
    return dataOrThrow(result.data as {revision:string;course_map:Parameters<typeof editionDraft>[1]|null}|null,
      result.error,"Read prior edition for editor");
  };
  const edition=draftActor?await readDraft(draftActor):(await platformEditions(db,undefined,[id])).get(id);
  if(revision && revision!==edition?.revision)
    throw new ApiError(409,"authoring_draft_conflict","发布版本已变化，请重新核对。");
  const map=edition?.course_map;
  if(!map)return;
  try {return {map,state:editionDraft(id,map,edition.revision)};}
  catch {throw invalid();}
}
