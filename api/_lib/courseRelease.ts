import {curriculumOrderErrors} from "../../src/features/course/curriculum/curriculumOrdering.js";
import {arrangedPracticeIds} from "../../src/features/course/authoring/editionPractice.js";
import {namedCourseAuthor} from "./courseAuthoringScope.js";
import {requireDraftFormat} from "./courseDraftWrite.js";
import {editionRelations} from "../../src/features/course/authoring/editionDraft.js";
import {materialReferenceIssues} from "../../src/features/course/classroom/releaseMaterials.js";
import {publicCopyProjection} from "./publicCopy.js";
import {z} from "zod";
import {type DB,data,missing} from "./classStudent.js";
import {ApiError} from "./http.js";
import {planCPreview} from "./planCPreview.js";
import {readClassPrerequisites,readPointBatches} from "./classCourseGraph.js";
import {hasPracticeBasis} from "../../src/features/course/classroom/issuedPractice.js";
import {allRows} from "./query.js";
import {releaseIssueMessage} from "../../src/features/course/learningPoints/dependencies.js";
import {buildClassTasks,type SavedCourseDraft} from "./classPractice.js";
import {classPublicationMap,issuedPlatformMicro,platformMicroForRelease,referenceMicroForRelease} from "./issuedPlatformMicro.js";
import {assertPublicPoints,assertSharedEdgesIntact,publishedBase,resolveReferences} from "./courseReferences.js";
import {caseSchema} from "../../src/features/workflow/domain/v2/files.js";
import type {PracticeTask} from "../../src/features/course/classroom/model.js";
import {draftCriterionIssues,missingCriterion,platformTasks,releaseRelations} from "./platformTasks.js";
import {stableJson} from "../../src/features/course/classroom/assessment.js";
import { chapterScope } from "../../src/features/course/classroom/chapterScope.js";
import { releaseContent, releaseIssues } from "../../src/features/course/classroom/courseRelease.js";
import {teachingPack,type TeachingPack} from '../../src/features/workflow/domain/v2/teachingPack.js';
import {workflowSecretProjection} from './workflowV2Protocol.js';
import { loadTemplatePackage } from "./workflowTemplatePackage.js";
import { createEditorV2 } from "../../src/features/workflow/domain/v2/factory.js";
import { schemaDiagnostics,validateSchemaValue } from "../../src/features/workflow/domain/v2/validation.js";
import type {
  WorkflowDefinitionV2,
  WorkflowDocumentV2,
} from "../../src/features/workflow/domain/v2/types.js";
import { courseMapSnapshot, orderedCourseMap, teachingOrder, filterTeachingOrder, visiblePracticeLinks } from "../../src/features/course/classroom/courseMap.js";
import {createHash} from 'node:crypto';

const missingTemplate={field:"template" as const,reason:"所选工作流不可用，请重新选择"};
export function templateIssue(task: PracticeTask, definition?: {schemaVersion:string;inputSchema:NonNullable<PracticeTask["inputSchema"]>;outputSchema?:PracticeTask["outputSchema"]}) {
  if (task.mode === "instruction") return;
  if(!definition && (task.guidance??task.rubric)?.source==="choose" && task.inputSchema)definition={schemaVersion:"2.0",inputSchema:task.inputSchema,outputSchema:task.outputSchema}
  if (definition?.schemaVersion !== "2.0" || !definition.inputSchema) return missingTemplate;
  if((task.guidance??task.rubric) && (schemaDiagnostics(definition.inputSchema).length||task.outputSchema&&schemaDiagnostics(task.outputSchema).length))return {field:"template" as const,reason:"请检查任务输入及输出结构"}
  if(task.submissionMode==="results" && (!definition.outputSchema || schemaDiagnostics(definition.outputSchema).length ||
    stableJson(task.outputSchema)!==stableJson(definition.outputSchema)))
    return {field:"output" as const,reason:"结果字段与当前工作流的输出结构不一致，请重新核对案例和交付要求。"};
  const invalid = task.cases.find(c => !validateSchemaValue(caseSchema(definition.inputSchema,c.input),c.input).valid);
  return invalid ? {field:"cases" as const,reason:"请补全「"+invalid.name+"」的案例输入"} : undefined;
}
export function safePack(input:unknown){
  try {
    const raw=input as TeachingPack;
    if(!Array.isArray(raw.children)||raw.children.length>32)throw Error();
    const doc=teachingPack(raw);
    const serialized=JSON.stringify(doc);
    if(Buffer.byteLength(serialized)>524288||JSON.stringify(workflowSecretProjection(doc))!==serialized||
      /"(?:password|authorization|headers|cookie|credentials|connections|runs|secrets|environmentVariables|apiKey)"\s*:/i.test(serialized))throw Error();
    return doc;
  } catch {throw new ApiError(422,"invalid_teaching_version","请检查工作流结构、子流程及私密配置，教学版本不能超过 512 KB。")}
}
export async function ownPack(db:DB,actor:string,id:string){
  const row=data(await db.from("teaching_workflow_versions").select("document").eq("owner_user_id",actor).eq("id",z.uuid().parse(id.slice(6))).maybeSingle());
  if(!row)throw missing();
  return safePack(row.document);
}

/** Preserve all placements of a single assignment. Unknown associations must
 * not vanish when an unplaced editor task is omitted from an edition. */
function practiceScope(runtime:SavedCourseDraft["previewRuntime"]){
  const {assignments,assignmentCoverages,assignmentDependencies}=runtime;
  if(!Array.isArray(assignments)||!Array.isArray(assignmentCoverages)||!Array.isArray(assignmentDependencies))
    throw new ApiError(422,"invalid_task_settings","请核对课程中的任务、关联位置和前置关系。");
  const ids=new Set<string>();
  for(const task of assignments){
    if(!task || typeof task.id!=="string" || !task.id.trim() || ids.has(task.id) || task.courseId!==runtime.course.id)
      throw new ApiError(422,"invalid_task_settings","任务标识重复或与本课不匹配，请检查课程任务。");
    ids.add(task.id);
  }
  for(const link of assignmentCoverages){
    if(!link || !ids.has(link.assignmentId))
      throw new ApiError(422,"invalid_task_settings","找不到学习点关联的任务，请核对任务位置。");
  }
  for(const edge of assignmentDependencies){
    if(!edge || !ids.has(edge.sourceAssignmentId) || !ids.has(edge.targetAssignmentId))
      throw new ApiError(422,"invalid_task_settings","任务前置关系不完整，请核对来源和目标任务。");
  }
  const assigned=arrangedPracticeIds(runtime);
  return {assigned,pending:assignments.filter(task=>!assigned.has(task.id))};
}

/** Generate one immutable teaching plan. The publication scope controls
 * rights and scheduling only. All content comes from the persisted draft. */
export async function buildCourseRelease(...args:Parameters<typeof prepareCourseRelease>) {
  return (await prepareCourseRelease(...args)).publication;
}

// Only the author preview needs the verified path bindings and original
// drafts. Never spread those records into the publish response.
export async function prepareCourseRelease(db: DB, actor: string, courseId: string, audience:"class"|"public"="class",expectedRevision?:number,
  catalog?:{payload:SavedCourseDraft;stamp:string;map:import("../../src/features/course/classroom/courseMap").ClassCourseMap|null}) {
  const platform=audience==="public";
  const course = platform ? data(
    await db
      .from("courses")
      .select("id,author_user_id,lifecycle,class_scoped,course_type")
      .eq("id", courseId)
      .maybeSingle(),
  ) : await namedCourseAuthor(db,actor,courseId);
  if (!course || (platform && (course.class_scoped || course.course_type!=="standard" ||
      (course.author_user_id && course.author_user_id!==actor)))) throw missing();
  if (planCPreview() && course.lifecycle==="archived")
    throw new ApiError(409,"course_archived","课程已归档，请先恢复为草稿后再发布。");
  const row = catalog ? {author_user_id:actor,revision:0,payload:catalog.payload} : data(
    await db
      .from("course_authoring_drafts")
      .select("author_user_id,revision,payload")
      .eq("course_id", courseId)
      .maybeSingle(),
  );
  if (!row || row.author_user_id !== actor)
    throw new ApiError(422, "save_course_first", "请先保存自己的课程草稿。");
  if(expectedRevision!==undefined && row.revision!==expectedRevision)
    throw new ApiError(409,"authoring_draft_conflict","草稿已更新，请重新预览。");
  requireDraftFormat(row.payload);
  const publicCopy=platform ? publicCopyProjection(row.payload,row.revision) : undefined;
  const { previewRuntime: runtime, state } = (publicCopy?.payload??row.payload) as SavedCourseDraft;
  if (!planCPreview() && (row.payload.classPointVersion===1 || state.openChapterIds!==undefined))
    throw new ApiError(409,"preview_draft","此草稿包含预览版学习点，请在预览版中核对发布范围。");
  const covered = [
    ...new Set(runtime.curriculumCoverages.map((c) => c.nodeId)),
  ];
  const candidates = state.addedKnowledgeCandidates.filter(
    (n) => covered.includes(n.id) && (platform || n.id.startsWith("draft-")),
  );
  const preview = planCPreview();
  if (preview && curriculumOrderErrors(runtime).length)
    throw new ApiError(422,"invalid_positions","请使用非负整数排序。章节序号和课时序号各自在全课内不能重复，同一课时内的学习点序号不能重复。");
  const {assigned,pending}=practiceScope(runtime);
  if(platform) {
    const privateTask=runtime.assignments.find(task=>assigned.has(task.id) && task.mode==="workflow" &&
      typeof task.workflowTemplateId==="string" && task.workflowTemplateId.startsWith("teach:"));
    if(privateTask)
      throw new ApiError(422,"public_template_required","请先为任务“"+(privateTask.title||privateTask.id)+"”选择已发布的工作流模板。",
        {taskId:privateTask.id,field:"template"});
    if(state.openChapterIds!==undefined || candidates.length!==state.addedKnowledgeCandidates.length)
      throw new ApiError(422,"invalid_positions","请核对课程范围和学习点所在章节。");
    await assertPublicPoints(db,[...covered,...runtime.assignmentCoverages.map(link=>link.nodeId),
      ...runtime.materialKnowledgeCoverages.map(link=>link.nodeId),
      ...(state.microPathsEdited ? state.microPaths??[] : []).map(path=>path.knowledgeId)],candidates.map(c=>c.id));
  }
  const sharedIds = covered.filter(id => !candidates.some(n => n.id === id));
  if (preview && sharedIds.some(id => !state.pointReferences?.[id]))
    throw new ApiError(409,"reference_review_required","请先在课程中核对旧版学习点来源，再发布。");
  const { nodes, notes } = preview
    ? await resolveReferences(db, actor, audience, state, sharedIds, state)
    : {
        nodes: await readPointBatches(covered, async batch => data(await db.from("knowledge_nodes")
          .select("id,title,description,current_revision_id").eq("status","active").eq("scope","global")
          .in("id",batch)) ?? []),
        notes: state.learningNotes,
      };
  const facts = new Map(
    [...candidates, ...nodes].map((n) => [
      n.id,
      { title: n.title, description: n.description },
    ]),
  );
  const source = buildClassTasks(
    runtime,
    new Map([...facts].map(([id, n]) => [id, n.title])),state.materialVersions,
    preview ? new Set(facts.keys()) : undefined, preview, platform,
  );
  const baseMap=catalog?catalog.map:(!course.class_scoped && course.course_type==="standard" && preview
    ? (await publishedBase(db,courseId,state.baseRevision,course.lifecycle==="draft"?actor:undefined))?.map : undefined);
  const retained=new Map(baseMap?.chapters.flatMap(ch=>ch.nodes.map(n=>[n.id,n] as const)));
  if(preview && pending.length){
    const prior=new Set(baseMap?.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.map(t=>t.id))));
    const held=new Map(state.assignments?.map(t=>[t.id,t]));
    for(const task of pending){
      const conflict=held.get(task.id)?.pointPlacement!==undefined ||
        state.assignmentCoverages?.some(link=>link.assignmentId===task.id);
      // An absent link in a submitted runtime alone does not prove that the
      // author removed a previous placement. Require the saved editor change.
      if(conflict || (prior.has(task.id) && (!held.has(task.id) || !state.assignmentCoverages)))
        throw new ApiError(422,"practice_position_changed","请核对任务“"+task.title+"”的原位置，再确认是否解除关联。",
          {taskId:task.id,field:"knowledge"});
    }
    if(platform && (catalog || row.payload.platformPointVersion!==1 || !course.author_user_id))
      throw new ApiError(422,"unplaced_practice","请先核对未安排任务的原作者和课程位置。");
  }
  const sharedEdges=await readClassPrerequisites(db,covered);
  if(preview) assertSharedEdgesIntact(state,sharedEdges);
  const includedEdges=state.addedDependencies.filter(e=>e.relation==="prerequisite" && !state.removedDependencyIds.includes(e.id));
  const local=releaseRelations.safeParse(includedEdges);
  if(!local.success || local.data.some(e=>!e.id || !covered.includes(e.source) || !covered.includes(e.target) || e.source===e.target))
    throw new ApiError(422,"invalid_teaching_order","请检查学习前置的起点、终点及达成条件。");
  const projection = courseMapSnapshot(
    runtime,
    facts,
    notes,
    state.knowledgeOrder,
    editionRelations(baseMap,state,[...sharedEdges.map(e=>({id:e.id,source:e.source_node_id,target:e.target_node_id,strength:e.prerequisite_strength,reason:e.reason})),...local.data.map(e=>({...e,id:e.id!}))]),state.materialVersions,state.practiceLinks,
  );
  const open=preview && state.openChapterIds!==undefined ? z.array(z.string().trim().min(1).max(180)).parse(state.openChapterIds) : undefined;
  if(open) projection.teaching=teachingOrder(runtime);
  const {map,tasks:inScope,valid}=chapterScope(projection,open);
  if(open && !valid)
    throw new ApiError(422,"invalid_chapter_scope","请核对开放章节，确保包含必修前置学习点和同一任务关联的所有学习点。");
  const candidatesForRelease = open ? source.tasks.filter(t=>inScope.has(t.id)) : source.tasks;
  const pendingCriteria=draftCriterionIssues(state,runtime);
  if(open) source.excluded=source.excluded.filter(t=>inScope.has(t.id));
  source.tasks = [];
  for (const task of candidatesForRelease) {
    if(pendingCriteria.has(task.id)){
      source.excluded.push({id:task.id,title:task.title,node:task.practicePointId??task.knowledge[0].id,
        field:"completion",reason:missingCriterion});
      continue;
    }
    if (task.mode === "instruction") { source.tasks.push(task); continue; }
    if(!platform && (task.guidance??task.rubric)?.source==="choose"){
      const issue=templateIssue(task)
      if(issue)source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...issue})
      else source.tasks.push(task)
      continue
    }
    const omitTemplate=()=>source.excluded.push({id:task.id,title:task.title,
      node:task.practicePointId ?? task.knowledge[0].id,...missingTemplate});
    if(task.workflowTemplateId.startsWith("teach:")){
      if(!z.uuid().safeParse(task.workflowTemplateId.slice(6)).success){omitTemplate();continue;}
      let starter:TeachingPack;
      try {starter=await ownPack(db,actor,task.workflowTemplateId);}
      catch(error){
        if(!(error instanceof ApiError) || (error.status!==404 && error.code!=="invalid_teaching_version"))throw error;
        omitTemplate();continue;
      }
      const def=starter.root.definition;
      const issue=templateIssue(task,def);
      const mismatch=task.cases.find(c=>c.expected!==undefined&&!validateSchemaValue({...def.outputSchema,required:[]},c.expected).valid);
      if(issue||mismatch)source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...(issue??{field:"cases" as const,reason:"请核对「"+mismatch?.name+"」的预期输出"})});
      else source.tasks.push({...task,starter,inputSchema:def.inputSchema,outputSchema:def.outputSchema});
      continue;
    }
    const tpl = data(await db.from("workflow_templates")
      .select("id,definition,editor_document,dependency_manifest").eq("id",task.workflowTemplateId).maybeSingle());
    if(!tpl?.definition){omitTemplate();continue;}
    const issue=templateIssue(task,tpl.definition);
    if (issue) {
      source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...issue});
      continue;
    }
    let pack:Awaited<ReturnType<typeof loadTemplatePackage>>;
    try {pack=await loadTemplatePackage(db,tpl);}
    catch(error){
      if(!(error instanceof ApiError) || error.code!=="INVALID_TEMPLATE_PACKAGE")throw error;
      omitTemplate();continue;
    }
    task.inputSchema = tpl.definition.inputSchema;
    task.outputSchema=tpl.definition.outputSchema;
    source.tasks.push(task);
    function doc(
      definition: WorkflowDefinitionV2,
      editor: WorkflowDocumentV2["editor"] | undefined,
    ) {
      return {
        definition,
        editor: editor?.nodes ? editor : createEditorV2(definition),
      };
    }
    task.starter = {
      root: doc(tpl.definition, tpl.editor_document),
      children:
        pack?.children.map((c) =>
          doc(
            {
              ...c.definition,
              workflowId: c.id,
              revision: c.revision,
            } as WorkflowDefinitionV2,
            c.editor as WorkflowDocumentV2["editor"],
          ),
        ) ?? [],
    };
  }
  const included = new Set(source.tasks.map((t) => t.id));
  if(preview) map.teaching=filterTeachingOrder(map.teaching??teachingOrder(runtime),included);
  for(const ch of map.chapters)ch.nodes=ch.nodes.map(node=>visiblePracticeLinks(node,included));
  for (const ch of map.chapters)
    for (const n of ch.nodes) {
      n.tasks = n.tasks.filter((t) => included.has(t.id));
      const frozen=retained.get(n.id);
      if (preview && state.requiredReadings?.includes(n.id) && !frozen?.readingRequired) {
        if (!candidates.some(c=>c.id===n.id) || !n.content.trim())
          throw new ApiError(422,"invalid_reading","必读正文必须是当前课程自建学习点的非空内容。");
        const seconds=state.readingSeconds?.[n.id]??0;
        if(!Number.isSafeInteger(seconds) || seconds<0 || seconds>86400)
          throw new ApiError(422,"invalid_duration","最低阅读时长须为 0 至 86400 之间的整数秒。");
        if(seconds) n.minimumReadingSeconds=seconds;
        n.readingRequired=true;
      }

      if(frozen?.readingRequired){
        n.readingRequired=true;
        n.minimumReadingSeconds=frozen.minimumReadingSeconds;
      }
      if(state.pointReferences?.[n.id]?.supplement)n.supplement=state.pointReferences[n.id].supplement;
      const shared = nodes.find(row=>row.id===n.id);
      if (preview && shared) n.revisionId = state.pointReferences?.[n.id]?.revisionId ?? shared.current_revision_id;
    }
  const courseMicro = platform ? await platformMicroForRelease(db,courseId,map,state)
    : preview ? await issuedPlatformMicro(db,course,map,state) : [];
  if(courseMicro.length) map.courseMicro=courseMicro;
  const checkSupplements=preview && !platform && !course.class_scoped && course.course_type==="standard";
  const bindings=preview?await referenceMicroForRelease(db,actor,courseId,row.revision,audience,map,checkSupplements):[];
  const paths=bindings.filter(row=>row.path_id!==null);
  const withBase = new Set(paths.filter(p=>p.required).map(p=>String(p.knowledge_id)));
  for (const chapter of map.chapters) for (const point of chapter.nodes) {
    if (withBase.has(point.id)) point.requiredBaseMicro=true;
  }
  const issuedMap=checkSupplements ? await classPublicationMap(db,courseId,row.revision,map) : undefined;
  const activities=new Set([...paths.map(path=>String(path.knowledge_id)),...courseMicro.map(path=>path.pointId)]);
  const content = preview ? releaseContent(map,activities)
    : {canPublishReading:false,emptyPoints:[]};
  // Check only assessment coverage in the proposed edition. A required Learn
  // path can establish an acquired fact on the platform. Issued classes also
  // accept their own executable activities and class-authored practice points.
  const learnable=new Set([...withBase,...courseMicro.filter(path=>path.required).map(path=>path.pointId)]);
  if(preview){
    const authored=new Set([...candidates.map(n=>n.id),...nodes.filter(n=>"authored" in n && n.authored===true).map(n=>n.id)]);
    const assessed=new Set(source.tasks.flatMap(task=>task.knowledge.map(point=>point.id)));
    if(!platform)for(const id of assessed){
      if(hasPracticeBasis(authored.has(id),activities.has(id),learnable.has(id)))learnable.add(id);
    }
    // A frozen edition may have no path even when the same public point is
    // independently learnable. Do not import today's path into that edition.
    const outside=[...assessed].filter(id=>!learnable.has(id) && !authored.has(id));
    const external=await readPointBatches(outside,batch=>allRows(db.from("micro_learning_paths")
      .select("id,knowledge_id,micro_units(required,micro_steps(id))").in("knowledge_id",batch)
      .eq("scope","global").is("course_id",null).eq("class_edition",false).eq("mode","learn")
      .eq("required",true).eq("status","published").order("id"),"Check public practice prerequisites"));
    for(const row of external){
      const units=(row.micro_units as {required:boolean;micro_steps:{id:string}[]}[]).filter(unit=>unit.required);
      if(units.length && units.every(unit=>unit.micro_steps.length))learnable.add(String(row.knowledge_id));
    }
  }
  // Only unplaced draft work can be left out. A broken placed task must not
  // disappear when the projection filters unavailable tasks from the map.
  const blocked=source.excluded.filter(t=>assigned.has(t.id));
  const issues=preview ? [
    ...blocked.map(t=>"task:"+t.id),...materialReferenceIssues(runtime),...releaseIssues(map,source.tasks,learnable),
  ] : [];
  if(platform && blocked.length)
    throw new ApiError(422,"invalid_course_resources",releaseIssueMessage(issues,blocked)!,{issues,taskId:blocked[0].id,field:blocked[0].field});
  const projectionTasks=platform ? platformTasks({
    ...runtime,assignments:runtime.assignments.filter(t=>assigned.has(t.id)),
    assignmentDependencies:runtime.assignmentDependencies.filter(e=>assigned.has(e.sourceAssignmentId) && assigned.has(e.targetAssignmentId)),
  },{tasks:source.tasks,issues}) : undefined;
  if(platform && (content.emptyPoints.length || !map.chapters.some(c=>c.nodes.length)))
    throw new ApiError(422,"invalid_course_resources","请为学习点补充正文、小练习或可发布的实践。");
  const digest=createHash("sha256").update(stableJson({audience,courseId,revision:row.revision,
    map,tasks:source.tasks,bindings,materials:runtime.materials,state,stamp:catalog?.stamp,publicCopy:publicCopy?.aliases})).digest("hex");
  const publication={ ...source, ...content,publicCopy, ...(preview ? {issues,digest} : {}),projectionTasks,
    ...(open?{openChapters:map.chapters.map(c=>c.title)}:{}), drafts:source.excluded.map(item=>item.title),
    issuedMap:issuedMap??map, map:orderedCourseMap(map,runtime.assignments), revision:row.revision };
  return {publication,bindings,state};
}
