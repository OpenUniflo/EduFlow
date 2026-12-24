import {importRelease} from "../../../scripts/plan-c/import-release";
import assert from "node:assert/strict";
import {emptyCourseAuthoringDraft} from "../../../src/features/course/authoring/courseAuthoringDraft";

/** Same two server-owned originals, one author and one saved runtime.
 * Compare the rejected operation IDs, not merely the HTTP status. */
export async function releaseParity({call,query,teacher,student,room,first,last,base,task}){
  const course=crypto.randomUUID();
  const ids=[first,last];
  query(`insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values('${course}','Two points','','1','${teacher}',false,'draft');
    insert into public.course_curricula(course_id,id,generation_mode) values('${course}','root','manual')`);
  const state=emptyCourseAuthoringDraft(course);
  state.pointReferences=Object.fromEntries(ids.map(id=>[id,{title:"Reading",description:"Body",revisionId:id+":r1",supplement:""}]));
  const source={outputs:[{type:"text",name:"Answer",id:"answer",field:"answer"}],references:[]};
  const consumer={outputs:[],references:[{taskId:last,outputId:"answer",input:"answer",required:true}]};
  let revision=0;
  async function check(kind:"cycle"|"optional"|"mastered"|"accepted"|"valid") {
    const runtime={...base,course:{...base.course,id:course},curriculum:{...base.curriculum,courseId:course},
      assignments:ids.map((id,order)=>({...task,courseId:course,id,order,pointPlacement:{nodeId:id,required:kind!=="optional" || order===1},
        outputContract:kind==="cycle" ? (order===0 ? consumer : source) : undefined}))};
    for(const key of ["chapters","lessons","curriculumCoverages"])runtime[key]=runtime[key].map(item=>({...item,courseId:course}));
    const edge={id:"prior",source:first,target:last,relation:"prerequisite",strength:"hard",reason:"Teaching",
      condition:kind==="accepted"?{kind:"accepted",taskId:first}:kind==="mastered"?{kind:"mastered"}:{kind:"completed"}};
    const saved=await call(teacher,"save",null,{expectedRevision:revision,state:{...state,addedDependencies:[edge]},previewRuntime:runtime},200,course);
    revision=saved.revision;
    const preview=await call(teacher,"preview",null,undefined,200,course);
    const args={course,revision,classId:room,students:[student],taskIds:ids,expectedRounds:{[first]:null,[last]:null},
      mode:"update",digest:preview.digest,requestId:crypto.randomUUID()};
    const readiness={readinessCourseId:course,draft:"1"};
    if(kind==="accepted" || kind==="valid"){
      assert.deepEqual(preview.issues,[]);
      const report=await call(teacher,"catalog-course",readiness,undefined,200,course);
      if(kind==="accepted"){
        await call(teacher,"publish",null,args,200,course);
        await call(teacher,"publish-platform",null,{expectedRevision:revision,readinessDigest:report.digest},200,course);
        const published=(await call(student,"catalog-course",course,undefined,200,course)).course;
        assert.deepEqual(published.editionMap.relations,preview.map.relations);
        assert.deepEqual(published.editionMap.relations[0].condition,edge.condition);
      }
      return;
    }
    const expected=kind==="cycle"?"unreachable:complete:":kind==="optional"?"optional:complete:":"prerequisite:master:";
    assert.ok(preview.issues.includes(expected+first));
    const classIssue=await call(teacher,"publish",null,args,422,course);
    const publicIssue=await call(teacher,"publish-platform",null,{expectedRevision:revision},422,course);
    const readinessIssue=await call(teacher,"catalog-course",readiness,undefined,422,course);
    for(const rejected of [classIssue,publicIssue,readinessIssue])assert.deepEqual(rejected.error.details.issues,preview.issues);
    if(kind==="cycle"){
      const imported=crypto.randomUUID();
      for(const assignment of runtime.assignments)assert.equal(assignment.completionCriterion,"accepted");
      const snapshot=(pinned:boolean)=>`-- EduFlow content snapshot
begin;
insert into public.courses (id,title,revision,description,lifecycle) values ('${imported}','Import','sample','','published');
insert into public.course_curricula(course_id,id,generation_mode) values('${imported}','root','manual');
insert into public.curriculum_chapters(course_id,id,title,description,display_order,color,outcome)
 values('${imported}','chapter','Chapter','',1,'#333333','');
insert into public.curriculum_lessons(course_id,id,chapter_id,title,display_order) values('${imported}','l','chapter','Lesson',1);
insert into public.knowledge_edges(id,source_node_id,target_node_id,relation,reason,prerequisite_strength)
 values('${imported}','${first}','${last}','prerequisite','Teaching','hard');
${ids.map((id,order)=>`insert into public.curriculum_coverages(course_id,id,lesson_id,node_id,role,display_order)
 values('${imported}','${id}','l','${id}','introduce',${order});
insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,point_placement,output_contract${pinned ? ",completion_criterion" : ""})
 values('${imported}','${id}',${order},'Do','Do','[]','Answer','["Done"]','instruction',
 '${JSON.stringify(runtime.assignments[order].pointPlacement)}','${JSON.stringify(runtime.assignments[order].outputContract)}'${pinned ? ",'accepted'" : ""});`).join("\n")}
commit;`;
      const execute=(input:string)=>query("\\set QUIET 1\n"+input);
      // Preserve the pre-fix input as its own rollback case. The cycle
      // comparison requires the same completion terms as both drafts.
      assert.throws(()=>importRelease(snapshot(false),execute),{code:"draft_practice_criterion",status:422});
      assert.equal(query(`select count(*) from public.courses where id='${imported}'`),"0");
      const sql=snapshot(true);
      assert.throws(()=>importRelease(sql,execute),error=>{
        assert.deepEqual(error.details.issues,preview.issues);
        return true;
      });
      assert.equal(query(`select count(*) from public.courses where id='${imported}'`),"0");
      importRelease(sql.replace("'Teaching','hard'","'Teaching','soft'"),execute);
      assert.equal(query(`select lifecycle from public.courses where id='${imported}'`),"draft");
      query(`delete from public.knowledge_edges where id='${imported}'`);
      assert.equal(query(`select count(*) from public.course_assignments where course_id='${imported}' and completion_criterion='accepted'`),"2");
      console.log("PASS missing import criterion rolled back, two approved-only criteria retained");
      console.log("PASS A50 import same unreachable operations, rollback then stage the reachable variant");
    }
    assert.equal(query(`select count(*) from private.platform_editions where course_id='${course}'`),"0");
    assert.equal(query(`select count(*) from public.class_course_editions where course_id='${course}'`),"0");
  }
  for(const kind of ["cycle","optional","mastered","valid","accepted"] as const)await check(kind);
  console.log("PASS A50/A51/A52 exact mixed deadlock, optional and mastery blockers, valid completion and approved task");
}
