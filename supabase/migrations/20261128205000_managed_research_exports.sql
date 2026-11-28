create function public.research_export_rows(v_learner uuid,v_cutoff timestamptz,v_study_key text)
returns setof jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_since timestamptz;
begin
 v_since:=public.learning_research_window(v_learner,v_cutoff,v_study_key);
 return query select jsonb_build_object('schemaVersion',2,'recordType','subject',
  'subject',encode(sha256(convert_to(v_study_key || ':' || (v_learner::uuid)::text,'UTF8')),'hex'),
  'cutoff',v_cutoff::timestamptz)
where length(v_study_key)>=32;
 return query with decisions as (
  select id,decided_at,course_id,personal_learning
  from public.navigation_decisions
  where user_id=v_learner::uuid and decided_at between v_since::timestamptz and v_cutoff::timestamptz and jsonb_array_length(personal_learning)>0
), events as (
  select decision_id, occurred_at, event_id::text as tie,
    jsonb_build_object('kind',event_type,'scoped',scoped,'goalAssignment',goal_assignment_id,'selectionSource',selection_source,'path',path_id,'time',occurred_at) as event
  from public.personal_learning_interactions
  where user_id=v_learner::uuid and occurred_at between v_since::timestamptz and v_cutoff::timestamptz
  union all
  select decision_id,occurred_at,id::text,
    jsonb_build_object('kind','step','time',occurred_at,'path',path_id,'revision',path_revision,
      'step',step_id,'attempt',attempt_number,'outcome',outcome,'assessmentContext',assessment_context,'standards',criterion_refs,
      'clientDurationMs',client_duration_ms,'sequence',sequence)
  from public.micro_step_attempts where user_id=v_learner::uuid and occurred_at between v_since::timestamptz and v_cutoff::timestamptz
)
select jsonb_build_object('schemaVersion',1,'recordType','decision','decision',d.id,'at',d.decided_at,'course',d.course_id,
  'targets',(select jsonb_agg(jsonb_build_object('assignment',g->'assignmentId','current',g->'current'->'criterionId',
    'currentVersion',g->'current'->'version','recommended',g->'current'->'recommended'->'pathId',
    'activities',(select jsonb_agg(jsonb_build_object('path',a->'pathId','revision',a->'revision','method',a->'purpose') order by n)
      from jsonb_array_elements(g->'current'->'activities') with ordinality as options(a,n)),
    'route',g->'studyRoute','strategies',g->'strategies','standards',(select jsonb_agg(jsonb_build_object(
      'id',s->'criterionId','version',s->'version','blocked',s->'blocked','proofKind',s->'proof'->'kind',
      'observationCount',jsonb_array_length(s->'evidence'))) from jsonb_array_elements(g->'steps') s)))
    from jsonb_array_elements(d.personal_learning) g),
  'observations',coalesce((select jsonb_agg(event order by occurred_at,tie) from events e where e.decision_id=d.id),'[]'::jsonb))
from decisions d order by d.decided_at,d.id;
 return query select jsonb_build_object('schemaVersion',1,'recordType','step','at',occurred_at,
  'sequence',sequence,'decision',decision_id,'course',course_id,'path',path_id,'revision',path_revision,
  'step',step_id,'attempt',attempt_number,'outcome',outcome,'assessmentContext',assessment_context,'standards',criterion_refs,
  'clientDurationMs',client_duration_ms)
from public.micro_step_attempts where user_id=v_learner::uuid and occurred_at between v_since::timestamptz and v_cutoff::timestamptz
order by occurred_at,sequence;
 return query select jsonb_build_object('schemaVersion',1,'recordType','observation','at',recorded_at,
  'visit',visit_id,'ordinal',ordinal,'course',course_id,'path',path_id,'revision',path_revision,
  'step',step_id,'kind',kind,'visibleMs',visible_ms,'activeMs',active_ms,'clientAt',client_at)
from public.learning_step_observations where user_id=v_learner::uuid and recorded_at between v_since::timestamptz and v_cutoff::timestamptz
order by recorded_at,visit_id,ordinal;
 return query select jsonb_build_object('schemaVersion',1,'recordType','evaluation','at',evaluated_at,
  'attempt',attempt_id,'course',course_id,'assignment',assignment_id,'version',version,'outcome',outcome,
  'criteria',coalesce((select jsonb_agg(jsonb_build_object('id',item->'criterionId','version',item->'version','passed',item->'passed'))
    from jsonb_array_elements(feedback->'criterionReview') item),'[]'::jsonb))
from public.performance_results where user_id=v_learner::uuid and evaluated_at between v_since::timestamptz and v_cutoff::timestamptz
order by evaluated_at,id;
 return query select jsonb_build_object('schemaVersion',2,'recordType','workSubmission','at',submitted_at,
  'attempt',id,'number',attempt_number,'course',course_id,'assignment',assignment_id,'run',response->>'runId',
  'revision',response->'workflowSnapshot'->'revision','definitionHash',response->'workflowSnapshot'->>'definitionHash')
from public.learning_attempts where user_id=v_learner::uuid and submitted_at between v_since::timestamptz and v_cutoff::timestamptz order by submitted_at,id;
 return query select jsonb_build_object('schemaVersion',2,'recordType','withdrawal','at',withdrawn_at,'attempt',id)
from public.learning_attempts where user_id=v_learner::uuid and withdrawn_at between v_since::timestamptz and v_cutoff::timestamptz order by withdrawn_at,id;
 return query select jsonb_build_object('schemaVersion',2,'recordType','standardProof','at',p.recorded_at,'attempt',r.attempt_id,
  'result',p.result_id,'standard',p.criterion_id,'version',p.criterion_version)
from public.work_standard_proofs p join public.performance_results r on r.id=p.result_id
where r.user_id=v_learner::uuid and p.recorded_at between v_since::timestamptz and v_cutoff::timestamptz
order by p.recorded_at,p.result_id,p.criterion_id,p.criterion_version;
 return query select jsonb_build_object('schemaVersion',2,'recordType','workRun','at',e.occurred_at,
  'run',e.run_id,'sequence',e.seq,'event',e.type,'step',e.step_id,'attempt',e.attempt,'revision',r.revision)
from public.workflow_run_events e join public.workflow_live_runs r on r.run_id=e.run_id
where r.owner_user_id=v_learner::uuid and e.occurred_at between v_since::timestamptz and v_cutoff::timestamptz
order by e.occurred_at,e.run_id,e.seq;
 return query select jsonb_build_object('schemaVersion',2,'recordType','material','at',recorded_at,'course',course_id,
  'material',material_id,'segment',segment_id,'kind',kind) from public.material_reading_history
where user_id=v_learner::uuid and recorded_at between v_since::timestamptz and v_cutoff::timestamptz order by recorded_at,id;
 return query select jsonb_build_object('schemaVersion',2,'recordType','workRevision','at',created_at,'workflow',workflow_id,
  'revision',revision,'definitionHash',definition_hash) from public.workflow_revisions
where owner_user_id=v_learner::uuid and created_at between v_since::timestamptz and v_cutoff::timestamptz order by created_at,workflow_id,revision;
end $$;
revoke all on function public.research_export_rows(uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.research_export_rows(uuid,timestamptz,text) to service_role;
create table public.learning_research_exports(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.learning_research_consent(owner_id) on delete cascade,
 expires_at timestamptz not null, cutoff timestamptz not null, records jsonb not null
);
create index learning_research_exports_expiry on public.learning_research_exports(expires_at);
create index learning_research_exports_owner on public.learning_research_exports(owner_id);
alter table public.learning_research_exports enable row level security;
revoke all on public.learning_research_exports from public,anon,authenticated,service_role;

create function public.save_research_export(p_owner uuid,p_cutoff timestamptz,p_key text,p_until timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare expiry timestamptz; saved uuid;
begin
 select least(expires_at,p_until) into expiry from public.learning_research_consent where owner_id=p_owner and revoked_at is null for share;
 if expiry is null or p_until is null or expiry<=clock_timestamp() then raise exception 'export_expired';end if;
 insert into public.learning_research_exports(owner_id,expires_at,cutoff,records)
 select p_owner,expiry,p_cutoff,jsonb_agg(value order by pos) from public.research_export_rows(p_owner,p_cutoff,p_key) with ordinality rows(value,pos) returning id into saved;
 return saved;
end $$;
create function public.read_research_export(p_id uuid)
returns setof jsonb language sql stable security definer set search_path='' as $$
 select value from public.learning_research_exports e join public.learning_research_consent c on e.owner_id=c.owner_id
 cross join lateral jsonb_array_elements(e.records) with ordinality r(value,pos)
 where e.id=p_id and c.revoked_at is null and c.window_start<=e.cutoff and least(e.expires_at,c.expires_at)>now() order by pos
$$;
create function public.purge_expired_research_exports() returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin delete from public.learning_research_exports where expires_at<=clock_timestamp();get diagnostics n=row_count;return n;end $$;
create function public.invalidate_research_exports() returns trigger language plpgsql security definer set search_path='' as $$
begin delete from public.learning_research_exports where owner_id=new.owner_id;return new;end $$;
create trigger invalidate_research_exports after update of revoked_at,window_start,granted_at,expires_at on public.learning_research_consent
for each row when (old is distinct from new) execute function public.invalidate_research_exports();
revoke all on function public.save_research_export(uuid,timestamptz,text,timestamptz),public.read_research_export(uuid),public.purge_expired_research_exports(),public.invalidate_research_exports() from public,anon,authenticated;
grant execute on function public.save_research_export(uuid,timestamptz,text,timestamptz),public.read_research_export(uuid),public.purge_expired_research_exports() to service_role;
