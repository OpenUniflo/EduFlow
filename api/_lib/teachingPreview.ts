import type {IssuedMicroVersion} from "../../src/features/course/authoring/previewMicroChoices.js";
import type {CourseRuntimeData} from "../../src/features/course/runtime/courseRuntime.js";
import {teachingTaskOrder,type ClassCourseMap} from "../../src/features/course/classroom/courseMap.js";
import type {PracticeTask} from "../../src/features/course/classroom/model.js";
import {editionEdges} from "../../src/features/course/learningPoints/editionEdges.js";
import {publicTask} from "../../src/features/course/classroom/assessment.js";
import {receiptReview} from "../../src/shared/learning/practiceLifecycle.js";
import {reviewText} from "../../src/shared/learning/reviewDecision.js";
import {issuedMicroVersion} from "./classCourseAccess.js";
import {readPointBatches} from "./classCourseGraph.js";
import {arrangedPracticeIds} from "../../src/features/course/authoring/editionPractice.js";
import {buildClassTasks,type SavedCourseDraft} from "./classPractice.js";
import {data,missing,type DB} from "./classStudent.js";
import {courseAuthor} from "./courseAuthoringScope.js";
import {prepareCourseRelease} from "./courseRelease.js";
import {ApiError} from "./http.js";
import {readTeachingPaths} from "./issuedPlatformMicro.js";
import {platformEditions,projectPlatformCourse,releaseTables} from "./platformEdition.js";
import {allRows} from "./query.js";

type PreviewSource={kind:"catalog";revision:string}|{kind:"draft";revision:number;audience:"public"|"class"};
const changed=()=>new ApiError(409,"preview_source_changed","课程版本已变化或缺少原发布依据，请重新打开课程核对。");

async function verify(db:DB,actor:string,course:string,source:PreviewSource) {
  const owner=await courseAuthor(db,actor,course);
  if(!owner || owner.course_type!=="standard" ||
    (owner.class_scoped && (source.kind==="catalog" || source.audience==="public")))throw missing();
  const unclaimed=owner.author_user_id===null && !owner.class_scoped;
  // course_authoring_scope returns a positive revision only when the
  // authenticated editor owns that saved draft. It grants no class rights.
  if(owner.author_user_id!==actor && !(unclaimed && source.kind==="draft" && owner.draft_revision>0))throw missing();
  if(source.kind==="catalog" ? owner.lifecycle!=="published" || owner.revision!==source.revision :
    owner.draft_revision!==source.revision || owner.lifecycle==="archived")throw changed();
  if(unclaimed && source.kind==="draft" && source.audience==="class")
    throw new ApiError(409,"course_author_required","这门课尚未认领，只能查看本人的公开课草稿，暂不能模拟发给班级。");
  return unclaimed;
}

// Class publication pins mandatory outside edges at issue. The public route
// retains active factual edges except those explicitly excluded for the
// course. Only target positions, never outside identities, leave the server.
async function externalTargets(db:DB,course:string,map:ClassCourseMap,platform:boolean) {
  const {positions,external}=editionEdges(map);
  const targets=[...positions.values()].filter(n=>platform || n.revisionId).map(n=>n.id);
  const edges=await readPointBatches(targets,batch=>allRows(db.from("knowledge_edges")
    .select("source_node_id,target_node_id,teaching_excluded_course_ids")
    .eq("relation","prerequisite").eq("lifecycle_status","active").eq("prerequisite_strength","hard")
    .in("target_node_id",batch).order("id"),"Read teaching prerequisites"));
  const incoming=edges.filter(row=>external({source:String(row.source_node_id),target:String(row.target_node_id)}) &&
    !(platform && Array.isArray(row.teaching_excluded_course_ids) && row.teaching_excluded_course_ids.includes(course)));
  const sources=await readPointBatches(incoming.map(row=>String(row.source_node_id)),batch=>{
    const query=db.from("knowledge_nodes").select("id").eq("scope","global").in("id",batch).order("id");
    return allRows(platform?query.eq("status","active"):query,"Check teaching prerequisites");
  });
  const publicIds=new Set(sources.map(n=>n.id));
  return [...new Set(incoming.filter(row=>publicIds.has(row.source_node_id)).map(row=>String(row.target_node_id)))];
}

async function published(db:DB,actor:string,course:string,revision:string) {
  const edition=(await platformEditions(db,undefined,[course])).get(course);
  if(!edition?.course_map || edition.revision!==revision)throw changed();
  const {content}=edition;
  const runtime=projectPlatformCourse(content.courses,releaseTables.map(key=>content[key]??[]),edition.course_map,true);
  if(!runtime?.editionMap)throw changed();
  const map=runtime.editionMap;
  const titles=new Map(map.chapters.flatMap(ch=>ch.nodes.map(n=>[n.id,n.title] as const)));
  const {tasks,excluded}=buildClassTasks(runtime as CourseRuntimeData,titles,{},new Set(titles.keys()),true,true);
  const summary=await allRows(db.rpc("teaching_platform_micro",{p_actor:actor,p_course:course,p_revision:revision})
    .order("point_id").order("path_id"),"Check published learning activities");
  const unknown=new Set(titles.keys());
  const micro:IssuedMicroVersion[]=[];
  for(const row of summary){
    const point=String(row.point_id);
    if(!titles.has(point))throw changed();
    if(row.binding==="edition" || row.binding==="empty")unknown.delete(point);
    if(!row.path_id)continue;
    micro.push(issuedMicroVersion({...row,node_id:point,title:row.title??"原版小练习"}));
  }
  for(const row of summary)if(row.binding==="unknown")unknown.add(String(row.point_id));
  const paths=await readTeachingPaths(db,micro);
  return {map,tasks,excluded,micro,paths,unknownMicro:[...unknown]};
}

async function saved(db:DB,actor:string,course:string,source:Extract<PreviewSource,{kind:"draft"}>) {
  const prepared=await prepareCourseRelease(db,actor,course,source.audience,source.revision);
  const {publication:{map,tasks,excluded,publicCopy},state,bindings}=prepared;
  const micro:IssuedMicroVersion[]=bindings.flatMap(row=>row.path_id?
    [issuedMicroVersion({...row,node_id:row.knowledge_id,title:row.path_title??"共享小练习",available:true})]:[]);
  const drafts=[];
  for(const path of map.courseMicro??[]){
    const original=path.draftId && state.microPaths?.find(p=>p.id===path.draftId && p.knowledgeId===path.pointId &&
      p.scope==="course" && p.courseId===course && p.mode==="learn" && p.status!=="archived" && p.required===path.required);
    const draft=original && (source.audience==="class" || state.microPathsEdited &&
      (state.microEdits?.some(e=>e.id===original.id && !e.archive) || original.status==="draft")) ? original : undefined;
    if(draft)drafts.push(draft);
    micro.push({id:path.id,pointId:path.pointId,revision:path.revision,sourceCourseId:course,
      title:draft?.title??"本课小练习",required:path.required===true,available:true,
      ...(draft?{draftId:draft.id}:{})});
  }
  const paths=await readTeachingPaths(db,micro.filter(p=>!p.draftId));
  return {map,tasks,excluded,micro,paths:[...paths,...drafts],aliases:publicCopy?.aliases,unknownMicro:[]};
}

function question(task:PracticeTask) {
  const {starter,...brief}=publicTask(task);
  return {...brief,inputSchema:task.inputSchema??starter?.root.definition.inputSchema,
    outputSchema:task.outputSchema??starter?.root.definition.outputSchema};
}

export async function teachingPreview(db:DB,actor:string,course:string,source:PreviewSource) {
  const unclaimed=await verify(db,actor,course,source);
  if(unclaimed && source.kind==="draft"){
    const draft=data(await db.from("course_authoring_drafts").select("payload")
      .eq("course_id",course).eq("author_user_id",actor).eq("revision",source.revision).maybeSingle())?.payload as SavedCourseDraft|undefined;
    if(draft?.state?.courseId!==course || draft.previewRuntime?.course?.id!==course)throw changed();
    const {previewRuntime:runtime,state}=draft;
    if(!Array.isArray(runtime.curriculumCoverages) || !Array.isArray(runtime.chapters) ||
       !Array.isArray(runtime.assignments) || !Array.isArray(runtime.assignmentCoverages))throw changed();
    const own=new Set((state.addedKnowledgeCandidates??[]).map(n=>n.id));
    if(runtime.curriculumCoverages.some(c=>!own.has(c.nodeId) && !state.pointReferences?.[c.nodeId])){
      // An old public syllabus can be edited without claiming its points.
      // Show only saved text, never import today's point bodies or paths.
      const ids=arrangedPracticeIds(runtime);
      const order=teachingTaskOrder(runtime.assignments);
      const questions=order(runtime.assignments.filter(a=>ids.has(a.id))).map(({title,description})=>({title,description}));
      if(!(await verify(db,actor,course,source)))throw changed();
      return {source:"unverified",revision:source.revision,title:runtime.course.title,goal:runtime.course.targetOutcome,
        chapters:runtime.chapters.map(ch=>ch.title),questions};
    }
  }
  const platform=source.kind==="catalog" || source.audience==="public";
  const {map:requirements,tasks,excluded,...activities}=source.kind==="catalog"
    ? await published(db,actor,course,source.revision) : await saved(db,actor,course,source);
  const [externalBlocks,review]=await Promise.all([
    externalTargets(db,course,requirements,platform),
    platform ? db.rpc("practice_review_courses",{p_reviewer:actor}).eq("course_id",course).maybeSingle()
      : db.from("teaching_classes").select("id").eq("teacher_id",actor).limit(1).maybeSingle(),
  ]);
  const canReview=!!data(review);
  const reviewable=tasks.filter(task=>canReview && receiptReview({
    scope:platform?"platform":"class",current:true,status:"submitted",hasQuestion:reviewText(task.title),
    criteria:platform?task.acceptanceCriteria.map(rubric=>({rubric})):task.acceptanceCriteria,resultAvailable:true,
  }).canGrade).map(task=>task.id);
  for(const p of activities.micro){
    const live=activities.paths.find(path=>path.id===(p.draftId??p.id));
    p.available=!!live;
    if(live)p.title=live.title;
  }
  if((await verify(db,actor,course,source))!==unclaimed)throw changed();
  return {...activities,requirements,tasks:tasks.map(question),externalBlocks,reviewable,
    incomplete:excluded.map(item=>item.id),platform,source:source.kind,revision:source.revision};
}
