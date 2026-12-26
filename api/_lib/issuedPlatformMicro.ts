import {hasUnverifiedMicro} from "../../src/features/course/learningPoints/reference.js";
import {resumeCourseMicro} from "../../src/features/course/authoring/microEdits.js";
import {readPointBatches} from "./classCourseGraph.js";
import {classMicroPublication} from "./classMicroPublication.js";
import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap.js";
import type { CourseAuthoringDraftState } from "../../src/features/course/authoring/courseAuthoringDraft.js";
import { ApiError } from "./http.js";
import { allRows,dataOrThrow } from "./query.js";

type Course = {
  id: string;
  lifecycle: string;
  class_scoped: boolean;
  course_type: string;
};

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
const optionalText = (row: Row, key: string) =>
  row[key] == null ? undefined : String(row[key]);

const sorted = (rows: unknown) =>
  (rows as Row[])
    .slice()
    .sort((a, b) => Number(a.position) - Number(b.position));
export async function readCourseMicroPaths(
  server: SupabaseClient,
  courseId: string,
) {
  const paths = await allRows(
    server
      .from("micro_learning_paths")
      .select("*,micro_units(*,micro_steps(*))")
      .eq("course_id", courseId).eq("class_edition",false)
      .order("id"),
    "Read course Micro",
  );
  return projectPaths(paths);
}

// The caller has already verified teacher access to the active global point.
// Never expose course supplements, private editions or learner progress here.
export async function readGlobalCopyPaths(server: SupabaseClient, node: string) {
  const paths = await allRows(server.from("micro_learning_paths")
    .select("*,micro_units(*,micro_steps(*))")
    .eq("knowledge_id",node).eq("scope","global").is("course_id",null)
    .eq("class_edition",false).eq("mode","learn").eq("status","published")
    .order("id"), "Read published point activities");
  return projectPaths(paths);
}

/** Only verified locations supplied by an author-scoped release read. This
 * is a content projection, independent of any learner's progress or choices. */
export async function readTeachingPaths(server:SupabaseClient,issued:readonly {
  available:boolean;pointId:string;id:string;revision:number;required:boolean;sourceCourseId?:string;
}[]) {
  const allowed=new Map(issued.filter(row=>row.available).map(row=>[row.id,row]));
  const rows=await readPointBatches([...allowed.keys()],batch=>allRows(server.from("micro_learning_paths")
    .select("*,micro_units(*,micro_steps(*))").in("id",batch)
    .eq("mode","learn").eq("status","published").order("id"),"Read issued preview activities"));
  return projectPaths(rows.filter(row=>{
    const permit=allowed.get(String(row.id));
    return permit && row.knowledge_id===permit.pointId && row.revision===permit.revision &&
      (row.course_id??undefined)===permit.sourceCourseId && row.scope===(permit.sourceCourseId?"course":"global") &&
      row.required===permit.required;
  }));
}

function projectPaths(paths: Row[]) {
  return paths.map((path) => ({
    revision: Number(path.revision),
    id: text(path, "id"),
    knowledgeId: text(path, "knowledge_id"),
    courseId: optionalText(path, "course_id"),
    scope: text(path, "scope"),
    title: text(path, "title"),
    description: optionalText(path, "description"),
    mode: text(path, "mode"),
    estimatedMinutes: Number(path.estimated_minutes),
    required: Boolean(path.required),
    status: text(path, "status"),
    units: sorted(path.micro_units).map((unit) => ({
      id: text(unit, "id"),
      pathId: text(unit, "path_id"),
      title: text(unit, "title"),
      description: optionalText(unit, "description"),
      position: Number(unit.position),
      estimatedMinutes: Number(unit.estimated_minutes),
      required: Boolean(unit.required),
      steps: sorted(unit.micro_steps).map((step) => ({
        id: text(step, "id"),
        kind: text(step, "kind"),
        title: text(step, "title"),
        body: text(step, "content"),
        interaction: step.interaction ?? undefined,
        successFeedback: optionalText(step, "success_feedback"),
        retryFeedback: optionalText(step, "retry_feedback"),
        transition: step.transition ?? undefined,
      })),
    })),
  }));
}

// Changing a point pin must not silently replace a course supplement. A
// pending edit can be carried only from the exact previous draft. The normal
// publication writer still validates its base version and step identities.
export async function checkPinnedCourseMicro(db:SupabaseClient,state:CourseAuthoringDraftState,
  previous?:CourseAuthoringDraftState) {
  const changed=new Set(Object.entries(state.pointReferences??{}).flatMap(([id,ref])=>
    ref.revisionId!==previous?.pointReferences?.[id]?.revisionId?[id]:[]));
  if(!changed.size)return;
  const fail=(id:string)=>{
    throw new ApiError(409,"micro_reference_changed","「"+(state.pointReferences?.[id]?.title??id)+
      "」的本课小练习与已保存的版本不符。请刷新并核对步骤，再确认引用。");
  };
  // Old drafts can omit the list. Absence cannot prove the point still has
  // no supplements, so check it against the same published paths as [].
  const paths=state.microPaths===undefined?[]:state.microPaths;
  if(!Array.isArray(paths) || paths.some(p=>!p || !p.id))return fail([...changed][0]);
  const current=await readCourseMicroPaths(db,state.courseId);
  const actual=new Map(current.map(p=>[p.id,p]));
  const supplied=new Map(paths.map(p=>[p.id,p]));
  const prior=new Map(previous?.microPaths?.map(p=>[p.id,p]));
  const edits=new Map(state.microEdits?.map(e=>[e.id,e]));
  if(supplied.size!==paths.length)return fail([...changed][0]);
  for(const id of changed)if(hasUnverifiedMicro(state,id))fail(id);
  for(const p of paths) {
    const live=actual.get(p.id);
    if(!changed.has(p.knowledgeId) && (!live || !changed.has(live.knowledgeId)))continue;
    if(!live && p.status==="draft" && p.revision===undefined)continue;
    if(!live || live.scope!=="course" || live.courseId!==state.courseId || live.knowledgeId!==p.knowledgeId ||
       live.status!=="published" || live.revision!==p.revision)return fail(live?.knowledgeId??p.knowledgeId);
    const edit=edits.get(p.id);
    if(edit ? !state.microPathsEdited || !previous?.microPathsEdited || edit.archive ||
      !isDeepStrictEqual(previous.microEdits?.find(e=>e.id===p.id),edit) ||
      !isDeepStrictEqual(prior.get(p.id),p) : !isDeepStrictEqual(JSON.parse(JSON.stringify(live)),p))
      fail(p.knowledgeId);
  }
  for(const p of current)if(changed.has(p.knowledgeId) && p.status==="published" && p.mode==="learn" &&
    !supplied.has(p.id)){
    const edit=edits.get(p.id);
    if(!edit?.archive || edit.revision!==p.revision || !state.microPathsEdited || !previous?.microPathsEdited ||
       !isDeepStrictEqual(previous.microEdits?.find(e=>e.id===p.id),edit))fail(p.knowledgeId);
  }
}

// A previously issued envelope may omit the required flag. Reuse only that
// exact envelope, never any other old field. The locked writer checks the
// corresponding frozen steps and the live flag before reissuing it.
export async function classPublicationMap(db:SupabaseClient,course:string,revision:number,map:ClassCourseMap) {
  const result=await db.from("class_course_editions").select("course_map")
    .eq("course_id",course).eq("revision",revision).maybeSingle();
  const prior=dataOrThrow(result.data,result.error,"Read issued course supplements")?.course_map as ClassCourseMap|undefined;
  if(!prior)return;
  const current=map.courseMicro?.find(p=>!p.draftId);
  const original=prior.courseMicro?.find(p=>!p.draftId);
  if(!current && !original)return;
  const paths=map.courseMicro?.map((p,index)=>{
    if(p.draftId || prior.courseMicro?.[index]?.required!==undefined)return p;
    const original={...p};
    delete original.required;
    return original;
  });
  if(isDeepStrictEqual(JSON.parse(JSON.stringify({...map,courseMicro:paths})),prior))return prior;
  const changed=map.courseMicro?.find((p,index)=>!p.draftId && !isDeepStrictEqual(paths?.[index],prior.courseMicro?.[index]));
  const path=changed??original??current!;
  const point=map.chapters.flatMap(ch=>ch.nodes).find(node=>node.id===path.pointId)
    ?? prior.chapters.flatMap(ch=>ch.nodes).find(node=>node.id===path.pointId);
  throw changedSupplement(point?.title??path.pointId,path.id);
}

// Only the published server paths are executable by platform learners. Never
// issue draft interactions, or silently substitute the last published body.
export async function issuedPlatformMicro(
  db: SupabaseClient,
  course: Course,
  map: ClassCourseMap,
  state: CourseAuthoringDraftState,
) {
  const points = new Set(
    map.chapters.flatMap((ch) => ch.nodes.map((n) => n.id)),
  );
  const changed = state.microPathsEdited === true;
  const active =
    state.microPaths?.filter(
      (p) =>
        points.has(p.knowledgeId) &&
        p.mode === "learn" &&
        p.status !== "archived",
    ) ?? [];
  const conflict = () =>
    new ApiError(
      409,
      "micro_publication_required",
      "本次发放范围内有尚未同步的课程小练习，请先在平台课程中核对并发布小练习，再重新预览发班。",
    );
  if (course.class_scoped && changed && course.course_type==="standard") {
    if (state.microPaths?.some(path=>points.has(path.knowledgeId) && path.mode!=="learn" && path.status!=="archived")) throw conflict();
    return classMicroPublication(course.id,active);
  }
  if (
    course.class_scoped ||
    course.course_type !== "standard" ||
    !points.size
  ) {
    if (changed && active.length) throw conflict();
    return [];
  }
  // Issued copies use the locked class publication writer. They must never be
  // resolved as ordinary platform paths, even when their course is public.
  const copies = new Set((state.addedKnowledgeCandidates ?? []).filter(n=>n.copiedFrom).map(n=>n.id));
  const privateIds = new Set(map.chapters.flatMap(ch=>ch.nodes.filter(n=>!n.revisionId && copies.has(n.id)).map(n=>n.id)));
  const privatePaths = active.filter(p=>privateIds.has(p.knowledgeId));
  if ((!changed && privatePaths.length) || privatePaths.some(p=>p.status!=="draft" || p.revision!==undefined) ||
      state.microPaths?.some(p=>privateIds.has(p.knowledgeId) && p.mode!=="learn" && p.status!=="archived")) throw conflict();
  const issued = classMicroPublication(course.id,privatePaths);
  const edited = active.filter(p=>!privateIds.has(p.knowledgeId));
  const paths = (await readCourseMicroPaths(db, course.id)).filter(
    (path) =>
      points.has(path.knowledgeId) &&
      path.status === "published" &&
      path.mode === "learn" &&
      path.scope === "course",
  );
  if (paths.length && course.lifecycle !== "published") throw conflict();
  if (paths.length) {
    const positions = await allRows(
      db
        .from("curriculum_coverages")
        .select("id,node_id")
        .eq("course_id", course.id)
        .order("id"),
      "Check published course Micro locations",
    );
    const placed = new Set(positions.map((row) => row.node_id));
    if (paths.some((path) => !placed.has(path.knowledgeId))) {
      throw new ApiError(
        409,
        "micro_location_required",
        "小练习在已发布课程中缺少学习点位置，请先核对平台课程编排后再发班。",
      );
    }
  }
  if (changed) {
    // Ignore edits outside the opened chapters, and compare serialized content,
    // including steps and conditions, even for drafts predating revision fields.
    const drafts = new Map(edited.map((path) => [path.id, path]));
    if (
      edited.length !== paths.length ||
      paths.some((path) => {
        const draft = drafts.get(path.id);
        return (
          !draft ||
          !isDeepStrictEqual(JSON.parse(JSON.stringify(path)), {
            ...draft,
            revision: draft.revision ?? path.revision,
          })
        );
      })
    )
      throw conflict();
  }
  const shared = new Set(
    map.chapters.flatMap((ch) =>
      ch.nodes.filter((n) => n.revisionId).map((n) => n.id),
    ),
  );
  return [...issued, ...paths.map((p) => {
    const units = p.units.filter((u) => u.required);
    if(!shared.has(p.knowledgeId))throw conflict();
    if(!units.length || units.some(u=>!u.steps.length))
      throw microSourceIssue(map.chapters.flatMap(ch=>ch.nodes).find(n=>n.id===p.knowledgeId)?.title??p.knowledgeId,p.title||p.id);
    return { id: p.id, pointId: p.knowledgeId, revision: p.revision, required:p.required };
  })];
}

// The database resolves the approved source, including an explicitly empty
// set. A missing answer is never permission to use today's shared paths.
export async function referenceMicroForRelease(db:SupabaseClient,actor:string,course:string,revision:number,
  audience:"class"|"public",map:ClassCourseMap,checkSupplements=false) {
  const points=new Map(map.chapters.flatMap(ch=>ch.nodes.flatMap(n=>
    n.revisionId?[[n.id,{title:n.title,revision:n.revisionId}] as const]:[])));
  const read=async (batch:string[])=>{
    const query=db.rpc("course_release_micro",{
      p_course:course,p_actor:actor,p_revision:revision,p_audience:audience,
      p_points:batch.map(id=>({node_id:id,revision_id:points.get(id)!.revision}))
    }).order("knowledge_id").order("path_id");
    try { return await allRows(query,"Check original learning steps"); }
    catch(error) {
      if(error instanceof ApiError && ["42501","40001","P0002"].includes(error.code))
        throw new ApiError(409,"reference_changed","课程、发放权限或学习点版本已变化，请返回课程重新核对。");
      throw error;
    }
  };
  // A deleted point cannot skip validation of steps from a prior issue.
  const rows=!points.size && checkSupplements ? await read([]) : await readPointBatches([...points.keys()],read);
  const seen=new Set<string>();
  for(const row of rows) {
    const id=String(row.knowledge_id);
    const point=points.get(id);
    if(audience==="class" && row.issue===true && row.revision_id===null)
      throw changedSupplement(point?.title??id,String(row.path_title??row.path_id));
    if(!point || row.revision_id!==point.revision || row.issue!==false ||
      !row.stamp || (row.path_id!==null && (!row.path_id || !Number.isSafeInteger(row.path_revision))))
      throw microSourceIssue(point?.title??id,row.path_title??row.path_id);
    seen.add(id);
  }
  for(const [id,point] of points)if(!seen.has(id))throw microSourceIssue(point.title);
  return rows;
}

function changedSupplement(point:string,path:string) {
  return new ApiError(409,"class_micro_revision_changed","「"+point+"」的本课小练习「"+path+
    "」与这版已发放的记录不一致。请返回原学习点核对步骤和判定条件，保存为新版本后再预览。");
}

function microSourceIssue(point:string,path?:unknown) {
  const target=path?"的小练习「"+String(path)+"」":"的原版小练习";
  return new ApiError(422,"micro_source_incomplete","「"+point+"」"+target+
    "缺少可核对的步骤或判定依据。请核对原修订，补齐步骤或明确选择可用版本，再预览发布。");
}

export async function platformMicroForRelease(db:SupabaseClient,courseId:string,map:ClassCourseMap,state:CourseAuthoringDraftState) {
  const points=new Map(map.chapters.flatMap(ch=>ch.nodes.map(n=>[n.id,n.title] as const)));
  const current=(await readCourseMicroPaths(db,courseId)).filter(p=>p.status==="published");
  const active=resumeCourseMicro(state,current);
  const edits=new Map(active.microPathsEdited?active.microEdits?.map(edit=>[edit.id,edit]):[]);
  return active.microPaths.filter(p=>p.mode==="learn" && p.status!=="archived" &&
    points.has(p.knowledgeId)).map(p=>{
      const required=p.units?.filter(u=>u.required);
      if(!required?.length || p.units.some(u=>!u.steps?.length))
        throw microSourceIssue(points.get(p.knowledgeId)!,p.title||p.id);
      const edit=edits.get(p.id);
      return {id:p.id,pointId:p.knowledgeId,required:p.required,draftId:p.id,
        revision:edit?(edit.revision??0)+1:p.revision??1};
    });
}
