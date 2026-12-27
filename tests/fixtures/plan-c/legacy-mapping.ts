import assert from "node:assert/strict";
import { createServerSupabase } from "../../../api/_lib/supabase";
import { SupabaseCourseMappingRepository } from "../../../api/_lib/courseMappingRepository";
import { buildCourseMappingPlan } from "../../../src/features/course/mapping/mappingPlan";
import { resolveMaterialCoverage } from "../../../src/features/course/mapping/materialCoverage";

// Used only by check-sessions.py against its isolated, disposable instance.
export async function checkLegacyMapping(query: (sql:string)=>string, teacher:string, source:string) {
  const granted = query(`select 'global-domain-admin'=any(capabilities) from public.profiles where id='${teacher}'`) === "t";
  try {
    if (!granted) query(`update public.profiles set capabilities=array_append(capabilities,'global-domain-admin') where id='${teacher}'`);
    await remap(query, teacher, source);
  } finally {
    if (!granted) query(`update public.profiles set capabilities=array_remove(capabilities,'global-domain-admin') where id='${teacher}'`);
  }
}

async function remap(query: (sql:string)=>string, teacher:string, source:string) {
  const repo = new SupabaseCourseMappingRepository(createServerSupabase());
  for (const legacy of [undefined, false, true]) {
    const id = crypto.randomUUID();
    query(`begin;
      insert into public.courses(id,title,description,revision,generation_status,target_outcome,author_user_id,lifecycle)
        values('${id}','Sample','','1','ready','Apply','${teacher}',${legacy === undefined ? "default" : "'draft'"});
      insert into public.course_curricula(course_id,id,generation_mode) values('${id}','root','auto');
      insert into public.curriculum_chapters(course_id,id,title,description,display_order,color,outcome)
        values('${id}','ch','Sample','',0,'#333333','Current title');
      insert into public.curriculum_lessons(course_id,id,chapter_id,title,display_order)
        values('${id}','lesson','ch','Sample',0);
      insert into public.curriculum_coverages(course_id,id,lesson_id,node_id,role,display_order)
        values('${id}','coverage','lesson','${source}','introduce',0);
      insert into public.materials(course_id,id,display_order,title,material_type)
        values('${id}','material',0,'Sample','article');
      insert into public.knowledge_generation_runs(course_id,material_id,owner_user_id,provider,model,prompt_version,schema_versions,status,completed_at)
        values('${id}','material','${teacher}','sample','sample','1','[]','completed',now());
      commit;`);
    if (legacy === undefined) {
      // The old fixture omitted lifecycle, which actually made it published.
      const blocked = () => assert.rejects(repo.prepare({courseId:id,ownerId:teacher,targetOutcome:"Change",provider:"sample",model:"sample",promptVersion:"1",schemaVersions:[]}),
        {status:409, code:"practice_mapping_published"});
      await blocked();
      query(`update public.courses set lifecycle='draft' where id='${id}'`);
      await blocked();
      assert.equal(query(`select target_outcome,revision from public.courses where id='${id}'`),"Apply|1");
      assert.equal(query(`select count(*) from public.course_mapping_runs where course_id='${id}' and status='failed'`),"2");
      continue;
    }
    if (legacy) query(`begin;
      insert into public.chapter_outcomes(course_id,id,chapter_id,title) values('${id}','old','ch','Original title');
      insert into public.final_projects(course_id,id,title,description) values('${id}','p','Prior','Historical');
      insert into public.final_project_outcome_compositions(course_id,id,final_project_id,outcome_id)
        values('${id}','link','p','old');
      commit;`);
    for (let round=0;round<2;round++) {
      const {runtime,knowledgeNodes,runId} = await repo.prepare({
        courseId:id,ownerId:teacher,targetOutcome:round===0?"Practice":undefined,provider:"sample",model:"sample",promptVersion:"1",schemaVersions:[],
      });
      const plan = buildCourseMappingPlan(runtime,{
        materialCoverage:resolveMaterialCoverage(runtime,knowledgeNodes),steps:[],dependencies:[],executions:[],
        assignments:[{semanticKey:"sample",title:"Sample",description:"Apply",requirements:["Explain"],
          expectedOutput:"Text",acceptanceCriteria:["Answer"],mode:"instruction",knowledgeNodeIds:[source]}],
      });
      assert.equal(query(`select target_outcome from public.courses where id='${id}'`),round===0?"Apply":"Practice");
      await repo.persist(runId,plan);
      assert.equal(query(`select target_outcome,revision from public.courses where id='${id}'`),"Practice|"+runId);
      assert.equal(query(`select count(*) from public.final_projects where course_id='${id}'`),legacy?"1":"0");
      assert.equal(query(`select count(*) from public.final_project_outcome_compositions where course_id='${id}'`),legacy?"1":"0");
      if (legacy) {
        assert.equal(query(`select p.title,p.description,r.id,o.id,o.title from public.final_projects p
          join public.final_project_outcome_compositions r on (p.course_id,p.id)=(r.course_id,r.final_project_id)
          join public.chapter_outcomes o on (o.course_id,o.id)=(r.course_id,r.outcome_id)
          where p.course_id='${id}'`),"Prior|Historical|link|old|Original title");
        assert.equal(plan.assignmentOutcomeCompositions[0].outcomeId,"old");
      }
    }
  }
  console.log("PASS A68 admin remap twice, no new final project, legacy title, project and original edge preserved");
}
