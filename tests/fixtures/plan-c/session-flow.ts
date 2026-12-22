import {
  platformReferences,
  acceptPlatformReferences,
} from "../../../src/features/course/learningPoints/platformReferences";
import { studentPractice } from "../../../src/features/course/classroom/studentPractice";
import { execFileSync } from "node:child_process";
import handler from "../../../api/_handlers/classwork";
import assert from "node:assert/strict";
// Run exclusively through scripts/plan-c/check-sessions.py against its disposable database.
const { PLAN_C_SESSION_DB: database } = process.env;
assert.match(database ?? "", /^eduflow_session_[0-9a-f]{32}$/);
const { student, teacher, LOCAL_TOKEN } = process.env;
const base = "http://127.0.0.1:54321";
Object.assign(process.env, {
  SUPABASE_URL: base,
  VITE_SUPABASE_URL: base,
  VITE_SUPABASE_PUBLISHABLE_KEY: "test",
  SUPABASE_SECRET_KEY: LOCAL_TOKEN,
  EDUFLOW_PLAN_C_PREVIEW: "local",
});
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  assert.ok(
    url.startsWith(base + "/rest/v1/") || url === base + "/auth/v1/user",
  );
  if (url.includes("/auth/v1/user"))
    return original("http://127.0.0.1:55467/user", {
      ...init,
      redirect: "error",
    });
  return original(url.replace(base + "/rest/v1/", "http://127.0.0.1:55468/"), {
    ...init,
    redirect: "error",
  });
};
async function call(
  actor,
  action,
  id?,
  body?,
  expected = 200,
  course = process.env.course,
) {
  let status, result;
  const endpoint=action==="micro" ? (await import("../../../api/_handlers/micro")).default
    : action==="learning" ? (await import("../../../api/_handlers/learning")).default
    : action === "save" ? save : handler;
  await endpoint(
    {
      headers: {
        authorization:
          "Bearer " + (JSON.parse(process.env.sessions!)[actor] ?? "invalid"),
      },
      query: {
        action,
        id,
        ...(action === "assistant-context" || typeof id==="object" && id ? id : {}),
        catalog: "1",
        course,
        courseId: course,
      },
      method: action === "save" ? "PUT" : body ? "POST" : "GET",
      body,
    } as any,
    {
      setHeader() {},
      status(n) {
        status = n;
        return this;
      },
      json(data) {
        result = data;
      },
    } as any,
  );
  if (status !== expected) console.log(action, status, result?.error?.code);
  assert.equal(status, expected);
  return result;
}
import save from "../../../api/_handlers/course-authoring";
import {
  emptyCourseAuthoringDraft,
  applyCourseAuthoringDraft,
} from "../../../src/features/course/authoring/courseAuthoringDraft";
async function run() {
  if (process.env.PLAN_C_RECOVERED_HISTORY !== undefined) {
    const history = JSON.parse(process.env.PLAN_C_RECOVERED_HISTORY);
    const review = await call(teacher,"learning",{reviewAttemptId:history.attempt},undefined,200,history.course);
    assert.deepEqual(review.submission.inputs[0].body.value,{left:"Combined Sample output",right:"Second input"});
    assert.doesNotMatch(JSON.stringify(review),/unsaved-field|unsaved-case/);
    const original = (await call(student,"my-receipts")).receipts;
    assert.ok(original.length >= 5);
    assert.deepEqual((await call("second-login","my-receipts")).receipts,original);
    assert.deepEqual((await call(process.env.stranger,"my-receipts")).receipts,[]);
    console.log("PASS restored receipt authorization and frozen input after revocation");
    return;
  }
  const { course, room, point, shared_point } = process.env;
  const data: any = {
    course: { id: course, title: "Sample course" },
    curriculum: { id: "test", courseId: course },
    revision: "1",
  };
  for (const k of [
    "chapters",
    "lessons",
    "curriculumCoverages",
    "curriculumSequences",
    "assignments",
    "assignmentCoverages",
    "assignmentDependencies",
    "chapterOutcomes",
    "assignmentOutcomeCompositions",
    "finalProjects",
    "finalProjectOutcomeCompositions",
    "materials",
    "materialKnowledgeCoverages",
  ])
    data[k] = [];
  const state = emptyCourseAuthoringDraft(course!);
  state.addedChapters = ["Open", "Hidden"].map((title, order) => ({
    id: title,
    title,
    courseId: course!,
    order,
    description: "",
  }));
  state.addedKnowledgeCandidates = [point, shared_point].map((id, i) => ({
    id: "draft-" + id,
    chapterId: state.addedChapters[i].id,
    title: "Point " + i,
    description: "Reading " + i,
  }));
  state.openChapterIds = ["Open"];
  const largeMap = process.env.PLAN_C_MAP_LOAD === "1";
  if (largeMap) {
    for (let i = 0; i < 1000; i++) {
      state.addedKnowledgeCandidates.push({
        id: "draft-" + crypto.randomUUID(),
        chapterId: "Open",
        title: "Sample " + i,
        description: "Sample reading " + i,
      });
    }
  }
  state.assignments = [
    {
      id: "practice",
      courseId: course!,
      order: 0,
      title: "Practice",
      description: "Answer",
      requirements: [],
      expectedOutput: "Text",
      acceptanceCriteria: ["Complete"],
      mode: "instruction",
      pointPlacement: { nodeId: "draft-" + point, required: true },
      completionCriterion: "accepted",
    },
  ];
  state.assignments = ["practice", "second", "third"].map((id, order) => ({
    ...state.assignments![0],
    id,
    order,
    title: id,
  }));
  const payload = {
    classPointVersion: 1,
    state,
    previewRuntime: applyCourseAuthoringDraft(data, state),
  };

  const { stranger, other } = process.env;
  const draft = { ...payload, expectedRevision: 0 };
  await call(stranger, "save", null, draft, 403);
  await call(other, "save", null, draft, 404);
  await call(teacher, "save", null, draft);
  await call(teacher, "save", null, draft, 409);
  const authorPage = await call(teacher, "map-points");
  if (largeMap) {
    assert.ok(authorPage.next > 0);
    assert.ok(authorPage.points.every(p => p.draft && p.authored));
  } else {
    assert.ok(authorPage.points.some(p => p.id === "draft-" + point));
  }
  for (const viewer of [student, other, stranger])
    assert.ok(
      !(await call(viewer, "map-points")).points.some(
        (p) => p.id === "draft-" + point,
      ),
    );
  console.log(
    "PASS draft save, concurrency, author-only visibility, unauthorized edits rejected",
  );
  const preview = await call(teacher, "preview");
  assert.deepEqual(preview.openChapters, ["Open"]);
  assert.equal(preview.audience.points.length, largeMap ? 1001 : 1);
  const publication = {
    course,
    revision: preview.revision,
    classId: room,
    students: [student],
    mode: "update",
    taskIds: state.assignments.map((task) => task.id),
    expectedRounds: Object.fromEntries(
      state.assignments.map((task) => [task.id, null]),
    ),
    requestId: crypto.randomUUID(),
  };
  await call(teacher, "publish", null, publication);
  if (largeMap) {
    const expected = state.addedKnowledgeCandidates.filter(p => p.chapterId === "Open").map(p => p.id).sort();
    const timings: number[] = [];
    async function scan() {
      const ids: string[] = [];
      let offset = 0;
      do {
        const start = performance.now();
        const page = await call(student, "map-points", { offset });
        timings.push(performance.now() - start);
        assert.equal(page.viewer, student);
        ids.push(...page.points.map(p => p.id));
        if (page.next === undefined) break;
        assert.ok(page.next > offset && page.next <= expected.length);
        offset = page.next;
      } while (true);
      assert.deepEqual(ids.sort(), expected);
    }
    for (let i = 0; i < 3; i++) await Promise.all([scan(), scan()]);
    for (const viewer of [other, stranger])
      assert.deepEqual((await call(viewer, "map-points")).points, []);
    const first = await call(student, "map-points");
    assert.ok(first.next > 0);
    await call(teacher, "save-class", null, {id: room, name: "Sample class", students: [], previous: [student]});
    for (const offset of [first.next, 0]) {
      const page = await call(student, "map-points", { offset });
      assert.deepEqual(page.points, []);
      assert.equal(page.next, undefined);
    }
    timings.sort((a,b) => a-b);
    const percentile = (p: number) => Math.ceil(timings[Math.ceil(timings.length*p)-1]);
    console.log("PASS A39 map reads and mid-pagination revocation", {
      points: expected.length, requests: timings.length, p50ms: percentile(0.5), p95ms: percentile(0.95), maxMs: percentile(1),
    });
    return;
  }
  for (const viewer of [other, stranger])
    assert.ok(
      !(await call(viewer, "map-points")).points.some(
        (p) => p.id === "draft-" + point,
      ),
    );
  const mine = await call(student, "mine");
  assert.equal(mine.access.length, 1);
  for (const response of [
    mine,
    await call(student, "map-points"),
    await call(student, "course-map", mine.access[0].id),
  ]) {
    const raw = JSON.stringify(response);
    assert.ok(raw.includes(point!));
    assert.ok(
      !raw.includes(shared_point!) &&
        !raw.includes("Hidden") &&
        !raw.includes("Reading 1"),
    );
  }
  await call(
    student,
    "complete-reading",
    null,
    { accessId: mine.access[0].id, pointId: "draft-" + shared_point },
    409,
  );
  await call(stranger, "course-map", mine.access[0].id, undefined, 404);
  await call("no-session", "map-points", undefined, undefined, 401);
  {
    const { deliveries } = await call(student, "mine");
    assert.equal(deliveries.length, 3);
    const id = deliveries[0].id;
    const edition = await call(student, "course-map", mine.access[0].id);
    async function checkCounts(submitted: number, accepted: number) {
      const { deliveries: current } = await call(student, "mine");
      const view = studentPractice(
        edition.map,
        deliveries[0],
        current,
        edition.revision,
      );
      assert.deepEqual(
        [view.steps.length, view.submitted, view.accepted],
        [3, submitted, accepted],
      );
    }
    await checkCounts(0, 0);
    const d = await call(student, "delivery", id);
    assert.equal(d.blocked, null);
    assert.equal(d.task.mode, "instruction");
    const releaseId = d.releaseId;
    await call(student, "start", id, { releaseId });
    const response = { kind: "answer", text: "Sample answer" };
    const payload = {
      releaseId,
      requestId: crypto.randomUUID(),
      artifact: { version: 2, response },
    };
    await call(
      student,
      "submit",
      id,
      { ...payload, artifact: { ...payload.artifact, pack: {} } },
      422,
    );
    const receipt = await call(student, "submit", id, payload);
    assert.deepEqual(await call(student, "submit", id, payload), receipt);
    await call(
      student,
      "submit",
      id,
      { ...payload, requestId: crypto.randomUUID() },
      409,
    );
    await call(teacher, "own-submission", receipt.id, undefined, 404);
    await call(student, "submission", receipt.id, undefined, 404);
    for (const entry of [
      await call(student, "own-submission", receipt.id),
      await call(teacher, "submission", receipt.id),
    ]) {
      assert.deepEqual(entry.submission.response, response);
      assert.ok(!entry.submission.artifact);
    }
    for (const delivery of deliveries.slice(1)) {
      const task = await call(student, "delivery", delivery.id);
      await call(student, "start", delivery.id, { releaseId: task.releaseId });
      await call(student, "submit", delivery.id, {
        ...payload,
        releaseId: task.releaseId,
        requestId: crypto.randomUUID(),
      });
    }
    await checkCounts(3, 0);
    await call(teacher, "review", receipt.id, {
      status: "needs_revision",
      feedback: "Revise",
    });
    await checkCounts(2, 0);
    const next = await call(student, "submit", id, {
      ...payload,
      requestId: crypto.randomUUID(),
    });
    await checkCounts(3, 0);
    await call(student, "withdraw", undefined, { id: next.id });
    await checkCounts(2, 0);
    await call(
      teacher,
      "review",
      next.id,
      { status: "accepted", feedback: "Late" },
      409,
    );
    const { receipts } = await call(student, "my-receipts");
    assert.equal(receipts.length, 4);
    assert.equal(receipts[1].workflows.length, 0);

    const final = await call(student, "submit", id, {
      ...payload,
      requestId: crypto.randomUUID(),
    });
    await call(
      other,
      "review",
      final.id,
      { status: "accepted", feedback: "Forbidden" },
      404,
    );
    await call(teacher, "review", final.id, {
      status: "accepted",
      feedback: "Reviewed",
    });
    assert.equal((await call(student, "my-receipts")).receipts.length, 5);
    await checkCounts(3, 1);
    console.log(
      "PASS A02 submitted 3/3 → 2/3 → 3/3, withdrawal 2/3, accepted 1/3",
    );
    const query = (input) =>
      execFileSync(
        "docker",
        [
          "exec",
          "-i",
          "supabase_db_eduflow-plan-c-bootstrap",
          "psql",
          "-X",
          "-U",
          "postgres",
          "-d",
          database!,
          "-At",
          "-v",
          "ON_ERROR_STOP=1",
        ],
        { input },
      )
        .toString()
        .trim();
    assert.equal(
      query(
        "select count(*) from private.class_review_log where reviewer_id='" +
          teacher +
          "'",
      ),
      "2",
    );
    assert.equal(
      query(
        "select count(*) from public.knowledge_evidence where user_id='" +
          student +
          "'",
      ),
      "0",
    );
    assert.equal(
      query(
        "select count(*) from public.user_knowledge_states where user_id='" +
          student +
          "'",
      ),
      "0",
    );
    const secondRoom = crypto.randomUUID();
    query(`insert into public.teaching_classes(id,teacher_id,name) values('${secondRoom}','${teacher}','Second room');
      insert into public.teaching_class_members(class_id,student_id) values('${secondRoom}','${student}');`);
    const revised = structuredClone(state);
    revised.microPathsEdited=true;
    revised.microPaths=[{id:"sample-path",courseId:course!,scope:"course",mode:"learn",status:"draft",
      knowledgeId:"draft-"+point,title:"Sample private activity",required:true,estimatedMinutes:1,
      units:[{id:"sample-unit",pathId:"sample-path",title:"Private",position:1,estimatedMinutes:1,required:true,
        steps:[{id:"step",kind:"explanation",title:"Read",body:"Private sample"}]}]}];
    revised.addedKnowledgeCandidates[0].title = "Revised point";
    for (const task of revised.assignments!) task.description = "Revised task";
    await call(teacher, "save", null, {
      state: revised,
      previewRuntime: applyCourseAuthoringDraft(data, revised),
      expectedRevision: 1,
    });
    await call(teacher, "publish", null, {
      ...publication,
      classId: secondRoom,
      revision: 2,
      requestId: crypto.randomUUID(),
    });
    const both = await call(student, "mine");
    assert.equal(both.access.length, 2);
    assert.equal(both.deliveries.length, 6);
    const newer = both.access.find((a) => a.classId === secondRoom);
    const newTask = both.deliveries.find((d) => d.classId === secondRoom);
    assert.equal(newer.revision, 2);
    const firstGrant = mine.access[0].id;
    const context = {
      classEntryId: firstGrant,
      classDeliveryId: id,
      classReceiptId: receipt.id,
    };
    const classItems=async actor=>(await call(actor,"class-mentions")).items;
    const choices=await classItems(student);
    assert.equal(choices.length,8);
    const byTask=task=>choices.find(c=>c.value==="classwork:"+task);
    assert.notEqual(byTask(id).meta,byTask(newTask.id).meta);
    assert.equal(JSON.stringify(choices).includes("Revise"),false);
    assert.deepEqual(await classItems(stranger),[]);
    const earlier = await call(student, "assistant-context", context);
    assert.equal(earlier.receipt.feedback, "Revise");
    assert.equal(earlier.revision, 1);
    assert.equal(earlier.description, "Answer");
    const later = await call(student, "assistant-context", {
      classEntryId: newer.id,
      classDeliveryId: newTask.id,
    });
    assert.equal(later.description, "Revised task");
    assert.equal(later.receipt, null);
    await call(
      student,
      "assistant-context",
      { ...context, classEntryId: newer.id },
      undefined,
      404,
    );
    await call(stranger, "assistant-context", context, undefined, 404);
    await call(
      student,
      "assistant-context",
      {
        classEntryId: newer.id,
        classDeliveryId: newTask.id,
        classReceiptId: receipt.id,
      },
      undefined,
      404,
    );
    for (const [entryId, title] of [
      [firstGrant, "Point 0"],
      [newer.id, "Revised point"],
    ]) {
      const view = await call(student, "course-map", entryId);
      assert.equal(view.map.chapters[0].nodes[0].title, title);
    }
    const privatePath=newer.micro[0].id;
    const privateUnit=privatePath+"-u0", privateStep=privateUnit+"-s0";
    const classEntry={pathId:privatePath,contextCourseId:course,expectedRevision:1,action:"start"};
    const pathAccess=async()=> (await call(student,"mine")).access.filter(g=>g.micro?.some(p=>p.id===privatePath));
    assert.deepEqual((await pathAccess()).map(g=>g.id),[newer.id]);
    await call(stranger,"micro",null,classEntry,404);
    await call(student,"micro",null,classEntry);
    await call(student,"micro",null,{...classEntry,action:"complete-step",unitId:privateUnit,stepId:privateStep,idempotencyKey:crypto.randomUUID()});
    assert.ok((await pathAccess())[0].micro.find(p=>p.id===privatePath).completedAt);
    query(
      `delete from public.teaching_class_members where class_id='${secondRoom}' and student_id='${student}'`,
    );
    assert.deepEqual(await pathAccess(),[]);
    await call(student,"micro",null,classEntry,404);
    console.log("PASS class-only Micro is limited to its exact issued edition and denied after withdrawal");
    await call(
      student,
      "assistant-context",
      { classEntryId: newer.id },
      undefined,
      404,
    );
    assert.ok(!(await classItems(student)).some(c=>c.value==="classwork:"+newTask.id));
    assert.equal((await call(student, "map-points")).points.length, 1);
    await checkCounts(3, 1);
    console.log(
      "PASS A04 two editions in separate classes, assistant feedback and access revocation",
    );
    const firstRound = (await call(student, "mine")).deliveries.filter(
      (entry) => entry.classId === room && entry.courseId === course,
    );
    assert.equal(firstRound.length, 3);
    const returned = firstRound.find((entry) => entry.id !== id);
    const firstRelease = await call(student, "delivery", returned.id);
    await call(teacher, "review", returned.latest.id, {
      status: "needs_revision",
      feedback: "Old round feedback",
    });
    const secondRound = {
      ...publication,
      mode: "new-round",
      revision: 2,
      requestId: crypto.randomUUID(),
      expectedRounds: Object.fromEntries(
        firstRound.map((entry) => [entry.taskId, entry.roundId]),
      ),
    };
    await call(teacher, "publish", null, secondRound);
    const rounds = (await call(student, "mine")).deliveries.filter(
      (entry) => entry.classId === room && entry.courseId === course,
    );
    const fresh = rounds.filter((entry) => entry.roundNumber === 2);
    assert.equal(fresh.length, 3);
    assert.ok(
      fresh.every(
        (entry) => !entry.started && !entry.latest && entry.revision === 2,
      ),
    );
    const freshTask = fresh.find((entry) => entry.taskId === returned.taskId);
    const newView = await call(student, "delivery", freshTask.id);
    assert.equal(newView.task.description, "Revised task");
    const oldView = await call(student, "delivery", returned.id);
    assert.deepEqual(oldView.task, firstRelease.task);
    assert.equal(oldView.releaseId, firstRelease.releaseId);
    await call(student, "submit", returned.id, {
      ...payload,
      requestId: crypto.randomUUID(),
      releaseId: firstRelease.releaseId,
    });
    const after = (await call(student, "mine")).deliveries;
    assert.ok(!after.find((entry) => entry.id === freshTask.id).latest);
    assert.notEqual(
      after.find((entry) => entry.id === returned.id).latest.id,
      returned.latest.id,
    );
    assert.deepEqual(
      (await call(student, "own-submission", returned.latest.id)).submission
        .response,
      response,
    );
    // An in-place update should only move unstarted deliveries within round two.
    await call(student, "start", freshTask.id, {
      releaseId: newView.releaseId,
    });
    const third = structuredClone(revised);
    third.microPaths![0].units[0].steps[0].body="Different activity";
    assert.equal(query(`select count(*) from public.micro_learning_paths where course_id='${course}' and class_edition`),"1");
    for (const task of third.assignments!) task.description = "Latest task";
    await call(teacher, "save", null, {
      state: third,
      previewRuntime: applyCourseAuthoringDraft(data, third),
      expectedRevision: 2,
    });
    await call(teacher, "publish", null, {
      ...publication,
      revision: 3,
      requestId: crypto.randomUUID(),
      expectedRounds: Object.fromEntries(
        fresh.map((entry) => [entry.taskId, entry.roundId]),
      ),
    });
    const changed = (await call(student, "mine")).deliveries.filter(
      (entry) => entry.classId === room && entry.courseId === course,
    );
    assert.equal(changed.length, 6);
    const activities=(await call(student,"mine")).access.filter(a=>a.courseId===course);
    const oldPath=activities.find(a=>a.revision===2).micro[0];
    const newPath=activities.find(a=>a.revision===3).micro[0];
    assert.ok(oldPath.completedAt);
    assert.equal(oldPath.id,privatePath);
    assert.notEqual(newPath.id,privatePath);
    assert.ok(!newPath.completedAt);
    assert.equal(query(`select content from public.micro_steps where id='${privateStep}'`),"Private sample");
    assert.equal(query(`select content from public.micro_steps where id='${newPath.id}-u0-s0'`),"Different activity");
    console.log("PASS class path shared across rooms, changed content isolated and prior proof retained");
    for (const entry of changed) {
      const expected =
        entry.roundNumber === 1 ? 1 : entry.id === freshTask.id ? 2 : 3;
      assert.equal(entry.revision, expected);
      const detail = await call(student, "delivery", entry.id);
      assert.equal(
        detail.task.description,
        ["", "Answer", "Revised task", "Latest task"][expected],
      );
    }
    assert.equal(
      (await call(student, "delivery", freshTask.id)).releaseId,
      newView.releaseId,
    );
    console.log(
      "PASS A05 unstarted version updates, started work freezes, new round isolates returned work and resubmission",
    );
    query(
      "delete from public.teaching_class_members where class_id='" +
        room +
        "' and student_id='" +
        student +
        "';",
    );
    for (let i = 0; i < 2; i++) {
      assert.equal((await call(student, "mine")).deliveries.length, 0);
      assert.ok(
        (await call(student, "own-submission", receipt.id)).historyOnly,
      );
      assert.equal((await call(student, "map-points")).points.length, 0);
      if (!i)
        query(
          "insert into public.teaching_class_members(class_id,student_id) values('" +
            room +
            "','" +
            student +
            "');",
        );
    }
    console.log(
      "PASS receipts, teacher audit, zero evidence, revocation and rejoin",
    );
    const activityOnly=structuredClone(third);
    activityOnly.assignments=[];
    activityOnly.addedKnowledgeCandidates[0].description="";
    await call(teacher,"save",null,{state:activityOnly,previewRuntime:applyCourseAuthoringDraft(data,activityOnly),expectedRevision:3});
    const only=await call(teacher,"preview");
    assert.equal(only.canPublishReading,true);
    assert.equal(only.map.chapters[0].nodes[0].content,"");
    await call(teacher,"publish",null,{...publication,revision:4,taskIds:[],expectedRounds:{},requestId:crypto.randomUUID()});
    const onlyGrant=(await call(student,"mine")).access.find(a=>a.courseId===course && a.revision===4);
    assert.equal(onlyGrant.micro[0].id,newPath.id);
    assert.equal(query(`select count(*) from public.micro_learning_paths where course_id='${course}' and class_edition`),"2");
    console.log("PASS class activity-only edition reuses its frozen Micro without an article or assignment");
    const platform = crypto.randomUUID();
    const source = crypto.randomUUID();
    query(`begin;
      insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
        values('${platform}','Public sample','','1','${teacher}',false,'draft');
      insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
        values('${source}','Original','Body','conceptual','[]','global','[]','${source}:r1','active');
      insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
        values('${source}:r1','${source}',1,'Original','Body','conceptual','[]','${teacher}','Sample');
      commit;`);
    const platformState = emptyCourseAuthoringDraft(platform);
    const platformRuntime = {
      ...data,
      course: { id: platform, title: "Public sample" },
      curriculum: { id: "base", courseId: platform },
      chapters: [
        { id: "base-chapter", courseId: platform, title: "Chapter", order: 0 },
      ],
      lessons: [
        {
          id: "lesson",
          chapterId: "base-chapter",
          courseId: platform,
          title: "Lesson",
          order: 0,
        },
      ],
      curriculumCoverages: [
        {
          id: "base-position",
          courseId: platform,
          lessonId: "lesson",
          nodeId: source,
          order: 0,
          role: "introduce",
        },
      ],
    };
    const baseDraft = {
      state: platformState,
      previewRuntime: platformRuntime,
      expectedRevision: 0,
    };
    await call(other, "save", null, baseDraft, 404, platform);
    await call(teacher, "save", null, baseDraft, 200, platform);
    await call(teacher, "preview", null, undefined, 409, platform);
    const ref = {
      title: "Original",
      description: "Edited",
      revisionId: source + ":r1",
      supplement: "Extra",
    };
    platformState.pointReferences = { [source]: ref };
    baseDraft.expectedRevision = 1;
    await call(teacher, "save", null, baseDraft, 409, platform);
    ref.description = "Body";
    await call(teacher, "save", null, baseDraft, 200, platform);
    for (const viewer of [student, teacher, other]) {
      const read = await fetch(
        base +
          "/rest/v1/course_authoring_drafts?select=revision&course_id=eq." +
          platform,
        {
          headers: {
            authorization:
              "Bearer " + JSON.parse(process.env.sessions!)[viewer!],
          },
        },
      );
      assert.equal(read.status, 200);
      assert.deepEqual(
        await read.json(),
        viewer === teacher ? [{ revision: 2 }] : [],
      );
    }
    const checked = await call(
      teacher,
      "preview",
      null,
      undefined,
      200,
      platform,
    );
    assert.equal(checked.map.chapters[0].nodes[0].content, "Body\n\nExtra");
    await call(
      teacher,
      "publish",
      null,
      {
        ...publication,
        course: platform,
        revision: 2,
        taskIds: [],
        expectedRounds: {},
        requestId: crypto.randomUUID(),
      },
      200,
      platform,
    );
    const grant = (await call(student, "mine")).access.find(
      (a) => a.courseId === platform,
    );
    const received = (await call(student, "course-map", grant.id)).map
      .chapters[0].nodes;
    assert.equal(received.length, 1);
    assert.equal(received[0].content, "Body\n\nExtra");
    assert.equal(received[0].revisionId, ref.revisionId);
    console.log(
      "PASS platform base position, ownership, tamper rejection, confirmed class edition",
    );
    const forkId = "draft-" + crypto.randomUUID();
    const legacy = {
      ...emptyCourseAuthoringDraft(platform),
      learningNotes: { [source]: "Short version" },
    };
    const review = platformReferences(
      legacy,
      [source],
      {
        nodes: [
          {
            id: source,
            scope: "global",
            status: "active",
            currentRevisionId: ref.revisionId,
            title: ref.title,
            description: ref.description,
            type: "conceptual",
            masteryCriteria: [],
            provenance: [],
          },
        ],
        edges: [],
        revisions: [],
      },
      platformRuntime,
    );
    const fork = acceptPlatformReferences(
      review,
      platformRuntime,
      () => forkId,
    );
    const nextRuntime = applyCourseAuthoringDraft(platformRuntime, fork);
    await call(
      teacher,
      "save",
      null,
      { state: fork, previewRuntime: nextRuntime, expectedRevision: 2 },
      200,
      platform,
    );
    for (const viewer of [teacher, student, other, stranger]) {
      const points = (await call(viewer, "map-points")).points;
      assert.equal(
        points.some((p) => p.id === forkId),
        viewer === teacher,
      );
    }
    assert.equal(
      query(
        `select description from public.knowledge_nodes where id='${source}'`,
      ),
      "Body",
    );
    query(`begin;
      insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
        values('${source}:r2','${source}',2,'Original','New version','conceptual','[]','${teacher}','Change after save');
      update public.knowledge_nodes set current_revision_id='${source}:r2',description='New version' where id='${source}';
      do $$ begin
        begin
          insert into public.curriculum_coverages(course_id,id,lesson_id,node_id,role,display_order)
          values('${platform}','test-position','test-lesson','${forkId}','introduce',0);
          raise exception 'private point became public';
        exception when insufficient_privilege then null;
        end;
      end $$;
      commit;`);
    const forkPreview = await call(
      teacher,
      "preview",
      null,
      undefined,
      200,
      platform,
    );
    assert.equal(forkPreview.map.chapters[0].nodes[0].id, forkId);
    await call(
      teacher,
      "publish",
      null,
      {
        ...publication,
        course: platform,
        revision: 3,
        taskIds: [],
        expectedRounds: {},
        requestId: crypto.randomUUID(),
      },
      200,
      platform,
    );
    const copyAccess = (await call(student, "mine")).access.find(
      (a) => a.courseId === platform && a.revision === 3,
    );
    const forkNodes = (await call(student, "course-map", copyAccess.id)).map
      .chapters[0].nodes;
    assert.equal(forkNodes.length, 1);
    assert.equal(forkNodes[0].id, forkId);
    assert.equal(forkNodes[0].content, "Short version");
    assert.equal(
      query(
        `select revision_id from private.class_point_copy_sources where node_id='${forkId}'`,
      ),
      ref.revisionId,
    );
    assert.equal(
      query(`select scope from public.knowledge_nodes where id='${forkId}'`),
      "user",
    );
    assert.equal(
      query(
        `select description from public.knowledge_nodes where id='${source}'`,
      ),
      "New version",
    );
    await call(stranger, "course-map", copyAccess.id, undefined, 404);
    console.log(
      "PASS platform modified text forks privately, keeping original content and provenance",
    );
    const exercise=crypto.randomUUID();
    query(`begin;
      update public.courses set lifecycle='published' where id='${platform}';
      insert into public.curriculum_chapters(course_id,id,title,description,display_order,color,outcome)
        values('${platform}','ch','Chapter','',0,'blue','');
      insert into public.curriculum_lessons(course_id,id,chapter_id,title,display_order)
        values('${platform}','lesson','ch','Lesson',0);
      insert into public.curriculum_coverages(course_id,id,lesson_id,node_id,role,display_order)
        values('${platform}','position','lesson','${source}','introduce',0);
      insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,point_placement)
        values('${platform}','${exercise}',0,'Exercise','','[]','','[]','instruction','{"nodeId":"${source}","required":true}');
      commit;`);
    const {createServerSupabase}=await import("../../../api/_lib/supabase");
    const {readAssignmentEligibility}=await import("../../../api/_lib/assignmentEligibility");
    const client=createServerSupabase();
    const check=()=>readAssignmentEligibility(client,student,platform,exercise);
    const ready=await check();
    assert.equal(ready.eligibility.canStart,true);
    assert.deepEqual(ready.coverage,[]);
    assert.equal(query(`select count(*) from public.personal_course_routes where course_id='${platform}'`),"0");
    const prior=crypto.randomUUID();
    query(`begin;
      insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
        values('${prior}','Prior','Body','conceptual','[]','global','[]','${prior}:r1','active');
      insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
        values('${prior}:r1','${prior}',1,'Prior','Body','conceptual','[]','${teacher}','Sample');
      insert into public.knowledge_edges(id,source_node_id,target_node_id,relation,reason,prerequisite_strength)
        values('${exercise}','${prior}','${source}','prerequisite','Sample','hard');
      commit;`);
    assert.equal((await check()).eligibility.canStart,false);
    query(`update public.knowledge_edges set prerequisite_strength='soft' where id='${exercise}'`);
    assert.equal((await check()).eligibility.canStart,true);
    const platformContext={courseId:platform,assignmentId:exercise};
    const start={...platformContext,action:"start-assignment"};
    await call(student,"learning",null,start);
    const submit={...platformContext,action:"submit-assignment",response:{kind:"answer",text:"Sample work"},idempotencyKey:crypto.randomUUID()};
    query(`update public.course_assignments set acceptance_criteria='["Sample rubric"]' where course_id='${platform}' and id='${exercise}'`);
    const platformReceipt=await call(student,"learning",null,submit);
    assert.equal(platformReceipt.status,"submitted");
    assert.equal((await call(student,"learning",null,submit)).attemptId,platformReceipt.attemptId);
    const withdraw={...platformContext,action:"withdraw-attempt",attemptId:platformReceipt.attemptId,source:"panel"};
    await call(stranger,"learning",null,withdraw,404);
    assert.equal((await call(student,"learning",null,withdraw)).withdrawn,true);
    await call(student,"learning",null,submit,409);
    assert.equal(query(`select count(*) from public.user_knowledge_states where user_id='${student}' and node_id='${source}'`),"0");
    const evaluate=(attemptId,passed)=>({action:"review-personal-goal",attemptId,judgments:[{rubric:"Sample rubric",passed,evidence:"Sample feedback"}]});
    await call(teacher,"learning",null,evaluate(platformReceipt.attemptId,true),404);
    const sendAgain=()=>call(student,"learning",null,{...submit,idempotencyKey:crypto.randomUUID()});
    await call(student,"learning",null,start);
    const secondPractice=await sendAgain();
    const listPractice=async()=>(await call(teacher,"learning",null,undefined,200,platform)).submissions.find(r=>r.attemptId===secondPractice.attemptId);
    assert.equal((await listPractice()).termsChanged,false);
    query(`update public.course_assignments set title='Replaced' where course_id='${platform}' and id='${exercise}'`);
    const frozenPractice=await listPractice();
    assert.equal(frozenPractice.assignmentTitle,"Exercise");
    assert.equal(frozenPractice.termsChanged,true);
    assert.equal(frozenPractice.criteria[0].rubric,"Sample rubric");
    await call(teacher,"learning",null,evaluate(secondPractice.attemptId,true),409);
    query(`update public.course_assignments set title='Exercise' where course_id='${platform}' and id='${exercise}'`);
    await call(teacher,"learning",null,evaluate(secondPractice.attemptId,false));
    assert.equal((await check()).previous.status,"needs_revision");
    await call(student,"learning",null,start);
    const thirdPractice=await sendAgain();
    await call(teacher,"learning",null,evaluate(thirdPractice.attemptId,true));
    assert.equal((await check()).previous.status,"accepted");
    assert.equal(query(`select count(*) from public.user_knowledge_states where user_id='${student}' and node_id='${source}'`),"0");
    assert.equal(query(`select count(*) from public.knowledge_evidence where user_id='${student}' and node_id='${source}'`),"0");
    console.log("PASS platform rubric, late review, frozen terms, revision, approval without knowledge evidence");
    console.log("PASS platform start, submit, replay, owner-only withdrawal and zero knowledge state");
    query(`update public.course_assignments set point_placement=null where course_id='${platform}' and id='${exercise}'`);
    assert.equal((await check()).eligibility.canStart,false);
    console.log("PASS practice placement without assessment, missing location rejected");
    const sourceTask=crypto.randomUUID(),targetTask=crypto.randomUUID();
    const output={id:"summary",field:"answer",type:"text",name:"Sample output"};
    const reference={taskId:sourceTask,outputId:output.id,input:"answer",required:true};
    for(const [order,id] of [sourceTask,targetTask].entries()){
      const contract={outputs:[output],references:order?[reference]:[]};
      query(`insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,point_placement,output_contract)
        values('${platform}','${id}',${order+1},'Sample','','[]','','[]','instruction','{"nodeId":"${source}","required":true}','${JSON.stringify(contract)}')`);
      await call(student,"learning",null,{...start,assignmentId:id});
    }
    const openOutputs=(task)=>call(student,"open-platform-outputs",null,{course:platform,task});
    const contextFor=(account)=>call(account,"platform-context",{task:targetTask},undefined,200,platform);
    assert.deepEqual((await contextFor(student)).inputs,[{input:"answer",required:true,available:false}]);
    const from=await openOutputs(sourceTask),to=await openOutputs(targetTask);
    assert.equal((await openOutputs(sourceTask)).id,from.id);
    const fromQuery={id:from.id,platform:"1",releaseId:from.releaseId};
    const toQuery={id:to.id,platform:"1",releaseId:to.releaseId};
    const keep={releaseId:from.releaseId,outputId:output.id,requestId:crypto.randomUUID(),confirmed:true,
      body:{type:"text",value:"Sample output",generatedAt:new Date().toISOString()}};
    const originalVersion=await call(student,"save-output",fromQuery,keep);
    assert.equal((await call(student,"save-output",fromQuery,keep)).id,originalVersion.id);
    await call(stranger,"outputs",toQuery,undefined,404);
    const available=await contextFor(student);
    assert.deepEqual(available.inputs,[{input:"answer",required:true,available:true}]);
    assert.equal(JSON.stringify(available).includes(originalVersion.id),false);
    assert.equal(JSON.stringify(available).includes("Sample output"),false);
    assert.deepEqual((await contextFor(stranger)).inputs,[{input:"answer",required:true,available:false}]);
    await call(teacher,"outputs",fromQuery,undefined,404);
    assert.equal((await call(student,"outputs",toQuery)).outputs[0].body,null);
    const pick={...toQuery,snapshot:originalVersion.id};
    assert.equal((await call(student,"outputs",pick)).outputs[0].body.value,"Sample output");
    const submissionWithInput={...submit,assignmentId:targetTask,idempotencyKey:crypto.randomUUID(),
      response:{kind:"answer",text:"Combined Sample output"}};
    await call(student,"learning",null,submissionWithInput,409);
    const selection={answer:originalVersion.id};
    const revision=query(`select revision from public.courses where id='${platform}'`).trim();
    const connections=(account,version=revision)=>call(account,"platform-connections",{revision:version},undefined,200,platform);
    assert.deepEqual((await connections(student)).uses,[]);
    const combined=await call(student,"save-output",toQuery,{...keep,releaseId:to.releaseId,requestId:crypto.randomUUID(),
      body:{...keep.body,value:"Combined Sample output"},sources:selection});
    assert.deepEqual((await connections(student)).uses,[{source_task:sourceTask,target_task:targetTask,basis:"text"}]);
    assert.deepEqual((await connections(student,"other-revision")).uses,[]);
    assert.deepEqual((await connections(stranger)).uses,[]);
    const withInput={...submissionWithInput,practiceInputs:selection};
    const linkedAttempt=await call(student,"learning",null,withInput);
    assert.equal((await call(student,"learning",null,withInput)).attemptId,linkedAttempt.attemptId);
    await call(student,"learning",null,submissionWithInput,409);
    {
      // A37/A38: a same-point chain, a separate point, a merge and two consumers.
      // Use the actual workflow executor, with no provider or external tools.
      const {createWorkflowV2}=await import("../../../src/features/workflow/domain/v2/factory");
      const {executeBrowserWorkflow}=await import("../../../src/features/workflow/browser/executeBrowserWorkflow");
      const side=crypto.randomUUID(),merge=crypto.randomUUID();
      const leaves=[crypto.randomUUID(),crypto.randomUUID()];
      const scope=(opened)=>({id:opened.id,releaseId:opened.releaseId,platform:"1"});
      const selected=async (target,snapshot)=>
        (await call("second-login","outputs",{...target,snapshot})).outputs[0].body.value;
      const independent={outputs:[output],references:[]};
      query(`insert into public.curriculum_coverages(course_id,id,lesson_id,node_id,role,display_order)
        values('${platform}','second','lesson','${prior}','introduce',1);
        insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,point_placement,output_contract)
        values('${platform}','${side}',4,'Second','','[]','','[]','instruction','{"nodeId":"${prior}","required":true}','${JSON.stringify(independent)}')`);
      await call(student,"learning",null,{...start,assignmentId:side});
      const sideScope=scope(await openOutputs(side));
      const extra=await call(student,"save-output",sideScope,{...keep,releaseId:sideScope.releaseId,
        requestId:crypto.randomUUID(),body:{...keep.body,value:"Second input"}});
      const text={type:"string"};
      const bundle={type:"object",properties:{left:text,right:text},required:["left","right"],additionalProperties:false};
      const merged={id:"joined",type:"json",field:"joined",name:"Combined"};
      const cases=["a","b"].map(id=>({id,name:id,input:{}}));
      const runs=[];
      for(const [index,task] of [merge,...leaves].entries()){
        const definition=createWorkflowV2();
        const inputSchema=index===0?bundle:{type:"object",properties:{joined:bundle},required:["joined"]};
        const outputSchema={type:"object",properties:index===0?{joined:bundle,privateNote:text}:{joined:bundle},required:["joined"]};
        const template=crypto.randomUUID();
        definition.workflowId=template;
        definition.revision=1;
        Object.assign(definition,{inputSchema,outputSchema,outputBindings:{
          joined:{source:"input",pointer:index===0?"":"/joined",onMissing:{mode:"error"}},
          ...(index===0?{privateNote:{source:"literal",value:"unsaved-field"}}:{}),
        }});
        const references=index===0?[{...reference,taskId:targetTask,input:"left"},{...reference,taskId:side,input:"right"}]:
          [{...reference,taskId:merge,outputId:"joined",input:"joined"}];
        const contract={outputs:[merged],references};
        const settings={cases,minimumRuns:2,inputSchema,outputSchema};
        query(`insert into public.workflow_templates(id,name,description,definition,purpose)
          values('${template}','Combine','','${JSON.stringify(definition)}','course');
          insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,point_placement,output_contract,workflow_template_id,practice_settings)
          values('${platform}','${task}',${index+5},'Combine','','[]','','[]','workflow','{"nodeId":"${source}","required":true}','${JSON.stringify(contract)}','${template}','${JSON.stringify(settings)}')`);
        await call(student,"learning",null,{...start,assignmentId:task});
        const current=scope(await openOutputs(task));
        const sources=index===0?{left:combined.id,right:extra.id}:{joined:runs[0].snapshot};
        const inputs=Object.fromEntries(await Promise.all(Object.entries(sources).map(async ([field,id])=>[field,await selected(current,id)])));
        const results=[];
        for (const item of cases) {
          const data=index===0 && item.id==="a"?{...inputs,left:"unsaved-case"}:inputs;
          const result=await executeBrowserWorkflow(definition,data,undefined,new AbortController().signal);
          results.push({caseId:item.id,name:item.name,runId:crypto.randomUUID(),revision:1,output:result.output});
        }
        const result=results[1];
        if(index===0){
          assert.equal(results[0].output.joined.left,"unsaved-case");
          assert.equal(result.output.privateNote,"unsaved-field");
        }
        assert.deepEqual(result.output.joined,{left:"Combined Sample output",right:"Second input"});
        const payload={releaseId:current.releaseId,outputId:"joined",confirmed:true,requestId:crypto.randomUUID(),sources,
          body:{type:"json",value:result.output.joined,runId:result.runId,caseId:result.caseId,generatedAt:new Date().toISOString()}};
        await call(student,"save-output",current,{...payload,confirmed:false},422);
        const saved=await call(student,"save-output",current,payload);
        assert.equal((await call(student,"save-output",current,payload)).id,saved.id);
        runs.push({current,snapshot:saved.id});
        const restored=await call("second-login","outputs",{...current,snapshot:saved.id});
        assert.equal(restored.outputs[0].body.runId,result.runId);
        assert.equal(restored.outputs[0].body.caseId,"b");
        assert.doesNotMatch(JSON.stringify(restored),/unsaved-field|unsaved-case/);
        if(index===2){
          const browserArtifact={templateId:template,workflowId:template,revision:1,name:"Combine",courseRevision:revision,
            definition,output:result.output,caseResults:results};
          const receipt=await call(student,"learning",null,{...submit,assignmentId:task,idempotencyKey:crypto.randomUUID(),
            practiceInputs:sources,response:{kind:"workflow",runId:result.runId,browserArtifact}});
          const review=await call(teacher,"learning",{reviewAttemptId:receipt.attemptId},undefined,200,platform);
          assert.equal(review.submission.inputs.length,1);
          assert.deepEqual(review.submission.inputs[0].body.value,result.output.joined);
          assert.doesNotMatch(JSON.stringify(review),/unsaved-field|unsaved-case/);
          console.log("PASS A37 separate learner session, only selected case and field included in reviewed input");
        }
        await call(teacher,"outputs",{...current,snapshot:saved.id},undefined,404);
        await call(stranger,"outputs",{...current,snapshot:saved.id},undefined,404);
      }
      const trace=async r=>(await call(student,"outputs",{...r.current,snapshot:r.snapshot})).trace;
      for(const leaf of runs.slice(1)){
        const ids=(await trace(leaf)).map(edge=>edge.id);
        assert.deepEqual([...new Set(ids)].sort(),[originalVersion.id,combined.id,extra.id,runs[0].snapshot,leaf.snapshot].sort());
      }
      assert.equal((await connections(student)).uses.length,5);
      const untouched=await trace(runs[2]);
      const revoke=r=>call(student,"revoke-output",r.current,{releaseId:r.current.releaseId,snapshot:r.snapshot});
      await revoke(runs[1]);
      assert.deepEqual(await trace(runs[2]),untouched);
      assert.equal((await connections(student)).uses.length,4);
      await revoke(runs[2]);
      await revoke(runs[0]);
      console.log("PASS A38 same point, two-input merge, fan-out, shared provenance and independent revocation");
    }
    await call(student,"revoke-output",fromQuery,{releaseId:from.releaseId,snapshot:originalVersion.id});
    await call(student,"outputs",pick,undefined,404);
    assert.equal((await contextFor(student)).inputs[0].available,false);
    assert.deepEqual((await connections(student)).uses,[]);
    const detail=await call(teacher,"learning",{reviewAttemptId:linkedAttempt.attemptId},undefined,200,platform);
    assert.equal(detail.submission.inputs[0].body.value,"Sample output");
    console.log("PASS platform opt-in outputs, private scope, required version, immutable submitted reference");
    {
      const task=crypto.randomUUID(), template=crypto.randomUUID();
      const cases=["a","b"].map(id=>({id,name:id,input:{}}));
      const settings={minimumRuns:2,cases};
      query(`insert into public.workflow_templates(id,name,description,definition,purpose)
        values('${template}','Sample','','{}','course')`);
      query(`insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,point_placement,workflow_template_id,practice_settings)
        values('${platform}','${task}',3,'Sample','','[]','','["Test"]','workflow','{"nodeId":"${source}","required":true}','${template}','${JSON.stringify(settings)}')`);
      await call(student,"learning",null,{...start,assignmentId:task});
      const results=cases.map(c=>({caseId:c.id,name:c.name,runId:crypto.randomUUID(),revision:1,output:{answer:c.id}}));
      const child={name:"Child",workflowId:crypto.randomUUID(),revision:2};
      const references=[{...child,environmentRef:"browser",definition:{...child,schemaVersion:"2.0",nodes:[],transitions:[]}}];
      const nodes=[{type:"core.subgraph",id:"call",config:{workflowRef:{workflowId:child.workflowId,revision:2},environmentRef:"browser"}}];
      const artifact={templateId:template,workflowId:template,revision:1,name:"Sample",courseRevision:revision,references,
        definition:{workflowId:template,revision:1,schemaVersion:"2.0",nodes,transitions:[]},output:results[1].output,caseResults:results};
      const request=(browserArtifact)=>({...submit,assignmentId:task,response:{kind:"workflow",runId:results[1].runId,browserArtifact}});
      await call(student,"learning",null,request({...artifact,caseResults:results.slice(1)}),422);
      await call(student,"learning",null,request({...artifact,courseRevision:"old"}),409);
      await call(student,"learning",null,request({...artifact,references:undefined}),409);
      const receipt=await call(student,"learning",null,request(artifact));
      assert.equal((await call(student,"learning",null,request(artifact))).attemptId,receipt.attemptId);
      await call(student,"learning",null,request({...artifact,caseResults:results.slice(1)}),409);
      const review=await call(teacher,"learning",{reviewAttemptId:receipt.attemptId},undefined,200,platform);
      assert.deepEqual(review.submission.response.workflowSnapshot.caseResults,results);
      assert.deepEqual(review.submission.response.workflowSnapshot.references[0].definition,references[0].definition);
      console.log("PASS platform case coverage, revision, authenticated replay and teacher review");
    }
    const pathId=crypto.randomUUID(),unitId=crypto.randomUUID(),stepId=crypto.randomUUID();
    query(`begin;
      insert into public.h5p_contents(id,content_type,title,storage_path,library_name,library_major,library_minor,status,revision,completion_policy,license,package_sha256)
        values('${stepId}','question-set','Sample','${stepId}/1','H5P.QuestionSet',1,1,'published',1,'passed','CC0',repeat('b',64));
      insert into public.micro_learning_paths(id,knowledge_id,scope,title,mode,required,estimated_minutes,status,revision)
        values('${pathId}','${source}','global','Sample Micro','learn',true,1,'published',1);
      insert into public.micro_units(id,path_id,title,position,required,estimated_minutes) values('${unitId}','${pathId}','Unit',1,true,1);
      insert into public.micro_steps(id,unit_id,position,kind,title,content,interaction)
        values('${stepId}','${unitId}',1,'interaction','Step','Sample','{"type":"h5p","contentRef":"${stepId}","completionPolicy":"passed"}');
      commit;`);
    query(`update public.course_assignments set point_placement='{"nodeId":"${source}","required":true}' where course_id='${platform}' and id='${exercise}'`);
    assert.match((await check()).eligibility.reason,/必学微学习/);
    const loc={pathId,unitId,stepId,expectedRevision:1,expectedUserId:student};
    const desc=await call(student,"micro",null,{...loc,action:"resolve-h5p",contentRef:stepId});
    assert.equal(desc.contentRevision,1);
    const submission={kind:"h5p-result",contentRef:stepId,eventId:"sample",result:{completed:true,success:true},
      contentRevision:desc.contentRevision,completionPolicy:desc.completionPolicy,packageHash:desc.packageHash};
    const answer={...loc,action:"complete-step",submission,idempotencyKey:crypto.randomUUID()};
    await call(student,"micro",null,{...answer,submission:{...submission,contentRevision:2}},409);
    const credited=await call(student,"micro",null,answer);
    assert.equal(credited.correct,true);
    assert.equal((await call(student,"micro",null,answer)).attemptId,credited.attemptId);
    assert.equal(query(`select decision from private.micro_progress_review where path_id='${pathId}'`),"exact");
    assert.equal((await check()).eligibility.reason,null);
    const readProgress=async()=>{
      const view=await call(student,"micro");
      return {path:view.pathProgress.find(r=>r.pathId===pathId),unit:view.unitProgress.find(r=>r.unitId===unitId)};
    };
    query(`update public.micro_learning_paths set revision=2 where id='${pathId}'`);
    assert.equal((await readProgress()).path.status,"completed");
    query(`update public.h5p_contents set storage_path=id::text||'/2',revision=2,package_sha256=repeat('c',64) where id='${stepId}'`);
    const changedMicro=await readProgress();
    assert.match((await check()).eligibility.reason,/必学微学习/);
    assert.equal(changedMicro.path.status,"in_progress");
    assert.equal(changedMicro.path.currentStepId,stepId);
    assert.deepEqual(changedMicro.unit.completedStepIds,[]);
    assert.equal(query(`select status from public.user_micro_path_progress where path_id='${pathId}'`),"completed");
    const freshMicro=await call(student,"micro",null,{...answer,expectedRevision:2,idempotencyKey:crypto.randomUUID(),
      submission:{...submission,contentRevision:2,packageHash:"c".repeat(64),eventId:"second"}});
    assert.equal((await check()).eligibility.reason,null);
    assert.ok(freshMicro.attemptId && freshMicro.attemptId!==credited.attemptId);
    assert.equal((await readProgress()).path.status,"completed");
    assert.equal(query(`select count(*) from private.micro_progress_review where path_id='${pathId}'`),"2");
    query(`begin;
      update public.course_assignments set point_placement=null where course_id='${platform}' and id='${exercise}';
      insert into public.assignment_coverages(course_id,id,assignment_id,node_id,role,required)
        values('${platform}','new-assessment','${exercise}','${source}','assess',true);
      commit;`);
    assert.equal(query(`select public.recompute_knowledge_mastery('${student}','${source}','${platform}')`),"f");
    assert.equal(query(`select count(*) from public.user_knowledge_states where user_id='${student}' and node_id='${source}' and status='mastered'`),"0");
    assert.equal((await call(teacher,"learning",null,undefined,200,platform)).submissions.find(r=>r.attemptId===thirdPractice.attemptId).termsChanged,true);
    console.log("PASS prior unassessed acceptance cannot award mastery after adding coverage");
    await call(student,"learning",null,{...start,repeatAttemptId:thirdPractice.attemptId});
    const assessedPractice=await sendAgain();
    await call(teacher,"learning",null,evaluate(assessedPractice.attemptId,true));
    assert.equal(query(`select public.recompute_knowledge_mastery('${student}','${source}','${platform}')`),"t");
    assert.equal(query(`select count(*) from public.user_knowledge_states where user_id='${student}' and node_id='${source}' and status='mastered'`),"1");
    query(`update public.h5p_contents set storage_path=id::text||'/3',revision=3,package_sha256=repeat('d',64) where id='${stepId}'`);
    assert.equal(query(`select public.recompute_knowledge_mastery('${student}','${source}','${platform}')`),"f");
    console.log("PASS current assessment plus valid Micro reaches mastery, changed Micro cannot confer it");
    console.log("PASS compatible progress, changed package reopens without writing, resubmit preserves history");
    console.log("PASS authenticated H5P descriptor, stale package rejection and single verified attempt");
    const extra=crypto.randomUUID();
    query(`begin;
      insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,required,estimated_minutes,status,revision)
        values('${extra}','${source}','${platform}','course','Supplement','learn',true,1,'published',1);
      insert into public.micro_units(id,path_id,title,position,required,estimated_minutes) values('${extra}','${extra}','Extra',1,true,1);
      insert into public.micro_steps(id,unit_id,position,kind,title,content)
        values('${extra}','${extra}',1,'explanation','Read','Sample');
      commit;`);
    ref.revisionId=source+":r2";ref.description="New version";
    await call(teacher,"save",null,{...baseDraft,expectedRevision:3},200,platform);
    const microPreview=await call(teacher,"preview",null,undefined,200,platform);
    assert.deepEqual(microPreview.map.courseMicro,[{id:extra,revision:1,pointId:source}]);
    const {readCourseMicroPaths,issuedPlatformMicro}=await import("../../../api/_lib/issuedPlatformMicro");
    const microPaths=JSON.parse(JSON.stringify(await readCourseMicroPaths(client,platform)));
    assert.equal(microPaths.length,1);
    const scopedPaths=async paths=>issuedPlatformMicro(client,{id:platform,lifecycle:"published",class_scoped:false,course_type:"standard"},
      microPreview.map,{...baseDraft.state,microPathsEdited:true,microPaths:paths});
    assert.deepEqual(await scopedPaths([...microPaths,{...microPaths[0],knowledgeId:"closed",status:"draft"}]),microPreview.map.courseMicro);
    await assert.rejects(scopedPaths([]),{code:"micro_publication_required"});
    microPaths[0].units[0].steps[0].body="Modified";
    await assert.rejects(scopedPaths(microPaths),{code:"micro_publication_required"});
    await call(teacher,"publish",null,{...publication,course:platform,revision:4,taskIds:[],expectedRounds:{},requestId:crypto.randomUUID()},200,platform);
    const issued=async()=> (await call(student,"mine")).access.filter(a=>a.courseId===platform);
    const supplement=async()=> (await issued()).find(a=>a.revision===4).micro.find(p=>p.id===extra);
    assert.ok((await issued()).filter(a=>a.revision<4).every(a=>!a.micro.some(p=>p.id===extra)));
    assert.equal((await supplement()).sourceCourseId,platform);
    assert.ok(!(await supplement()).completedAt);
    const entry={pathId:extra,contextCourseId:platform,expectedRevision:1,expectedUserId:student};
    const freshState=()=>query(`select status from public.user_knowledge_states where user_id='${stranger}' and node_id='${source}'`);
    assert.equal(freshState(),"");
    const freshEntry={...entry,expectedUserId:stranger};
    await call(stranger,"micro",null,{...freshEntry,action:"start"});
    await call(stranger,"micro",null,{...freshEntry,action:"complete-step",unitId:extra,stepId:extra,idempotencyKey:crypto.randomUUID()});
    assert.equal(freshState(),"learning");
    const freshDesc=await call(stranger,"micro",null,{...loc,expectedRevision:2,expectedUserId:stranger,action:"resolve-h5p",contentRef:stepId});
    await call(stranger,"micro",null,{...answer,expectedRevision:2,expectedUserId:stranger,idempotencyKey:crypto.randomUUID(),
      submission:{...submission,contentRevision:freshDesc.contentRevision,packageHash:freshDesc.packageHash}});
    assert.equal(freshState(),"learned");
    console.log("PASS A43 course credit cannot replace global work, independent learning updates the shared point");
    query(`begin;
      update public.micro_learning_paths set status='draft' where id='${pathId}';
      do $$ begin
        if private.shared_micro_ready('${stranger}','${source}','${platform}')
          then raise exception 'New course-only requirement granted global credit'; end if;
        insert into private.legacy_course_micro select * from private.course_micro_signatures where path_id='${extra}';
        if not private.shared_micro_ready('${stranger}','${source}','${platform}')
          or private.shared_micro_ready('${stranger}','${source}',null)
          then raise exception 'Original legacy course scope lost'; end if;
        update public.micro_steps set content='Changed' where id='${extra}';
        if private.shared_micro_ready('${stranger}','${source}','${platform}')
          then raise exception 'Changed step kept legacy identity'; end if;
      end $$;
      rollback;`);
    await call(student,"micro",null,{...entry,action:"start"});
    await call(student,"micro",null,{...entry,action:"complete-step",unitId:extra,stepId:extra,idempotencyKey:crypto.randomUUID()});
    assert.ok((await supplement()).completedAt);
    query(`update public.micro_learning_paths set revision=2 where id='${extra}'`);
    assert.equal((await supplement()).available,false);
    await call(student,"micro",null,{...entry,action:"start"},409);
    console.log("PASS platform Micro issued to class, learned in course, old scope isolated and stale revision blocked");
  }
  console.log(
    "PASS real chapter scope at preview, publish, student catalog, map, details and direct access",
  );
}
run();
