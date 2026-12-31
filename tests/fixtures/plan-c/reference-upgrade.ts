import {assertSameMaterials} from "./assert-materials";
import { classroomArchiveCourses, classroomPointEntries } from "../../../src/features/archive/model/classroomCourses";
import { groupStudentDeliveries } from "../../../src/features/course/classroom/courseCatalog";
import assert from "node:assert/strict";
import { applyCourseAuthoringDraft, emptyCourseAuthoringDraft, saveArticleDraft, type CourseAuthoringDraftState } from "../../../src/features/course/authoring/courseAuthoringDraft";
import { copyReferencedPoint, referenceBody, upgradePinnedReference } from "../../../src/features/course/learningPoints/reference";

// A33/A45. Run only inside the disposable session harness. Change the source between
// editions while retaining the same two task identifiers and the same article.
export async function checkReferenceUpgrade(call, query, base) {
  const { teacher, student, other, stranger } = process.env;
  const course = crypto.randomUUID(), source = crypto.randomUUID(), copy = "draft-" + crypto.randomUUID();
  const rooms = Array.from({length:3}, () => crypto.randomUUID());
  const runtime = {...base, course:{id:course,title:"Upgrade"}, curriculum:{id:"test",courseId:course}};
  query(`begin;
    insert into public.teaching_classes(id,teacher_id,name) values
      ${rooms.map((id,i) => `('${id}','${teacher}','Upgrade ${i}')`).join(",")};
    insert into public.teaching_class_members(class_id,student_id) values
      ${rooms.map(id => `('${id}','${student}')`).join(",")};
    insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
      values('${course}','Upgrade','','1','${teacher}',true,'draft');
    insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
      values('${source}','Original','First','conceptual','[]','global','[]','${source}:1','active');
    insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
      values('${source}:1','${source}',1,'Original','First','conceptual','[]','${other}','Sample');
    commit;`);
  const draft = emptyCourseAuthoringDraft(course);
  draft.addedChapters = [{id:"open",courseId:course,order:0,title:"Open",description:""}];
  draft.addedKnowledgeNodeIds = [{nodeId:source,chapterId:"open"}];
  draft.pointReferences = {[source]:{revisionId:source+":1",title:"Original",description:"First",supplement:"Extra"}};
  const ids = ["produce","combine"];
  draft.assignments = ids.map((id,order) => ({
    id,courseId:course,order,title:id,mode:"instruction",description:"Answer",
    requirements:[],expectedOutput:"Text",acceptanceCriteria:["Complete"],pointPlacement:{nodeId:source,required:true},
    outputContract:order
      ? {outputs:[],references:[{input:"answer",taskId:"produce",outputId:"note",required:true}]}
      : {outputs:[{id:"note",name:"Note",field:"answer",type:"text"}],references:[]},
  }));
  const original = saveArticleDraft(draft,runtime,{nodeId:source,title:"Reading",body:"Sample article"});
  async function save(state:CourseAuthoringDraftState, expectedRevision:number) {
    await call(teacher,"save",null,{state,expectedRevision,classPointVersion:1,
      previewRuntime:applyCourseAuthoringDraft(runtime,state)},200,course);
  }
  async function issue(revision:number, index:number, expected=200) {
    await call(teacher,"publish",null,{course,revision,classId:rooms[index],students:[student],
      mode:"update",taskIds:ids,expectedRounds:{produce:null,combine:null},requestId:crypto.randomUUID()},expected,course);
  }
  async function edition(index:number) {
    const catalog = await call("second-login","mine");
    const tasks = catalog.deliveries.filter(d=>d.classId===rooms[index]);
    assert.equal(tasks.length,2);
    const [from,to] = await Promise.all(ids.map(id=>call(student,"delivery",tasks.find(d=>d.taskId===id).id)));
    const point = (await call(student,"course-map",from.id)).map.chapters[0].nodes[0];
    return {point,from,to};
  }
  await save(original,0);
  await issue(1,0);
  const first = await edition(0);
  assert.equal(first.point.content,"First\n\nExtra");
  assert.equal(first.point.materials.length,1);
  assert.deepEqual(first.to.outputSources,[{id:"produce",title:"produce",deliveryId:first.from.id}]);
  assert.equal(first.from.task.outputContract.outputs[0].id,"note");
  assert.equal(first.to.task.outputContract.references[0].input,"answer");
  for(const item of [first.from,first.to]) await call(student,"start",item.id,{releaseId:item.releaseId});
  const saved = await call(student,"save-output",first.from.id,{releaseId:first.from.releaseId,
    outputId:"note",confirmed:true,requestId:crypto.randomUUID(),
    body:{type:"text",value:"Earlier",generatedAt:new Date().toISOString()}});
  const consume={releaseId:first.to.releaseId,requestId:crypto.randomUUID(),inputs:{answer:saved.id},
    artifact:{version:2,response:{kind:"answer",text:"Earlier result"}}};
  const flag=process.env.EDUFLOW_PLAN_C_PREVIEW;
  try{
    delete process.env.EDUFLOW_PLAN_C_PREVIEW;
    assert.equal((await call(student,"submit",first.to.id,consume,409)).error.code,"output_disabled");
  }finally{process.env.EDUFLOW_PLAN_C_PREVIEW=flag;}
  await call(student,"submit",first.to.id,{...consume,artifact:{version:2,response:{kind:"answer",text:"Different"}}},409);
  const receipt = await call(student,"submit",first.to.id,{releaseId:first.to.releaseId,
    requestId:crypto.randomUUID(),inputs:{answer:saved.id},artifact:{version:2,response:{kind:"answer",text:"Earlier result"}}});
  const history = await call(student,"own-submission",receipt.id);
  assert.equal(history.inputs[0].body.value,"Earlier");
  try{
    delete process.env.EDUFLOW_PLAN_C_PREVIEW;
    assert.equal((await call(student,"own-submission",receipt.id)).inputs[0].body.value,"Earlier");
  }finally{process.env.EDUFLOW_PLAN_C_PREVIEW=flag;}
  console.log("PASS A73 disabled output writes, incompatible submitted value and preserved prior history");

  query(`begin;
    insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
      values('${source}:2','${source}',2,'Original','Second','conceptual','[]','${other}','Change');
    update public.knowledge_nodes set current_revision_id='${source}:2',description='Second' where id='${source}';
    commit;`);
  const tampered = structuredClone(original);
  tampered.pointReferences![source].description = "Changed under same revision";
  await call(teacher,"save",null,{state:tampered,expectedRevision:1,classPointVersion:1,
    previewRuntime:applyCourseAuthoringDraft(runtime,tampered)},409,course);
  const preview = await call(teacher,"preview",null,undefined,200,course);
  assert.equal(preview.map.chapters[0].nodes[0].content,first.point.content);
  const withoutExtra = structuredClone(original);
  withoutExtra.pointReferences![source].supplement = "";
  await save(withoutExtra,1);
  const stripped = await call(teacher,"preview",null,undefined,200,course);
  assert.equal(stripped.map.chapters[0].nodes[0].content,"First");
  assert.equal((await edition(0)).point.content,"First\n\nExtra");
  assert.equal(query(`select description from public.knowledge_node_revisions where id='${source}:1'`),"First");
  const next = upgradePinnedReference(original,source,{revisionId:source+":2",title:"Original",description:"Second",supplement:""});
  await save(next,2);
  // Only the source author retains access between selection and publication.
  query(`update public.knowledge_nodes set scope='user',owner_id='${other}' where id='${source}'`);
  await call(teacher,"save",null,{state:next,expectedRevision:3,classPointVersion:1,
    previewRuntime:applyCourseAuthoringDraft(runtime,next)},409,course);
  const denied = await call(teacher,"preview",null,undefined,409,course);
  assert.equal(denied.error.code,"reference_changed");
  await issue(3,1,409);
  assert.deepEqual(await call("second-login","own-submission",receipt.id),history);
  const refused = await call(student,"mine");
  assert.ok(!refused.access.some(a=>a.classId===rooms[1]));
  assert.ok(!refused.deliveries.some(d=>d.classId===rooms[1]));
  query(`update public.knowledge_nodes set scope='global',owner_id=null where id='${source}'`);
  await issue(3,1);
  const upgraded = await edition(1);
  assert.equal(upgraded.point.content,"Second\n\nExtra");
  assert.equal(upgraded.point.revisionId,source+":2");
  await call(student,"outputs",{id:upgraded.to.id,releaseId:upgraded.to.releaseId,snapshot:saved.id},undefined,404);
  console.log("PASS A33 revoked source blocks save, preview and issue without losing older receipts");
  const fork = copyReferencedPoint(next,source,copy,referenceBody(next.pointReferences[source]).replace("Second","Edited"));
  // A27. The same global point has a current body and two authorized course
  // versions. Resolve the actual map links, not a hand-picked delivery ID.
  const catalog=await call("second-login","mine");
  const courses=classroomArchiveCourses(groupStudentDeliveries(catalog.deliveries,catalog.access),catalog.counts);
  const links=classroomPointEntries([],courses,catalog.counts,source);
  const address=(entry:typeof links[number])=>new URL(entry.path,"https://example.invalid");
  const entries=links.filter(entry=>!address(entry).searchParams.has("station"));
  const actions=links.map(address).filter(url=>url.searchParams.has("station"));
  assert.equal(actions.length,2);
  assert.equal(entries.length,2);
  assert.equal((await call(teacher,"reusable-knowledge",source)).reference.revisionId,source+":2");
  for(const [index,version] of [1,3].entries()) {
    const next=catalog.counts.find(c=>c.classId===rooms[index] && c.courseId===course && c.revision===version)?.points?.nextPractice;
    assert.ok(next?.accessId && next.roundId);
    assert.equal(next.taskId,ids[0]);
    assert.equal(next.deliveryId,(index===0?first:upgraded).from.id);
    assert.equal(next.pointId,source);
    const action=actions.find(url=>url.pathname==="/classwork/"+next.accessId+"/course");
    assert.ok(action);
    for(const [key,expected] of Object.entries({point:source,station:"assignment:"+next.taskId,task:next.deliveryId,
      nextRound:next.roundId,edition:String(version)})) assert.deepEqual(action.searchParams.getAll(key),[expected]);
    const entry=entries.find(e=>e.label.includes("Upgrade "+index+" · v"+version+" · "));
    assert.ok(entry);
    const url=new URL(entry.path,"https://example.invalid");
    assert.equal(url.searchParams.get("point"),source);
    const id=url.pathname.split("/")[2];
    const map=await call(student,"course-map",id);
    const point=map.map.chapters[0].nodes[0];
    assert.deepEqual(point,index===0 ? first.point : upgraded.point);
    const context={classEntryId:id,classPointId:source};
    const assistant=await call(student,"assistant-context",context);
    assert.equal(assistant.revision,version);
    assert.equal(assistant.point.title,point.title);
    await call(stranger,"assistant-context",context,undefined,404);
    await call(stranger,"course-map",id,undefined,404);
  }
  console.log("PASS A27 current global point and both pinned map links resolve their own version and assistant context");
  const broken = structuredClone(fork);
  broken.assignments![0].outputContract!.outputs = [];
  await save(broken,3);
  await issue(4,2,422);
  assert.ok(!(await call(student,"mine")).access.some(a=>a.classId===rooms[2]));
  await save(fork,4);
  await issue(5,2);
  const copied = await edition(2);
  assert.equal(copied.point.id,copy);
  assert.equal(copied.point.content,"Edited\n\nExtra");
  for (const {point,from,to} of [upgraded,copied]) {
    assertSameMaterials(first.point,point);
    assert.deepEqual(to.outputSources,[{...first.to.outputSources[0],deliveryId:from.id}]);
    assert.notEqual(from.id,first.from.id);
    assert.deepEqual(to.task.outputContract,first.to.task.outputContract);
    assert.deepEqual(from.task.outputContract,first.from.task.outputContract);
    assert.ok(!to.latest);
    await call(student,"outputs",{id:to.id,releaseId:to.releaseId,snapshot:saved.id},undefined,404);
  }
  assert.deepEqual((await edition(0)).point,first.point);
  assert.deepEqual(await call("second-login","own-submission",receipt.id),history);
  await call(stranger,"own-submission",receipt.id,undefined,404);
  // Q3: saving a reference in another owned draft keeps both identities.
  // The original is a private copy, so the source license still matters.
  const privatePin = await call(teacher,"reusable-knowledge",copy);
  assert.equal(privatePin.reference.description,copied.point.content);
  assert.equal((await call(other,"reusable-knowledge",copy)).title,null);
  const second = crypto.randomUUID();
  query(`insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values('${second}','Second','','1','${teacher}',true,'draft')`);
  const secondary = emptyCourseAuthoringDraft(second);
  secondary.addedChapters = [{id:"new",courseId:second,order:0,title:"Chapter",description:""}];
  secondary.addedKnowledgeNodeIds = [{nodeId:copy,chapterId:"new"}];
  secondary.pointReferences = {[copy]:{...privatePin.reference,supplement:"Another addition"}};
  const secondaryRuntime = {...runtime,course:{...runtime.course,id:second},curriculum:{...runtime.curriculum,courseId:second}};
  const saveSecondary = (expectedRevision:number,expected:number) => call(teacher,"save",null,{
    state:secondary,expectedRevision,previewRuntime:applyCourseAuthoringDraft(secondaryRuntime,secondary)
  },expected,second);
  await saveSecondary(0,200);
  const another = (await call(teacher,"preview",null,undefined,200,second)).map.chapters[0].nodes[0];
  assert.equal(another.id,copy);
  assert.equal(another.revisionId,privatePin.reference.revisionId);
  assert.equal(another.content,copied.point.content+"\n\nAnother addition");
  assert.ok(!(await call(student,"mine")).access.some(a=>a.courseId===second));
  query(`update private.point_reuse_rights set allow_class=false where revision_id='${source}:2'`);
  const persisted = () => query(`select jsonb_build_array(revision,payload)::text
    from public.course_authoring_drafts where course_id='${second}'`);
  const beforeDenial = persisted();
  assert.equal(JSON.parse(beforeDenial)[0],1);
  await saveSecondary(1,409);
  assert.equal(persisted(),beforeDenial);
  await call(teacher,"preview",null,undefined,409,second);
  query(`update private.point_reuse_rights set expires_at=now()-interval '1 day' where revision_id='${source}:2'`);
  assert.equal((await call(teacher,"reusable-knowledge",copy)).title,null);
  await saveSecondary(1,409);
  query(`update private.point_reuse_rights set allow_class=true,expires_at=null where revision_id='${source}:2'`);
  await call(teacher,"publish",null,{course:second,revision:1,classId:rooms[0],students:[student],
    mode:"update",taskIds:[],expectedRounds:{},requestId:crypto.randomUUID()},200,second);
  const granted=(await call("second-login","mine")).access.find(a=>a.courseId===second);
  assert.ok(granted);
  assert.equal(query(`select node_revision_id from public.class_course_point_positions where course_id='${second}'`),privatePin.reference.revisionId);
  console.log("PASS A61 private cross-course pin, unauthorized teacher, target audience and expired permission");
  // A whole-course copy must retain the local output field, never the student's
  // previous work. Source lesson, task and point identities belong to the old course.
  const request = {classScoped:true,copyFrom:course,title:"New draft"};
  await call(other,"copy-course",null,request,404);
  const {courseId:duplicate} = await call(teacher,"copy-course",null,request,201);
  const duplicatePreview = await call(teacher,"preview",null,undefined,200,duplicate);
  const newPoint = duplicatePreview.map.chapters[0].nodes[0];
  assert.notEqual(newPoint.id,copy);
  assert.equal(newPoint.content,copied.point.content);
  assert.equal(newPoint.materials.length,1);
  const newIds = duplicatePreview.tasks.map(t=>t.id);
  assert.equal(newIds.length,2);
  assert.ok(newIds.every(id=>!ids.includes(id)));
  assert.deepEqual(duplicatePreview.tasks[1].outputContract.references,
    [{input:"answer",taskId:newIds[0],outputId:"note",required:true}]);
  assert.ok(!(await call(student,"mine")).access.some(a=>a.courseId===duplicate));
  assert.deepEqual(await call("second-login","own-submission",receipt.id),history);
  console.log("PASS course copy rebinds private point, tasks and output without issuing a new grant");
  console.log("PASS A45 pinned text, upgrade and fork, missing output blocked, retained inputs and receipt");
}
