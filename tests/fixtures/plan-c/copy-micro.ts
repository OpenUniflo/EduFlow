import assert from "node:assert/strict";
import { emptyCourseAuthoringDraft, applyCourseAuthoringDraft } from "../../../src/features/course/authoring/courseAuthoringDraft";
import { prepareCopyPaths, selectCopySteps, attachCopyPaths } from "../../../src/features/course/authoring/copyMicro";
import { editCourseMicro, resumeCourseMicro } from "../../../src/features/course/authoring/microEdits";
import { editPlatformPoint } from "../../../src/features/course/learningPoints/platformReferences";
import { copyReferencedPoint } from "../../../src/features/course/learningPoints/reference";

// Only the disposable session database. Exercise both editors' save transformations
// on the actual HTTP projection, then read the issued steps as the learner.
export async function checkCopyMicro(call, query, base, createMapReading) {
  const {teacher,student,stranger,room}=process.env;
  const node=crypto.randomUUID(), original=crypto.randomUUID(), extra=crypto.randomUUID();
  createMapReading(node,original,true);
  query(`begin;
    insert into public.micro_units(id,path_id,title,position,required,estimated_minutes)
      values('${extra}','${original}','Optional',2,false,1);
    insert into public.micro_steps(id,unit_id,position,kind,title,content) values
      ('${extra}','${extra}',1,'explanation','Extra','Optional'),
      ('${original}-2','${original}',2,'explanation','Second','Required');
    insert into public.micro_learning_paths(id,knowledge_id,scope,title,mode,required,estimated_minutes,status,revision)
      values('${original}-draft','${node}','global','Unpublished','learn',false,1,'draft',1);
    commit;`);
  const {reference}=await call(teacher,"reusable-knowledge",node);
  const request={id:node,copyRevision:reference.revisionId};
  await call(student,"reusable-knowledge",request,undefined,404);
  await call(teacher,"reusable-knowledge",{...request,copyRevision:"old"},undefined,409);
  const read=async()=>JSON.parse(JSON.stringify((await call(teacher,"reusable-knowledge",request)).paths));
  const paths=await read();
  assert.deepEqual(paths.map(p=>p.id),[original]);
  assert.deepEqual(paths[0].units.map(u=>u.steps.map(s=>s.title)),[["Read","Second"],["Extra"]]);
  const issued=new Set<string>();
  for(const scoped of [true,false]) {
    const course=crypto.randomUUID(), copy="draft-"+crypto.randomUUID();
    query(`insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
      values('${course}','Sample copy','','1','${teacher}',${scoped},'draft');
      insert into public.course_curricula(course_id,id,generation_mode) values('${course}','root','manual');`);
    const runtime={...base,course:{id:course,title:"Sample copy"},curriculum:{id:"root",courseId:course}};
    const draft=emptyCourseAuthoringDraft(course);
    draft.addedChapters=[{id:"topic",courseId:course,order:0,title:"Sample",description:""}];
    draft.addedKnowledgeNodeIds=[{nodeId:node,chapterId:"topic"}];
    draft.pointReferences={[node]:reference};
    const save=async(state,expectedRevision)=>call(teacher,"save",null,{
      state,expectedRevision,previewRuntime:applyCourseAuthoringDraft(runtime,state),
      ...(scoped?{classPointVersion:1}:{})},200,course);
    await save(draft,0);
    const fork=scoped ? copyReferencedPoint(draft,node,copy,"")
      : editPlatformPoint(draft,applyCourseAuthoringDraft(runtime,draft),node,"",copy);
    const local=prepareCopyPaths(paths,node,course,copy);
    const [required,optional]=local[0].units;
    const selected=selectCopySteps(local,new Set([optional.steps[0].id,required.steps[1].id]));
    const next=attachCopyPaths(fork,copy,selected);
    const saved=scoped?next:resumeCourseMicro(editCourseMicro(fork,copy,next.microPaths!),[]);
    await save(saved,1);
    const preview=await call(teacher,"preview",null,undefined,200,course);
    assert.equal(preview.canPublishReading,true);
    assert.equal(preview.map.courseMicro[0].pointId,copy);
    await call(teacher,"publish",null,{course,classId:room,students:[student],revision:2,mode:"update",
      taskIds:[],expectedRounds:{},requestId:crypto.randomUUID()},200,course);
    const access=async()=> (await call("second-login","mine")).access.find(a=>a.courseId===course);
    const grant=await access();
    const id=grant.micro[0].id;
    assert.ok(!issued.has(id) && id!==original && id!==local[0].id);
    issued.add(id);
    const catalog=await call(student,"micro");
    const path=catalog.paths.find(p=>p.id===id);
    assert.deepEqual(path.units.map(u=>u.steps.map(s=>s.title)),[["Read"]]);
    assert.equal(path.knowledgeId,copy);
    const step=path.units[0].steps[0];
    assert.notEqual(step.id,original);
    const entry={action:"start",contextCourseId:course,pathId:id,expectedRevision:path.revision};
    await call(stranger,"micro",null,entry,404);
    await call(student,"micro",null,entry);
    await call(student,"micro",null,{...entry,action:"complete-step",unitId:path.units[0].id,
      stepId:step.id,idempotencyKey:crypto.randomUUID()});
    assert.ok((await access()).micro[0].completedAt);
    assert.deepEqual(await read(),paths);
    assert.equal(query(`select count(*) from public.user_micro_path_progress where user_id='${student}' and path_id='${original}'`),"0");
    assert.equal(query(`select count(*) from public.user_knowledge_states where user_id='${student}' and node_id='${node}'`),"0");
    console.log("PASS A42 nonempty source, optional unit and required step removed, completion isolated",scoped?"class":"platform");
  }
}
