import assert from "node:assert/strict";
import { emptyCourseAuthoringDraft, applyCourseAuthoringDraft } from "../../../src/features/course/authoring/courseAuthoringDraft";
import { readPracticeDraft } from "../../../src/features/course/classroom/studentWorkDraft";
import { createWorkflowV2, createEditorV2 } from "../../../src/features/workflow/domain/v2/factory";
import { portablePackage } from "../../../src/features/workflow/domain/v2/workflowPackage";

// Only invoked by the disposable Auth/PostgREST session rehearsal.
export async function checkTemplateRounds(call, query, base, classDecision) {
  const { teacher, student, untouched, submitted, returned } = process.env;
  const students = [untouched, student, submitted, returned];
  const course = crypto.randomUUID(), room = crypto.randomUUID(), template = crypto.randomUUID();
  const point = "draft-" + crypto.randomUUID();
  const runtime = {...base, course:{id:course,title:"Round sample"}, curriculum:{id:"test",courseId:course}};
  const definition = {...createWorkflowV2("Starter three"), workflowId:template, revision:3};
  query(`insert into public.teaching_classes(id,teacher_id,name) values('${room}','${teacher}','Rounds');
    insert into public.teaching_class_members(class_id,student_id) values
      ${students.map(id=>`('${room}','${id}')`).join(",")};
    insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
      values('${course}','Round sample','','1','${teacher}',true,'draft');
    insert into public.workflow_templates(id,name,description,definition,purpose)
      values('${template}','Starter','','${JSON.stringify(definition)}','course');`);
  const state = emptyCourseAuthoringDraft(course);
  state.addedChapters = [{id:"open",title:"Open",description:"",courseId:course,order:0}];
  state.addedKnowledgeCandidates = [{id:point,chapterId:"open",title:"Practice",description:"Practice sample"}];
  const task = "sample-task";
  async function issue(revision:number, prior:string|null) {
    state.assignments = [{id:task,courseId:course,order:0,title:"Practice",mode:"workflow",
      description:"Instructions "+revision,requirements:[],expectedOutput:"Sample",acceptanceCriteria:["Complete"],
      workflowTemplateId:template,pointPlacement:{nodeId:point,required:true},
      classPractice:revision===1 ? {minimumRuns:1,cases:[{id:"case",name:"Sample",input:{}}]}
        : {submissionMode:"runs",minimumRuns:3,cases:["a","b"].map(id=>({id,name:id,input:{}})),
          guidance:{source:"preset",criteria:[{id:"one",name:"Complete",description:""}]}}}];
    await call(teacher,"save",null,{state,expectedRevision:revision-1,classPointVersion:1,
      previewRuntime:applyCourseAuthoringDraft(runtime,state)},200,course);
    await call(teacher,"publish",null,{course,revision,classId:room,students,mode:prior?"new-round":"update",
      taskIds:[task],expectedRounds:{[task]:prior},requestId:crypto.randomUUID()},200,course);
  }
  async function rows(actor) {
    return (await call(actor,"mine")).deliveries.filter(d=>d.classId===room);
  }
  await issue(1,null);
  const old = [];
  for (const actor of students) {
    const [row] = await rows(actor);
    const view = await call(actor,"delivery",row.id);
    assert.equal(view.task.starter.root.definition.revision,3);
    const entry = {actor,row,view};
    old.push(entry);
    if (actor===untouched) continue;
    await call(actor,"start",row.id,{releaseId:view.releaseId});
    const edited = {...view.task.starter.root.definition,workflowId:row.id,revision:2,name:"Edited "+row.id};
    const pack = portablePackage({format:"eduflow.workflow",version:2,
      root:{definition:edited,editor:createEditorV2(edited),resourceHints:[]},children:[]});
    Object.assign(entry,{artifact:{version:1,workflowId:row.id,revision:2,pack}});
    if (actor===student) continue;
    const receipt = await call(actor,"submit",row.id,{releaseId:view.releaseId,requestId:crypto.randomUUID(),artifact:entry.artifact});
    if (actor===returned) await call(teacher,"review",receipt.id,await classDecision(teacher,receipt.id,false,"Revise"));
    Object.assign(entry,{receipt:await call(actor,"own-submission",receipt.id)});
  }
  const next = {...definition,revision:4,name:"Starter four"};
  query(`update public.workflow_templates set definition='${JSON.stringify(next)}' where id='${template}'`);
  await issue(2,old[0].row.roundId);
  for (const {actor,row,view,artifact,receipt} of old) {
    const all = await rows(actor);
    assert.equal(all.length,2);
    const first = all.find(d=>d.id===row.id);
    const second = all.find(d=>d.roundNumber===2);
    assert.equal(first.started,actor!==untouched);
    assert.equal(first.latest?.status,actor===returned?"needs_revision":actor===submitted?"submitted":undefined);
    assert.ok(!second.started && !second.latest);
    const before = await call(actor,"delivery",row.id);
    const after = await call(actor,"delivery",second.id);
    assert.deepEqual(before.task,view.task);
    assert.equal(before.releaseId,view.releaseId);
    assert.notEqual(after.releaseId,view.releaseId);
    assert.equal(after.task.starter.root.definition.revision,4);
    assert.equal(after.task.description,"Instructions 2");
    assert.equal(before.task.minimumRuns,1);
    assert.equal(after.task.minimumRuns,3);
    assert.equal(after.task.cases.length,2);
    if (actor===student) {
      assert.equal(after.task.submissionMode,"runs");
      await call(student,"start",second.id,{releaseId:after.releaseId});
      const cases=["a","b","a"].map(caseId=>({caseId,name:caseId,revision:2,output:null,runId:crypto.randomUUID()}));
      const handIn=(caseResults,expected=422,requestId=crypto.randomUUID())=>call(student,"submit",second.id,
        {releaseId:after.releaseId,requestId,artifact:{...artifact,workflowId:second.id,caseResults}},expected);
      await handIn(undefined);
      await handIn(cases.slice(0,2));
      await handIn([cases[0],cases[1],cases[0]]);
      await handIn(cases.map(item=>({...item,caseId:"a",name:"a"})));
      await handIn([{...cases[0],revision:1},...cases.slice(1)]);
      await handIn([{...cases[0],output:"private"},...cases.slice(1)]);
      const requestId=crypto.randomUUID();
      const work=await handIn(cases,200,requestId);
      assert.equal((await handIn(cases,200,requestId)).id,work.id);
      const checked=(await call(teacher,"submission",work.id)).submission;
      assert.deepEqual(checked.artifact.caseResults,cases);
      assert.deepEqual(checked.runs,[]);
      assert.equal(query(`select count(*) from public.class_task_submissions where delivery_id='${second.id}'`),"1");
      console.log("PASS R03 three distinct declarations, no raw results, stale and missing cases rejected, replay and teacher read");
      const draft = {releaseId:view.releaseId,workflowId:artifact.workflowId,runs:[]};
      assert.equal(readPracticeDraft(draft,before.releaseId)?.workflowId,row.id);
      assert.equal(readPracticeDraft(draft,after.releaseId),null);
      assert.equal(artifact.pack.root.definition.name,"Edited "+row.id);
    }
    if (!receipt) continue;
    if (actor===returned) {
      await call(actor,"submit",row.id,{releaseId:before.releaseId,requestId:crypto.randomUUID(),artifact});
      const changed = await rows(actor);
      assert.equal(changed.find(d=>d.id===row.id).latest.status,"submitted");
      assert.ok(!changed.find(d=>d.id===second.id).latest);
    }
    const frozen = await call(actor,"own-submission",receipt.submission.id);
    assert.deepEqual(frozen.submission,receipt.submission);
    assert.deepEqual(frozen.submission.artifact,artifact);
    await call(student,"own-submission",receipt.submission.id,undefined,404);
  }
  // A damaged, already positioned task must not disappear into a reading-only release.
  const invalid={...state,assignments:[{...state.assignments[0],expectedOutput:""}]};
  await call(teacher,"save",null,{state:invalid,expectedRevision:2,classPointVersion:1,
    previewRuntime:applyCourseAuthoringDraft(runtime,invalid)},200,course);
  const blocked=await call(teacher,"preview",null,undefined,200,course);
  assert.ok(blocked.issues.includes("task:"+task));
  const denied=await call(teacher,"publish",null,{course,revision:3,classId:room,students,mode:"update",
    taskIds:[],expectedRounds:{},requestId:crypto.randomUUID()},422,course);
  assert.match(denied.error.message,/Practice.*预期产出/);
  assert.equal((await rows(student)).length,2);
  console.log("PASS R09 class release preserves 2 cases / 3 runs, old round and invalid placement rejection");
  // Reproduce a pre-artifact receipt only in the generated session database.
  // The current application must never be able to write the old runs format.
  if (process.env.PLAN_C_RESTORE_SESSIONS === "1") {
    const [prior] = old.filter(entry=>entry.actor===student);
    const workflowId = crypto.randomUUID();
    const document = {...prior.artifact.pack.root, definition:{...prior.artifact.pack.root.definition,workflowId}};
    document.editor = createEditorV2(document.definition);
    const run = {caseId:"case",runId:crypto.randomUUID(),document,references:[],steps:[],
      startedAt:"2026-01-01T12:00:00.000Z",finishedAt:"2026-01-01T12:00:01.000Z",
      input:{},output:{answer:"Legacy sample"}};
    const receipt = crypto.randomUUID();
    const encoded = Buffer.from(JSON.stringify([run])).toString("base64");
    query(`begin;
      do $$ begin
        if current_database() !~ '^eduflow_session_[a-f0-9]{32}$' then
          raise exception 'Expected disposable session database';
        end if;
      end $$;
      alter table public.class_task_submissions disable trigger classwork_frozen_review;
      insert into public.class_task_submissions(id,delivery_id,request_id,runs,metrics)
        values('${receipt}','${prior.row.id}',gen_random_uuid(),
          convert_from(decode('${encoded}','base64'),'UTF8')::jsonb,'{"runs":1,"cases":1}');
      alter table public.class_task_submissions enable trigger classwork_frozen_review;
      commit;`);
    assert.deepEqual((await call(student,"own-submission",receipt)).submission.runs,[run]);
    assert.equal((await call(student,"own-workflow",workflowId)).document.definition.workflowId,workflowId);
    console.log("PASS A06 historical run and workflow readable before backup");
  }
  console.log("PASS A05 four learners, pinned starter v3, fresh v4, old submission and revision isolated");
}
