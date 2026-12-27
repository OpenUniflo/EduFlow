// Only called by the disposable session fixture. Each scope is read separately
// through its normal client path. No copied status, denominator or timestamps.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { projectCourseProgress } from "../../../src/features/course/path/courseLearnerProjection";

const scopes = ["platform","class-a","class-b"];
const fingerprint = (id:string) => createHash("sha256").update(id).digest("hex");
const requiredTime = (value:unknown) => {
  const ms = typeof value === "number" ? value : Date.parse(String(value));
  assert.ok(Number.isFinite(ms) && ms>0,"Missing clock");
  return ms;
};

export async function observeThreeScopes({
  call, query, classDecision, platformDecision, course, point, task, student, teacher, state, runtime, route, recordCount,
}) {
  const draft=await call(teacher,"save",null,{expectedRevision:0,state,previewRuntime:runtime},200,course);
  const rooms=[randomUUID(),randomUUID()];
  for (const room of rooms) {
    query(`begin;
      insert into public.teaching_classes(id,teacher_id,name) values('${room}','${teacher}','Sample ${room}');
      insert into public.teaching_class_members(class_id,student_id) values('${room}','${student}');
      commit;`);
    await call(teacher,"publish",null,{course,students:[student],classId:room,mode:"update",revision:draft.revision,
      taskIds:[task],expectedRounds:{[task]:null},requestId:randomUUID()},200,course);
  }
  const mine=()=>call("second-login","mine");
  const catalog=await mine();
  const issued=rooms.map(id=>catalog.deliveries.find(d=>d.classId===id && d.courseId===course && d.taskId===task));
  assert.equal(new Set(issued.map(d=>d.id)).size,2);
  const practice={courseId:course,assignmentId:task,
    courseRevision:query(`select revision from public.courses where id='${course}'`)};
  const learn=(action,body={},expected=200)=>call(student,"learning",null,{...practice,action,...body},expected,course);
  const snapshots=async()=>Promise.all(issued.map(d=>call("second-login","delivery",d.id)));
  const original=await snapshots();
  const publicRead=()=>call("second-login","learning",{assignmentId:task},undefined,200,course);
  const firstClock=new Map();
  const originalSubmission=new Map();
  const ids:string[][]=[];
  const pinned=new Map();

  async function hold(event:string) {
    const [platform,book,deliveries,edition,progress,steps]=await Promise.all([
      publicRead(),mine(),snapshots(),call("second-login","catalog-course",course,undefined,200,course),
      call("second-login","progress",null,undefined,200,course),route()
    ]);
    const saved=progress.courseStates.find(row=>row.courseId===course);
    const projection=projectCourseProgress({runtime:edition.course,records:progress.userKnowledge,courseState:saved});
    const position=projection.pointStates.get(point);
    assert.ok(position);
    assert.equal(steps[0]?.nodeId,point);
    for (const [index,scope] of scopes.entries()) {
      const delivery=deliveries[index-1];
      const count=delivery && book.counts.find(c=>c.classId===rooms[index-1] && c.courseId===course);
      const context=delivery
        ? await call("second-login","assistant-context",{classEntryId:delivery.id,classDeliveryId:delivery.id})
        : await call("second-login","platform-context",{task},undefined,200,course);
      assert.equal(context.description,"Answer");
      assert.equal(context.prerequisiteBlock,null);
      if (delivery) {
        assert.equal(delivery.id,issued[index-1].id);
        assert.equal(delivery.releaseId,original[index-1].releaseId);
        assert.equal(delivery.task.practicePointId,point);
        assert.equal(delivery.roundNumber,1);
      }
      const revision=delivery ? delivery.revision : edition.course.revision;
      assert.ok(revision);
      if (pinned.has(scope)) assert.equal(revision,pinned.get(scope));
      pinned.set(scope,revision);
      const times=delivery ? count.points.times?.[point] : position.times;
      const rows=delivery ? delivery.history : platform.history;
      assert.equal(rows.length,ids.length);
      const history=rows.map((row,i)=>{
        const id=delivery ? row.id : row.attemptId;
        assert.equal(id,ids[ids.length-1-i][index]);
        const submittedAt=requiredTime(delivery ? row.created_at : row.submittedAt);
        if (originalSubmission.has(id)) assert.equal(submittedAt,originalSubmission.get(id));
        originalSubmission.set(id,submittedAt);
        return {receipt:fingerprint(id),submittedAt,status:delivery?row.status:row.outcome,
          withdrawn:Boolean(delivery?row.withdrawn_at:row.withdrawn)};
      });
      const current=delivery?delivery.latest?.id:platform.result?.attemptId;
      const actual={
        event,scope,revision:fingerprint(String(revision)),round:delivery?.roundNumber??null,
        denominator:delivery?count.knowledgeCount:projection.requiredNodeIds.length,
        completed:delivery?count.learnedCount:projection.completedIds.size,
        completedAt:times?.completedAt??null,recognizedAt:times?.recognizedAt??null,
        action:delivery?(count.points.nextTaskId===task?"practice":count.points.waits?.[point]??"none"):steps[0]?.status,
        started:delivery?delivery.started:Boolean(saved?.assignmentStates[task]?.startedAt),history,
        active:current?fingerprint(current):null,evidence:Number(recordCount()),
      };
      console.log("PLAN_C_SCOPE",JSON.stringify(actual));
      if (actual.completed) {
        const completion=requiredTime(actual.completedAt);
        const recognition=requiredTime(actual.recognizedAt);
        assert.ok(recognition>=completion && completion>=history[0].submittedAt);
        if(firstClock.has(scope)) assert.deepEqual(times,firstClock.get(scope));
        firstClock.set(scope,times);
      }
    }
  }

  await hold("issued");
  const response={kind:"answer",text:"Sample"};
  const artifact={version:2,response};
  for (const mode of ["1","0"]) {
    process.env.EDUFLOW_BROWSER_RUNTIME=mode;
    await learn("submit-assignment",{response,idempotencyKey:randomUUID()},409);
    for(const d of original) await call(student,"submit",d.id,{releaseId:d.releaseId,requestId:randomUUID(),artifact},409);
    assert.equal(query(`select count(*) from public.learning_attempts where course_id='${course}'`),"0");
    assert.ok((await snapshots()).every(d=>!d.started && !d.history.length));
    assert.equal(recordCount(),"0");
  }
  await learn("start-assignment");
  for (const d of original) await call(student,"start",d.id,{releaseId:d.releaseId});
  await hold("started");
  for (const passed of [false,true]) {
    if (passed) await learn("start-assignment");
    const attempt=await learn("submit-assignment",{response,idempotencyKey:randomUUID()});
    const batch=[attempt.attemptId];
    for (const d of original) {
      const result=await call(student,"submit",d.id,{releaseId:d.releaseId,requestId:randomUUID(),artifact});
      batch.push(result.id);
    }
    ids.push(batch);
    assert.equal(new Set(ids.flat()).size,ids.length*3);
    await hold(passed?"resubmitted":"submitted");
    await call(teacher,"learning",null,await platformDecision(teacher,batch[0],"Complete",passed,"Checked"));
    for (const id of batch.slice(1)) await call(teacher,"review",id,await classDecision(teacher,id,passed,"Checked"));
    await hold(passed?"approved":"returned");
  }
  query(`begin;
    insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values('${point}:r2','${point}',2,'Practice','Upgraded','conceptual','[]','${teacher}','Next');
    update public.knowledge_nodes set current_revision_id='${point}:r2',description='Upgraded' where id='${point}';
    commit;`);
  await hold("origin-upgraded");
  const platform=await call(student,"open-platform-outputs",null,{course,task});
  const targets=[{id:platform.id,platform:"1",releaseId:platform.releaseId},
    ...original.map(d=>({id:d.id,releaseId:d.releaseId}))];
  const outputs=[];
  for (const target of targets) {
    const result=await call(student,"save-output",target,{releaseId:target.releaseId,outputId:"note",
      requestId:randomUUID(),confirmed:true,body:{type:"text",value:"Sample",generatedAt:new Date().toISOString()}});
    outputs.push(result.id);
  }
  assert.equal(new Set(outputs).size,3);
  for (const [i,target] of targets.entries()) {
    const read=async()=> (await call("second-login","outputs",target)).outputs.map(o=>o.id);
    assert.deepEqual(await read(),[outputs[i]]);
    await call(student,"revoke-output",target,{releaseId:target.releaseId,snapshot:outputs[i]});
    assert.deepEqual(await read(),[]);
  }
  await hold("output-revoked");
  await learn("withdraw-attempt",{attemptId:ids[1][0],source:"panel"});
  for(const id of ids[1].slice(1)) await call(student,"withdraw",null,{id});
  await hold("withdrawn");
}
