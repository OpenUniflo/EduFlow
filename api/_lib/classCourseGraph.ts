import { teachingGaps, satisfiesTeachingPrerequisite } from "../../src/shared/learning/teachingPrerequisites.js";
import { classPointProgress, type PointDelivery } from "./classPointProgress.js";
import type { CourseAccess } from "../../src/features/course/classroom/courseRelease.js";
import { deliveriesForEdition, newestFirst } from "../../src/shared/learning/deliveryVersion.js";
import type { UserKnowledgeStatus } from "../../src/features/profile/types.js";
import {filterTeachingOrder,type ClassCourseMap,type CourseMapNode,type CourseMapRelation } from "../../src/features/course/classroom/courseMap.js";
import type { KnowledgeEdge, KnowledgeGraph, KnowledgeNode } from "../../src/features/knowledge/types.js";
import type { createServerSupabase } from "./supabase.js";
import { allRows, dataOrThrow } from "./query.js";

type ClassDB = ReturnType<typeof createServerSupabase>;

// Keep PostgREST filters below the request line limit, including encoded IDs.
export async function readPointBatches<T>(ids:readonly string[],read:(batch:string[])=>Promise<T[]>) {
  const rows:T[]=[];
  let batch:string[]=[],size=0;
  for(const id of new Set(ids)){
    const bytes=encodeURIComponent(id).length+10;
    if(batch.length && (size+bytes>4000 || batch.length>=60)){
      rows.push(...await read(batch));
      batch=[];
      size=0;
    }
    batch.push(id);
    size+=bytes;
  }
  if(batch.length)rows.push(...await read(batch));
  return rows;
}

export async function readClassPrerequisites(db:ClassDB,covered:readonly string[]) {
  // A prerequisite may cross batches. Partition by source only, then
  // intersect targets against the complete course before building the map.
  const coveredIds=new Set(covered);
  return readPointBatches(covered,async batch=>{
    const page=(offset:number)=>db.from("knowledge_edges")
      .select("id,source_node_id,target_node_id,prerequisite_strength,reason")
      .eq("relation","prerequisite").eq("lifecycle_status","active")
      .in("source_node_id",batch).order("id").range(offset,offset+499);
    const rows=[];
    for(let offset=0;;offset+=500){
      const result=await page(offset);
      const edges=dataOrThrow(result.data,result.error,"Class prerequisites")??[];
      rows.push(...edges.filter(edge=>coveredIds.has(edge.target_node_id)));
      if(edges.length<500)return rows;
    }
  });
}

export async function readClassKnowledgeStatuses(db: ClassDB, actor: string, ids: readonly string[]) {
  const rows: { nodeId: string; status: UserKnowledgeStatus }[] = [];
  for (let start = 0; start < ids.length; start += 60) {
    const result = await db.from("user_knowledge_states").select("node_id,status").eq("user_id", actor)
      .in("node_id", ids.slice(start, start + 60));
    for (const row of dataOrThrow(result.data, result.error, "Class course learning state") ?? [])
      rows.push({nodeId: row.node_id, status: row.status});
  }
  return rows;
}

export function masteredClassKnowledge(rows:readonly {nodeId:string;status:UserKnowledgeStatus}[]) {
  return new Set(rows.filter(row=>row.status==="mastered").map(row=>row.nodeId));
}

export function acquiredClassKnowledge(rows: readonly {nodeId: string; status: UserKnowledgeStatus}[]) {
  return rows.filter(row => satisfiesTeachingPrerequisite(row.status)).map(row => row.nodeId);
}

// Inputs come only from an authorized class_course_edition. Course text is frozen
// in the edition. Read the shared graph just for the identities on that edition.
export async function readClassCourseGraph(db: ClassDB, courseId: string, map: ClassCourseMap, edition?:number): Promise<KnowledgeGraph> {
  const pinned=new Map<string,string>();
  if(edition!==undefined) {
    const positions=await allRows(db.from("class_course_point_positions")
      .select("node_revision_id,knowledge_node_revisions!inner(node_id)")
      .eq("course_id",courseId).eq("revision",edition).order("chapter_id").order("position"),
      "Read pinned learning point revisions");
    for(const position of positions) {
      const revision=position.knowledge_node_revisions as {node_id:string};
      pinned.set(revision.node_id,String(position.node_revision_id));
    }
  }
  const issued = new Map(map.chapters.flatMap(ch => ch.nodes.map(node => [node.id, node] as const)));
  const ids = [...issued.keys()];
  const nodes: KnowledgeNode[] = [];
  for (let start = 0; start < ids.length; start += 60) {
    const result = await db.from("knowledge_nodes")
      .select("id,node_type,scope,owner_id,current_revision_id,status,provenance")
      .in("id", ids.slice(start, start + 60));
    for (const row of dataOrThrow(result.data, result.error, "Class course knowledge") ?? []) {
      const text = issued.get(row.id);
      const ownedByCourse = Array.isArray(row.provenance)
        && row.provenance.some((p: {source?: string; courseId?: string} | null) => p?.source === "class-course" && p.courseId === courseId);
      if (!text || !(row.scope === "global" || (row.scope === "user" && (ownedByCourse || pinned.has(row.id) && pinned.get(row.id)===text.revisionId)))) continue;
      nodes.push({
        id: row.id, type: row.node_type, scope: row.scope, ownerId: row.owner_id ?? undefined,
        currentRevisionId: pinned.get(row.id) ?? text.revisionId ?? row.current_revision_id, status: row.status,
        title: text.title, description: text.content, masteryCriteria: [], provenance: [],
      });
    }
  }

  const present = new Set(nodes.map(n => n.id));
  const relations = (map.relations ?? []).filter(edge => present.has(edge.source) && present.has(edge.target));
  const legacy = new Map(relations.filter(edge => !edge.strength).map(edge => [edge.id, edge]));
  const resolved = new Map<string, CourseMapRelation>();
  const unresolvedIds = [...legacy.keys()];
  // Earlier editions kept the endpoints of prerequisites, but not their strength.
  // Never infer hard/soft prerequisites from the order in which nodes are taught.
  for (let start = 0; start < unresolvedIds.length; start += 60) {
    const result = await db.from("knowledge_edges")
      .select("id,source_node_id,target_node_id,prerequisite_strength")
      .eq("relation", "prerequisite").in("id", unresolvedIds.slice(start, start + 60));
    for (const row of dataOrThrow(result.data, result.error, "Class course relations") ?? []) {
      const edge = legacy.get(row.id);
      if (edge && edge.source === row.source_node_id && edge.target === row.target_node_id)
        resolved.set(row.id, {...edge, strength: row.prerequisite_strength});
    }
  }
  const edges: KnowledgeEdge[] = relations.flatMap(issue => {
    const edge = issue.strength ? issue : resolved.get(issue.id);
    return edge?.strength === "hard" || edge?.strength === "soft"
      ? [{id: edge.id, source: edge.source, target: edge.target, relation: "prerequisite", strength: edge.strength, reason: edge.reason ?? ""}]
      : [];
  });
  return { nodes, edges, revisions: [] };
}

type IssuedTask = { id: string; taskId: string; title: string; revision: number; publishedAt: string; roundNumber?: number };
function taskProjection(selected: Map<string, IssuedTask>, revision: number, task: { id: string; required?: boolean; mode?:"instruction"; practiceOnly?: boolean; completionCriterion?:"submitted"|"accepted" }) {
  const issued = selected.get(task.id);
  if (!issued) return [];
  // An earlier delivery must not expose a later unissued title or rule.
  return [{ id: task.id, title: issued.title, ...(issued.revision === revision ? { required: task.required, ...(task.mode ? {mode:task.mode} : {}), ...(task.completionCriterion ? {completionCriterion:task.completionCriterion} : {}), ...(task.practiceOnly ? {practiceOnly:true} : {}) } : {}) }];
}

export function issuedCourseMap(snapshot: ClassCourseMap, rows: IssuedTask[], revision: number, grantedRevision = 0): ClassCourseMap {
  const selected = deliveriesForEdition(rows, revision, grantedRevision);
  const current=new Set([...selected].filter(([,row])=>row.revision===revision).map(([id])=>id));
  return { ...snapshot, ...(snapshot.teaching ? {teaching:filterTeachingOrder(snapshot.teaching,current)} : {}), chapters: snapshot.chapters.map(chapter => ({
    ...chapter, nodes: chapter.nodes.map(node => ({
      ...node, tasks: (node.tasks ?? []).flatMap(task => taskProjection(selected, revision, task)),
    })),
  })) };
}

type IssuedCourse = IssuedTask & PointDelivery & { classId: string; courseId: string };

// The caller has already selected only the learner's own deliveries in current
// memberships. Read one edition per class/course, and include search labels only for a matching full grant.
export async function readClassCourseCounts(db: ClassDB, actor: string, deliveries: IssuedCourse[], access: CourseAccess[] = []) {
  const latest = new Map<string, Pick<CourseAccess, "id" | "classId" | "courseId" | "publishedAt" | "revision">>();
  const scoped = new Map<string, IssuedCourse[]>();
  for (const row of deliveries) {
    const key = JSON.stringify([row.classId, row.courseId]);
    const group = scoped.get(key) ?? [];
    group.push(row);
    scoped.set(key, group);
    const prev = latest.get(key);
    if (!prev || newestFirst(row, prev) < 0) latest.set(key, row);
  }
  for (const row of access) {
    const key = JSON.stringify([row.classId, row.courseId]);
    const prev = latest.get(key);
    if (!prev || row.revision > prev.revision) latest.set(key, row);
  }
  const versions = new Map<string, Set<number>>();
  for (const row of latest.values()) {
    const revisions = versions.get(row.courseId) ?? new Set<number>();
    revisions.add(row.revision);
    versions.set(row.courseId, revisions);
  }
  const editions = new Map<string, {snapshot:ClassCourseMap; chapters: number; knowledge: Set<string>; tasks:{id:string;required?:boolean;completionCriterion?:"submitted"|"accepted"}[]}>();
  for (const [courseId, revisions] of versions) {
    const result = await db.from("class_course_editions").select("revision,course_map").eq("course_id", courseId).in("revision", [...revisions]);
    for (const row of dataOrThrow(result.data, result.error, "Issued course counts") ?? []) {
      const chapters = (row.course_map as ClassCourseMap).chapters;
      // A single delivery can be required at one point and optional at another.
      // Merge only for the course summary. Point progress uses the original map.
      const tasks = new Map<string, CourseMapNode["tasks"][number]>();
      for (const chapter of chapters) for (const node of chapter.nodes) for (const task of node.tasks ?? []) {
        const previous = tasks.get(task.id);
        if (!previous || task.required) tasks.set(task.id, task);
      }
      editions.set(JSON.stringify([courseId, row.revision]), {
        snapshot:row.course_map as ClassCourseMap, chapters: chapters.length,
        tasks: [...tasks.values()],
        knowledge: new Set(chapters.flatMap(ch => ch.nodes.map(n => n.id))),
      });
    }
  }
  const ids = [...new Set([...editions.values()].flatMap(v => [...v.knowledge]))];
  const statuses=await readClassKnowledgeStatuses(db,actor,ids);
  const acquired = new Set(acquiredClassKnowledge(statuses));
  const mastered=masteredClassKnowledge(statuses);
  return [...latest].flatMap(([key, row]) => {
    const edition = editions.get(JSON.stringify([row.courseId, row.revision]));
    const selected = deliveriesForEdition(scoped.get(key) ?? [], row.revision, row.revision);
    const tasks = edition?.tasks.flatMap(task => taskProjection(selected, row.revision, task))
      .map(({ id, required, completionCriterion }) => ({ id, required, completionCriterion })) ?? [];
    const grant=access.find(g=>g.classId===row.classId && g.courseId===row.courseId && g.revision===row.revision);
    const learned=new Set([...edition?.knowledge??[]].filter(id=>acquired.has(id)));
    const progress=grant && edition ? classPointProgress(actor,grant,edition.snapshot,
      scoped.get(key)??[],row.revision,learned,mastered) : undefined;
    return edition ? [{
      classId: row.classId, courseId: row.courseId, revision: row.revision, chapterCount: edition.chapters, ...(tasks.length ? { tasks } : {}),
      ...(progress ? {points:progress,sections:Array.from(new Map(edition.snapshot.chapters.flatMap(ch=>
        ch.nodes.map(({id,title})=>[id,{id,title,chapter:ch.title}] as const))).values())} : {}),
      knowledgeCount: edition.knowledge.size - (progress?.optional.length ?? 0), learnedCount: progress?.learned.length ?? learned.size,
    }] : [];
  });
}

// An explicitly issued practical task may itself be the first activity for a
// class-authored node. This only permits starting the review flow. It never
// declares the covered knowledge learned or bypasses a required Learn path.
export function reviewOnlyTargets(ids: string[], graph: KnowledgeGraph, acquired: Set<string>, required: Set<string>) {
  return ids.length > 0 && ids.every(id => {
    if (acquired.has(id)) return true;
    const node = graph.nodes.find(n => n.id === id);
    return node?.scope === "user" && node.status === "active" && !required.has(id) &&
      !graph.edges.some(edge => edge.target === id && edge.strength === "hard" && !acquired.has(edge.source));
  });
}

/** The target's own task cannot be a precondition of starting that task.
 * Its source points, however, must satisfy their full issued requirements. */
export function issuedPointReady(ids:readonly string[],graph:KnowledgeGraph,map:ClassCourseMap,
  acquired:ReadonlySet<string>,completed:ReadonlySet<string>,requiredPaths:ReadonlySet<string>,blocks?:ReadonlySet<string>) {
  const active=new Map(graph.nodes.filter(n=>n.status==="active").map(n=>[n.id,n]));
  const blocked = blocks ?? teachingGaps(map.relations??[],{
    completed, mastered:new Set(), accepted:new Map(),
  }).blocked;
  return ids.length>0 && ids.every(id=>{
    const target=active.get(id);
    if(!target || (!acquired.has(id) && (target.scope!=="user" || requiredPaths.has(id)))) return false;
    return !blocked.has(id) && !(map.relations??[]).some(edge=>
      edge.target===id && edge.strength!=="soft" && !active.has(edge.source));
  });
}

export async function issuedReviewOnly(db: ClassDB, actor: string, courseId: string, revision: number, ids: string[],
  context?: { grant:CourseAccess; rows:PointDelivery[]; currentRevision:number; operation?:"reading"|"practice"; practiceTaskId?:string }) {
  const [course,result,paths]=await Promise.all([
    db.from("courses").select("class_scoped").eq("id",courseId).maybeSingle(),
    db.from("class_course_editions").select("course_map").eq("course_id",courseId).eq("revision",revision).maybeSingle(),
    db.from("micro_learning_paths").select("knowledge_id,course_id")
      .in("knowledge_id",ids).eq("mode","learn").eq("required",true).eq("status","published")
  ]);
  const source=dataOrThrow(course.data,course.error,"Class course scope");
  if (!source || (!source.class_scoped && !context)) return false;
  const map = dataOrThrow(result.data,result.error,"Class edition")?.course_map as ClassCourseMap | undefined;
  if (!map || map.relations?.some(edge => !edge.strength && ids.includes(edge.target))) return false;
  const [graph,visibleStatuses]=await Promise.all([
    readClassCourseGraph(db,courseId,map,context?.grant.revision),
    readClassKnowledgeStatuses(db,actor,[...new Set(map.chapters.flatMap(ch=>ch.nodes.map(n=>n.id)))])
  ]);
  const active=new Set(graph.nodes.map(n=>n.id));
  const statuses=visibleStatuses.filter(row=>active.has(row.nodeId));
  const required = (dataOrThrow(paths.data,paths.error,"Class learning requirements") ?? [])
    .filter(row => !row.course_id || row.course_id === courseId).map(row=>row.knowledge_id);
  const acquired = new Set(acquiredClassKnowledge(statuses));
  if (context) {
    const {grant, rows, currentRevision} = context;
    if (grant.courseId!==courseId || grant.revision!==revision) return false;
    const progress=classPointProgress(actor,grant,map,rows,currentRevision,acquired,masteredClassKnowledge(statuses));
    const blocks=new Set(progress.blocked);
    if(ids.some(id=>blocks.has(id)))return false;
    const completed = new Set(progress.learned);
    if(context.operation==="reading") {
      // Reading the point and completing its Micro are parallel learning steps.
      // Only practice requires completing the point's required Micro first.
      if(!ids.every(id=>map.chapters.some(ch=>ch.nodes.some(n=>n.id===id && n.readingRequired && !n.revisionId)))) return false;
      return issuedPointReady(ids,graph,map,new Set(),completed,new Set(),blocks);
    }
    const baseline=new Set(acquired);
    for(const id of ids) {
      const paths=grant.micro?.filter(path=>path.pointId===id)??[];
      // The frozen task placement authorizes practice only. It cannot grant
      // credit, satisfy another task, or replace a required learning path.
      if(!paths.length) {
        if (context.practiceTaskId && !required.includes(id) && map.chapters.some(ch=>ch.nodes.some(n=>
          n.id===id && n.tasks.some(t=>t.id===context.practiceTaskId && t.practiceOnly)))) baseline.add(id);
        continue;
      }
      if(paths.every(path=>!path.required || path.completedAt!==undefined)) baseline.add(id);
      else baseline.delete(id);
    }
    return issuedPointReady(ids,graph,map,baseline,completed,new Set(required),blocks);
  }
  return reviewOnlyTargets(ids, graph, acquired, new Set(required));
}
