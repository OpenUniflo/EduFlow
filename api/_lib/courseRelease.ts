import {editionRelations} from "../../src/features/course/authoring/editionDraft.js";
import {materialReferenceIssues} from "../../src/features/course/classroom/releaseMaterials.js";
import {publicCopyProjection} from "./publicCopy.js";
import {z} from "zod";
import {type DB,data,missing} from "./classStudent.js";
import {ApiError} from "./http.js";
import {planCPreview} from "./planCPreview.js";
import {readClassPrerequisites,readPointBatches} from "./classCourseGraph.js";
import {releaseIssueMessage} from "../../src/features/course/learningPoints/dependencies.js";
import {buildClassTasks,type SavedCourseDraft} from "./classPractice.js";
import {issuedPlatformMicro,readCourseMicroPaths} from "./issuedPlatformMicro.js";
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
import { courseMap, teachingOrder, filterTeachingOrder } from "../../src/features/course/classroom/courseMap.js";
import {allRows} from "./query.js";
import {createHash} from 'node:crypto';

export function templateIssue(task: PracticeTask, definition?: {schemaVersion:string;inputSchema:NonNullable<PracticeTask["inputSchema"]>;outputSchema?:PracticeTask["outputSchema"]}) {
  if (task.mode === "instruction") return;
  if((task.guidance??task.rubric)?.source==="choose" && task.inputSchema)definition={schemaVersion:"2.0",inputSchema:task.inputSchema,outputSchema:task.outputSchema}
  if (definition?.schemaVersion !== "2.0") return {field:"template" as const,reason:"所选工作流不可用，请重新选择"};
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

/** Generate one immutable teaching plan. The publication scope controls
 * rights and scheduling only. All content comes from the persisted draft. */
export async function buildCourseRelease(db: DB, actor: string, courseId: string, audience:"class"|"public"="class",expectedRevision?:number,
  catalog?:{payload:SavedCourseDraft;stamp:string;map:import("../../src/features/course/classroom/courseMap").ClassCourseMap|null}) {
  const course = data(
    await db
      .from("courses")
      .select("id,author_user_id,lifecycle,class_scoped,course_type")
      .eq("id", courseId)
      .maybeSingle(),
  );
  const platform=audience==="public";
  if (!course || (platform ? course.class_scoped || course.course_type!=="standard" ||
      (course.author_user_id && course.author_user_id!==actor) : course.author_user_id!==actor)) throw missing();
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
  if(platform) {
    if(runtime.assignments.some(task=>task.workflowTemplateId?.startsWith("teach:")))
      throw new ApiError(422,"public_template_required","请先为公开课程选择已发布的工作流模板。");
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
  const baseMap=catalog?.map??(!course.class_scoped && course.course_type==="standard" && preview && course.lifecycle==="published"
    ? (await publishedBase(db,courseId,state.baseRevision))?.map : undefined);
  const retained=new Map(baseMap?.chapters.flatMap(ch=>ch.nodes.map(n=>[n.id,n] as const)));
  const sharedEdges=await readClassPrerequisites(db,covered);
  if(preview) assertSharedEdgesIntact(state,sharedEdges);
  const includedEdges=state.addedDependencies.filter(e=>e.relation==="prerequisite" && !state.removedDependencyIds.includes(e.id));
  const local=releaseRelations.safeParse(includedEdges);
  if(!local.success || local.data.some(e=>!e.id || !covered.includes(e.source) || !covered.includes(e.target) || e.source===e.target))
    throw new ApiError(422,"invalid_teaching_order","请检查学习前置的起点、终点及达成条件。");
  const projection = courseMap(
    runtime,
    facts,
    notes,
    state.knowledgeOrder,
    editionRelations(baseMap,state,[...sharedEdges.map(e=>({id:e.id,source:e.source_node_id,target:e.target_node_id,strength:e.prerequisite_strength,reason:e.reason})),...local.data.map(e=>({...e,id:e.id!}))]),state.materialVersions,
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
    if((task.guidance??task.rubric)?.source==="choose"){
      const issue=templateIssue(task)
      if(issue)source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...issue})
      else source.tasks.push(task)
      continue
    }
    if(task.workflowTemplateId.startsWith("teach:")){
      const starter=await ownPack(db,actor,task.workflowTemplateId);
      const def=starter.root.definition;
      const issue=templateIssue({...task,outputSchema:def.outputSchema},def);
      const mismatch=task.cases.find(c=>c.expected!==undefined&&!validateSchemaValue({...def.outputSchema,required:[]},c.expected).valid);
      if(issue||mismatch)source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...(issue??{field:"cases" as const,reason:"请核对「"+mismatch?.name+"」的预期输出"})});
      else source.tasks.push({...task,starter,inputSchema:def.inputSchema,outputSchema:def.outputSchema});
      continue;
    }
    const tpl = data(await db.from("workflow_templates")
      .select("id,definition,editor_document,dependency_manifest").eq("id",task.workflowTemplateId).maybeSingle());
    const issue = templateIssue(task,tpl?.definition);
    if (issue) {
      source.excluded.push({id:task.id,title:task.title,node:task.practicePointId ?? task.knowledge[0].id,...issue});
      continue;
    }
    if (!tpl) continue;
    task.inputSchema = tpl.definition.inputSchema;
    if((task.guidance??task.rubric))task.outputSchema=tpl.definition.outputSchema;
    source.tasks.push(task);
    const pack = await loadTemplatePackage(db, tpl);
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
  const courseMicro = platform ? (state.microPathsEdited ? state.microPaths??[] : await readCourseMicroPaths(db,course.id))
    .filter(p=>p.mode==="learn" && p.status!=="archived" && covered.includes(p.knowledgeId) &&
      p.units.some(u=>u.required && u.steps.length))
    .map(p=>({id:p.id,revision:p.revision??1,required:p.required,pointId:p.knowledgeId,draftId:p.id}))
    : preview ? await issuedPlatformMicro(db,course,map,state) : [];
  if(courseMicro.length) map.courseMicro=courseMicro;
  const references = preview ? map.chapters.flatMap(ch => ch.nodes
    .filter(n => n.revisionId).map(n => n.id)) : [];
  const paths = await readPointBatches(references,batch=>allRows(db.from("micro_learning_paths")
    .select("id,knowledge_id,required,micro_units!inner(id,micro_steps!inner(id))")
    .eq("scope","global").is("course_id",null).eq("mode","learn").eq("status","published")
    .eq("micro_units.required",true).in("knowledge_id",batch).order("id"),
    "Check published learning steps"));
  const withBase = new Set(paths.filter(p=>p.required).map(p=>String(p.knowledge_id)));
  for (const chapter of map.chapters) for (const point of chapter.nodes) {
    if (withBase.has(point.id)) point.requiredBaseMicro=true;
  }
  const content = preview ? releaseContent(map,new Set([...paths.map(path=>String(path.knowledge_id)),...courseMicro.map(path=>path.pointId)]))
    : {canPublishReading:false,emptyPoints:[]};
  // Only unplaced draft work can be left out. A broken placed task must not
  // disappear when the projection filters unavailable tasks from the map.
  const assigned=new Set(runtime.assignmentCoverages.map(link=>link.assignmentId));
  for(const task of runtime.assignments)if(task.pointPlacement)assigned.add(task.id);
  const blocked=source.excluded.filter(t=>assigned.has(t.id));
  const issues=preview ? [
    ...blocked.map(t=>"task:"+t.id),...materialReferenceIssues(runtime),...releaseIssues(map,source.tasks),
  ] : [];
  if(platform && blocked.length)
    throw new ApiError(422,"invalid_course_resources",releaseIssueMessage(issues,blocked)!,{issues});
  const projectionTasks=platform ? platformTasks(runtime,{map,issues}) : undefined;
  if(platform && (source.excluded.length || content.emptyPoints.length || !map.chapters.some(c=>c.nodes.length)))
    throw new ApiError(422,"invalid_course_resources",source.excluded[0]?.reason ?? "请为学习点补充正文、小练习或可发布的实践。");
  const digest=createHash("sha256").update(stableJson({audience,courseId,revision:row.revision,
    map,tasks:source.tasks,paths,materials:runtime.materials,state,stamp:catalog?.stamp,publicCopy:publicCopy?.aliases})).digest("hex");
  return { ...source, ...content,publicCopy, ...(preview ? {issues,digest} : {}),projectionTasks, ...(open?{openChapters:map.chapters.map(c=>c.title)}:{}), drafts:source.excluded.map(item=>item.title), map, revision: row.revision };
}
