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

/** Only active global points selected by the server may be shared. Never use
 * the draft's cached body, candidate list or provenance as a permission. */
export async function resolveReferences(db:SupabaseClient, state:CourseAuthoringDraftState,
  nodes: {id:string;title:string;description:string;current_revision_id:string}[]) {
  const notes = {...state.learningNotes};
  const references = state.pointReferences ?? {};
  const global = new Map(nodes.map(node=>[node.id,node]));
  const ids = Object.keys(references);
  for (let start=0; start<ids.length; start+=50) {
    const batch = ids.slice(start,start+50);
    if (batch.some(id=>!global.has(id) || !references[id]?.revisionId || notes[id]!==undefined)) throw invalid();
    const result = await db.from("knowledge_node_revisions").select("id,node_id,title,description")
      .in("id",batch.map(id=>references[id].revisionId));
    const rows = dataOrThrow(result.data,result.error,"Read pinned point revisions") ?? [];
    for (const id of batch) {
      const ref = references[id];
      notes[id]=verifyReference(ref,rows.find(row=>row.id===ref.revisionId),id);
      global.get(id)!.title=ref.title;
    }
  }
  for (const node of nodes) {
    if (!Object.prototype.hasOwnProperty.call(references,node.id) && notes[node.id]!==undefined && notes[node.id]!==node.description)
      throw invalid();
  }
  return notes;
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

export async function validateReferenceEdits(db:SupabaseClient, state:CourseAuthoringDraftState,
  previous:CourseAuthoringDraftState | undefined, platformCoverage?:ReadonlySet<string>) {
  const refs=state.pointReferences ?? {};
  const before=previous?.pointReferences ?? {};
  const keys=Object.keys(refs);
  // Platform placements include the published base. The coverage set locates
  // references, never authorizes them. Active global revisions are checked below.
  const positioned=(id:string)=>platformCoverage?.has(id) ?? state.addedKnowledgeNodeIds.some(item=>item.nodeId===id);
  const existing=new Set(previous?.addedKnowledgeNodeIds.map(item=>item.nodeId));
  if(!platformCoverage) for(const {nodeId} of state.addedKnowledgeNodeIds) {
    if(!existing.has(nodeId) && !Object.prototype.hasOwnProperty.call(refs,nodeId)) throw invalid();
  }
  await checkSharedEdges(db,state,platformCoverage);
  for(const id of Object.keys(before)) {
    if(!Object.prototype.hasOwnProperty.call(refs,id) && positioned(id)) throw invalid();
  }
  if (!keys.length) return;
  const nodes = [];
  for(let i=0;i<keys.length;i+=50) {
    const batch=keys.slice(i,i+50);
    const result=await db.from("knowledge_nodes").select("id,title,description,current_revision_id")
      .eq("scope","global").eq("status","active").in("id",batch);
    for(const node of dataOrThrow(result.data,result.error,"Verify shared point visibility") ?? []) {
      const ref=refs[node.id];
      if(!ref || !positioned(node.id)
        || (ref.revisionId!==before[node.id]?.revisionId && ref.revisionId!==node.current_revision_id)) throw invalid();
      nodes.push(node);
    }
  }
  await resolveReferences(db,state,nodes);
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
