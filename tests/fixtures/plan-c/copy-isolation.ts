import {assertSameMaterials} from "./assert-materials";
import assert from "node:assert/strict";
import { emptyCourseAuthoringDraft, applyCourseAuthoringDraft, saveArticleDraft } from "../../../src/features/course/authoring/courseAuthoringDraft";
import { copyReferencedPoint } from "../../../src/features/course/learningPoints/reference";
import { createWorkflowV2, createEditorV2 } from "../../../src/features/workflow/domain/v2/factory";
import { portablePackage } from "../../../src/features/workflow/domain/v2/workflowPackage";

// A44. Reuse the same task, article and template in two editions. Only the point changes.
export async function checkCopyIsolation(call, query, base, source:string, path:string, classDecision) {
  const { teacher, untouched, returned } = process.env;
  const students = [untouched, returned];
  const course = crypto.randomUUID(), rooms = Array.from({length:3},()=>crypto.randomUUID()), template = crypto.randomUUID();
  const copy = "draft-" + crypto.randomUUID(), task = "practice";
  const runtime = {...base, course:{id:course,title:"Isolation"}, curriculum:{id:"test",courseId:course}};
  const definition = {...createWorkflowV2("Starter"), workflowId:template, revision:1};
  query(`insert into public.teaching_classes(id,teacher_id,name) values ${rooms.map((id,i)=>`('${id}','${teacher}','Isolation ${i}')`).join(',')};
    insert into public.teaching_class_members(class_id,student_id) values
      ${rooms.flatMap(room=>students.map(id=>`('${room}','${id}')`)).join(",")};
    insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
      values('${course}','Isolation','','1','${teacher}',true,'draft');
    insert into public.workflow_templates(id,name,description,definition,purpose)
      values('${template}','Starter','','${JSON.stringify(definition)}','course');`);
  const state = emptyCourseAuthoringDraft(course);
  state.addedChapters = [{id:"open",title:"Open",description:"",courseId:course,order:0}];
  state.addedKnowledgeNodeIds = [{nodeId:source,chapterId:"open"}];
  state.pointReferences = {[source]:{title:"Map only",description:"",revisionId:source+":r1",supplement:"Extra"}};
  state.assignments = [{id:task,courseId:course,order:0,title:"Practice",mode:"workflow",
    description:"Instructions",requirements:[],expectedOutput:"Sample",acceptanceCriteria:["Complete"],
    workflowTemplateId:template,pointPlacement:{nodeId:source,required:true},completionCriterion:"accepted",
    classPractice:{minimumRuns:1,cases:[{id:"case",name:"Sample",input:{}}]}}];
  const original = saveArticleDraft(state,runtime,{title:"Reading",body:"Sample text",nodeId:source});
  const fork = copyReferencedPoint(original,source,copy,"Edited text");
  async function issue(draft,revision) {
    await call(teacher,"save",null,{state:draft,expectedRevision:revision-1,classPointVersion:1,
      previewRuntime:applyCourseAuthoringDraft(runtime,draft)},200,course);
    await call(teacher,"publish",null,{course,revision,classId:rooms[revision-1],students,mode:"update",
      taskIds:[task],expectedRounds:{[task]:null},requestId:crypto.randomUUID()},200,course);
  }
  async function delivery(actor,revision) {
    return (await call(actor,"mine")).deliveries.find(d=>d.classId===rooms[revision-1] && d.revision===revision);
  }
  await issue(original,1);
  await issue(fork,2);
  for (const actor of students) {
    const row = await delivery(actor,1);
    const view = await call(actor,"delivery",row.id);
    const blocked = await call(actor,"start",row.id,{releaseId:view.releaseId},403);
    assert.equal(blocked.error.code,"assignment_prerequisite_required");
  }
  const read = async (actor,revision) => call(actor,"course-map",(await delivery(actor,revision)).id);
  const record = actor => query(`select jsonb_build_array(
    (select to_jsonb(s) from public.user_knowledge_states s where user_id='${actor}' and node_id='${source}'),
    (select to_jsonb(p) from public.user_micro_path_progress p where user_id='${actor}' and path_id='${path}'),
    (select jsonb_agg(to_jsonb(e) order by to_jsonb(e)::text) from public.knowledge_evidence e where user_id='${actor}' and node_id='${source}'))`);
  async function finish(actor,revision) {
    if (revision===1) {
      const entry={pathId:path,expectedUserId:actor,expectedRevision:1};
      await call(actor,"micro",null,{...entry,action:"start"});
      await call(actor,"micro",null,{...entry,action:"complete-step",unitId:path,stepId:path,idempotencyKey:crypto.randomUUID()});
    }
    const row = await delivery(actor,revision);
    const view = await call(actor,"delivery",row.id);
    if (!row.started) await call(actor,"start",row.id,{releaseId:view.releaseId});
    const edited = {...view.task.starter.root.definition,workflowId:row.id,revision:2,name:"Edited"};
    assert.equal(view.task.starter.root.definition.workflowId,template);
    const pack = portablePackage({format:"eduflow.workflow",version:2,
      root:{definition:edited,editor:createEditorV2(edited),resourceHints:[]},children:[]});
    const receipt = await call(actor,"submit",row.id,{releaseId:view.releaseId,requestId:crypto.randomUUID(),
      artifact:{version:1,workflowId:row.id,revision:2,pack}});
    await call(teacher,"review",receipt.id,await classDecision(teacher,receipt.id,true,"Complete"));
  }
  for (const actor of students) {
    const old = (await read(actor,1)).map.chapters[0].nodes[0];
    const next = (await read(actor,2)).map.chapters[0].nodes[0];
    assert.equal(old.id,source);
    assert.equal(next.id,copy);
    assert.equal(next.title,old.title);
    assert.equal(old.materials.length,1);
    assertSameMaterials(old,next);
    const order=actor===untouched?[1,2]:[2,1];
    for (const [i,revision] of order.entries()) {
      const before=record(actor);
      await finish(actor,revision);
      if (revision===2) assert.equal(record(actor),before);
      else {
        const [knowledge,micro]=JSON.parse(record(actor));
        assert.equal(knowledge.status,"learned");
        assert.equal(micro.status,"completed");
      }
      for (const [version,id] of [[1,source],[2,copy]] as const) {
        const tree=await read(actor,version);
        assert.equal(tree.learned.includes(id),i===1 || version===revision);
      }
    }
  }
  // Reissue the very same private point in a third class: the new task stays local.
  const baseline=students.map(record);
  await issue(fork,3);
  for (const [index,actor] of students.entries()) {
    const repeat=await read(actor,3);
    assert.equal(repeat.map.chapters[0].nodes[0].id,copy);
    assert.ok(!repeat.learned.includes(copy));
    await finish(actor,3);
    assert.ok((await read(actor,3)).learned.includes(copy));
    assert.equal(record(actor),baseline[index]);
    assert.ok((await read(actor,1)).learned.includes(source));
    assert.ok((await read(actor,2)).learned.includes(copy));
  }
  console.log("PASS A44 both completion orders, same task, title, material and template, no credit from copy to original");
}
