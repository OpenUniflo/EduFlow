-- Post-upgrade, read only. Compare the single JSON result on each side of
-- restore/replay. No names, learner identifiers, raw submissions or answers.
-- Reconcile the original task, not a delivery per learner or today's task of
-- the same name. Legacy maps stored order in arrays, before teaching.lessons.
-- This is a private audit of positions only, never grounds for a new grant.
with class_sources as (
  select r.class_id,r.course_id,r.draft_revision::text as revision,r.task_id,r.round_id,r.id release_id,
    e.course_map
  from public.class_task_releases r
  left join public.class_course_editions e on (e.course_id,e.revision)=(r.course_id,r.draft_revision)
  where jsonb_typeof(e.course_map->'teaching') is distinct from 'object'
), map_tasks as (
  select class_id,course_id,revision,t->>'id' task_id,
    jsonb_agg(jsonb_build_object('chapterId',chapter_id,'chapterOrdinal',ci,
      'pointId',point_id,'pointOrdinal',ni,'taskOrdinal',ti) order by ci,ni,ti) positions,
    bool_and(nullif(btrim(chapter_id),'') is not null and nullif(btrim(point_id),'') is not null) valid
  from (select distinct class_id,course_id,revision,course_map from class_sources) e
    cross join lateral jsonb_path_query(course_map,'strict $.chapters[*]','{}',true) with ordinality chapters(ch,ci)
    cross join lateral jsonb_path_query(ch,'strict $.nodes[*]','{}',true) with ordinality points(n,ni)
    cross join lateral jsonb_path_query(n,'strict $.tasks[*]','{}',true) with ordinality tasks(t,ti)
    cross join lateral (select
      case when jsonb_typeof(ch->'id')='string' then ch->>'id' end chapter_id,
      case when jsonb_typeof(n->'id')='string' then n->>'id' end point_id) ids
  where jsonb_typeof(t->'id')='string'
  group by class_id,course_id,revision,t->>'id'
), platform_sources as materialized (
  -- An unfrozen current catalog is a separate source, never evidence about
  -- an earlier edition. No draft or private unassigned practice is included.
  select course_id,revision,'frozen' as origin,content from private.platform_editions
    where jsonb_typeof(course_map->'teaching') is distinct from 'object'
  union all
  select c.id,c.revision,'catalog',private.platform_content(c.id)
  from public.courses c where c.course_type='standard' and not c.class_scoped and c.lifecycle='published'
    and not exists(select from private.platform_editions e where (e.course_id,e.revision)=(c.id,c.revision))
), legacy_tasks as (
  select 'class' as origin,class_id,course_id,revision,task_id,round_id,release_id,null::jsonb task_order,positions,
    case when release_id is null then 'not-issued'
      when r.course_map is null then 'missing-edition'
      when positions is null then 'missing-from-map'
      when not valid then 'invalid-position' end as issue
  from class_sources r full join map_tasks using(class_id,course_id,revision,task_id)
  union all
  select origin,null,course_id,revision,a->>'id',null,null,a->'display_order',p.positions,
    case when (content#>>'{courses,id}',content#>>'{courses,revision}',a->>'course_id')
        is distinct from (course_id,revision,course_id) then 'invalid-source'
      when p.positions is null then 'unplaced'
      when p.invalid or (p.placed and p.covered) then 'invalid-coverage' end
  from platform_sources
    cross join lateral jsonb_path_query(content,'strict $.course_assignments[*]','{}',true) a
    cross join lateral (
      select jsonb_agg(jsonb_build_object('chapterId',ch->>'id','chapterOrder',ch->'display_order',
        'lessonId',l->>'id','lessonOrder',l->'display_order','positionId',cc->>'id',
        'pointId',link.node_id,'pointOrder',cc->'display_order',
        'required',link.required) order by ch->'display_order',l->'display_order',cc->'display_order',cc->>'id',link.node_id) positions,
        bool_or(ch is null or cc is null or l is null) invalid,
        bool_or(link.placement) placed,bool_or(not link.placement) covered
      from (
        select case when jsonb_typeof(a#>'{point_placement,nodeId}')='string'
          then a#>>'{point_placement,nodeId}' end node_id,
          case when jsonb_typeof(a#>'{point_placement,required}')='boolean' then a#>'{point_placement,required}' end required,
          true placement
          where a->'point_placement'<>'null'::jsonb
        union all
        select ac->>'node_id',ac->'required',false
        from jsonb_path_query(content,'strict $.assignment_coverages[*]','{}',true) ac
        where ac->>'course_id'=course_id and ac->>'assignment_id'=a->>'id'
      ) link
      left join lateral jsonb_path_query(content,'strict $.curriculum_coverages[*]','{}',true) cc
        on cc->>'course_id'=course_id and cc->>'node_id'=link.node_id
      left join lateral jsonb_path_query(content,'strict $.curriculum_lessons[*]','{}',true) l
        on l->>'course_id'=course_id and l->>'id'=cc->>'lesson_id'
      left join lateral jsonb_path_query(content,'strict $.curriculum_chapters[*]','{}',true) ch
        on ch->>'course_id'=course_id and ch->>'id'=l->>'chapter_id'
    ) p
), task_audit as (
  select origin,class_id,course_id,revision,task_id,round_id,release_id,task_order,
    coalesce(positions,'[]'::jsonb) positions,
    coalesce(issue,case when jsonb_array_length(positions)>1 then 'ambiguous' end) reason
  from legacy_tasks
), class_history as (
  select s.id,d.student_id,r.class_id,r.course_id,r.draft_revision,d.round_id,r.task_id,s.status,
    s.withdrawn_at is not null withdrawn, v.id is not null visible,
    s.artifact is null legacy,
    s.artifact is not null and s.artifact_digest is distinct from
      encode(sha256(convert_to(s.artifact::text,'UTF8')),'hex') invalid_digest,
    r.id is null or r.round_id is distinct from d.round_id invalid_delivery,
    s.status in ('accepted','needs_revision') and l.submission_id is null unattributed
  from public.class_task_submissions s
  left join public.class_task_deliveries d on d.id=s.delivery_id
  left join public.visible_class_deliveries v on v.id=d.id
  left join public.class_task_releases r on r.id=d.release_id
  left join private.class_review_log l on l.submission_id=s.id
), receipt_groups as (
  select class_id,course_id,draft_revision,round_id,task_id,status,withdrawn,visible,count(*) total
  from class_history group by 1,2,3,4,5,6,7,8
), results as (
  select r.id,a.id is null or (a.course_id,a.assignment_id,a.user_id)
    is distinct from (r.course_id,r.assignment_id,r.user_id) invalid_owner
  from public.performance_results r left join public.learning_attempts a on a.id=r.attempt_id
), outputs as (
  select o.id, o.revoked_at is not null revoked,
    o.digest is distinct from encode(sha256(convert_to(b.body::text,'UTF8')),'hex')
      or o.platform_id is distinct from b.platform_id invalid_digest,
    coalesce(d.student_id,p.student_id) owner_id,coalesce(r.course_id,p.course_id) course_id,
    r.class_id,p.id is not null platform
  from private.practice_outputs o
  left join private.practice_output_bodies b on b.delivery_id=o.delivery_id and b.digest=o.digest
  left join private.platform_output_scopes p on p.id=o.platform_id and p.release_id=o.release_id
  left join public.class_task_deliveries d on o.platform_id is null and d.id=o.delivery_id and d.release_id=o.release_id
  left join public.class_task_releases r on r.id=d.release_id
), refs as (
  select h.class_id,h.course_id,h.student_id owner_id,i.snapshot_id,false platform
  from private.submission_output_references i left join class_history h on h.id=i.submission_id
  union all
  select null,a.course_id,a.user_id,i.snapshot_id,true
  from private.platform_submission_inputs i left join public.learning_attempts a on a.id=i.attempt_id
), scope_errors as (
  select count(*) bad from refs r left join outputs o on o.id=r.snapshot_id
  where o.owner_id is null or (o.class_id,o.course_id,o.owner_id,o.platform)
    is distinct from (r.class_id,r.course_id,r.owner_id,r.platform)
), progress as (
  select distinct student_id from public.class_course_access
), issued as (
  select m.* from progress x cross join lateral public.class_issued_micro_progress(x.student_id) m
)
select jsonb_build_object(
  'legacyTaskPositions',(select coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object(
    'decision',case when reason is null or reason='not-issued' then 'history-only' else 'review' end)
    order by origin,class_id,course_id,revision,task_order,task_id,round_id,release_id),'[]') from task_audit t),
  'class', (select jsonb_build_object('receipts',count(*),'withdrawn',count(*) filter(where withdrawn),
    'visible',count(*) filter(where visible),'legacy',count(*) filter(where legacy),
    'withoutAttribution',count(*) filter(where unattributed),
    'invalid',count(*) filter(where invalid_digest or invalid_delivery)) from class_history),
  'receiptGroups',(select count(*) from receipt_groups),
  'receiptDigest',(select encode(sha256(convert_to(coalesce(string_agg(to_jsonb(g)::text,'|' order by
    to_jsonb(g)::text),''),'UTF8')),'hex') from receipt_groups g),
  'platform',(select jsonb_build_object('attempts',count(*),'withdrawn',count(a.withdrawn_at),
    'legacy',count(*) filter(where t.attempt_id is null)) from public.learning_attempts a
    left join private.platform_attempt_terms t on t.attempt_id=a.id),
  'evaluations',(select count(*) from results),'evaluationMismatch',(select count(*) from results where invalid_owner),
  'outputs',(select jsonb_build_object('versions',count(*),'revoked',count(*) filter(where revoked),
    'invalid',count(*) filter(where invalid_digest or owner_id is null)) from outputs),
  'references',(select count(*) from refs),'invalidReferences',(select bad from scope_errors),
  'visibleDeliveries',(select count(*) from public.visible_class_deliveries),
  'visiblePositions',(select count(*) from public.class_map_points),
  'issuedMicro',(select jsonb_build_object('paths',count(*),'complete',count(completed_at),
    'unavailable',count(*) filter(where not available and completed_at is null)) from issued),
  'reading',(select count(*) from public.visible_class_readings),
  'evidence',(select count(*) from public.knowledge_evidence)
) as reconciliation;
