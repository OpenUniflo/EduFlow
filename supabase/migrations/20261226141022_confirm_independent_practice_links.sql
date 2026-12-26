-- Practice navigation survives only through the approved draft and released
-- version. A link is never an assessment coverage or a permission grant.
-- Compare navigation pairs as a set. Repeated appearances in a chapter
-- cannot add an assessment or widen a student's task grant.
create function private.practice_map_links(p_map jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object('pointId',n->>'id','taskId',task)),'[]'::jsonb)
    from jsonb_array_elements(p_map->'chapters') h,
      jsonb_array_elements(h->'nodes') n,jsonb_array_elements(n->'practiceLinks') task
$$;
revoke all on function private.practice_map_links from public,anon,authenticated,service_role;

create function private.assert_practice_links(p_course text,p_previous jsonb,p_change jsonb)
returns void language plpgsql volatile set search_path='' as $$
declare
  move jsonb:=p_change->'practiceMove';
  saved jsonb:=p_previous->'previewRuntime';
  candidate jsonb:=p_change->'previewRuntime';
  links jsonb:=coalesce(p_change#>'{state,practiceLinks}','[]'::jsonb);
  old_links jsonb:=coalesce(p_previous#>'{state,practiceLinks}','[]'::jsonb);
  task text:=move->>'taskId';
  target text:=move->>'pointId';
begin
  if jsonb_typeof(links) is distinct from 'array' then raise invalid_parameter_value; end if;
  if move is not null then
    if move->'confirmed' is distinct from 'true'::jsonb or jsonb_typeof(move->'required') is distinct from 'boolean'
       or saved is null or saved#>>'{course,id}' is distinct from p_course or target is null or task is null
       or not exists(select from jsonb_array_elements(saved->'assignments') a
         where a->>'id'=task and a->>'courseId'=p_course and not a ? 'pointPlacement')
       or not exists(select from jsonb_array_elements(candidate->'assignments') a
         where a->>'id'=task and a->>'courseId'=p_course
           and a->'pointPlacement'=jsonb_build_object('nodeId',target,'required',move->'required'))
       or not exists(select from jsonb_array_elements(saved->'curriculumCoverages') c
         join jsonb_array_elements(saved->'lessons') l on l->>'id'=c->>'lessonId'
         join jsonb_array_elements(saved->'chapters') h on h->>'id'=l->>'chapterId'
         where c->>'nodeId'=target and h->>'id'<>'authoring-unassigned'
           and (not (p_previous->'state') ? 'openChapterIds'
           or p_previous#>'{state,openChapterIds}' ? (h->>'id')))
       or exists(select from jsonb_array_elements(saved->'assignmentCoverages') c where c->>'nodeId'=target)
       or (select count(distinct c->>'nodeId') from jsonb_array_elements(saved->'assignmentCoverages') c
           where c->>'assignmentId'=task)<2
       or exists(select from jsonb_array_elements(candidate->'assignmentCoverages') c where c->>'assignmentId'=task)
       then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
  end if;

  -- A direct call omitting the confirmation cannot replace multiple real
  -- assessments with a practice-only placement. A whole task may still be
  -- withdrawn, preserving earlier editions and their attempts.
  if exists(
    with coverage as (
      select c->>'assignmentId' id,c->>'nodeId' point
        from jsonb_array_elements(saved->'assignmentCoverages') c
      union all
      select c.assignment_id,c.node_id from public.assignment_coverages c
        where saved is null and c.course_id=p_course
    )
    select from jsonb_array_elements(candidate->'assignments') a
    where a ? 'pointPlacement' and a->>'id' is distinct from task
      and (select count(distinct c.point) from coverage c where c.id=a->>'id')>1)
    then raise sqlstate 'PT409' using message='practice_location_changed'; end if;

  if move is not null then
    if not exists(select from jsonb_array_elements(p_previous#>'{state,addedKnowledgeCandidates}') p
        where p->>'id'=target and not p ? 'copiedFrom' and btrim(p->>'title')<>'')
      and not exists(select from jsonb_array_elements(saved->'assignments') a
        where a#>>'{pointPlacement,nodeId}'=target)
      then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
    if not exists(select from jsonb_array_elements(candidate->'curriculumCoverages') c where c->>'nodeId'=target)
      or saved->'assignmentDependencies' is distinct from candidate->'assignmentDependencies'
      or saved->'curriculumCoverages' is distinct from candidate->'curriculumCoverages'
      or p_previous#>'{state,openChapterIds}' is distinct from p_change#>'{state,openChapterIds}'
      or p_previous#>'{state,addedDependencies}' is distinct from p_change#>'{state,addedDependencies}'
      or p_previous#>'{state,removedDependencyIds}' is distinct from p_change#>'{state,removedDependencyIds}'
      or exists(select from jsonb_array_elements(saved->'assignmentCoverages') c
        where c->>'assignmentId'=task and not links @> jsonb_build_array(
          jsonb_build_object('taskId',task,'pointId',c->>'nodeId')))
      then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
  end if;
  if p_previous is null and p_change ? 'practiceCopy' then
    -- Course copying rekeys local identifiers while retaining list order.
    -- Rebuild the permitted pairs from the source owner's locked draft.
    declare
      origin jsonb;
    begin
      select d.payload into origin from public.courses c,public.courses src
      join public.course_authoring_drafts d on d.course_id=src.id and d.author_user_id=src.author_user_id
      where c.id=p_course and src.author_user_id=c.author_user_id and c.class_scoped and src.class_scoped
        and src.id<>c.id and src.id=p_change#>>'{practiceCopy,courseId}'
        and d.revision::text=p_change#>>'{practiceCopy,revision}' for share of src,d;
      if origin is null then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
      select coalesce(jsonb_agg(distinct jsonb_build_object('taskId',dst->'id','pointId',cp->'nodeId')),'[]')
      into old_links from jsonb_array_elements(origin#>'{state,practiceLinks}') l
      join jsonb_array_elements(origin#>'{previewRuntime,assignments}') with ordinality a(src,i)
        on src->>'id'=l->>'taskId'
      join jsonb_array_elements(candidate->'assignments') with ordinality b(dst,j) on i=j
      join jsonb_array_elements(origin#>'{previewRuntime,curriculumCoverages}') with ordinality x(op,k)
        on op->>'nodeId'=l->>'pointId'
      join jsonb_array_elements(candidate->'curriculumCoverages') with ordinality y(cp,m) on k=m;
      if not (links @> old_links and old_links @> links)
        then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
    end;
  elsif p_previous is null then
    select private.practice_map_links(e.course_map) into old_links
      from public.courses c join private.platform_editions e on (e.course_id,e.revision)=(c.id,c.revision)
      where c.id=p_course and c.course_type='standard' and not c.class_scoped;
    old_links:=coalesce(old_links,'[]');
  end if;
  -- Retain navigation while both endpoints are still active. Removing a
  -- single chapter does not remove a point present in another chapter.
  if exists(select from jsonb_array_elements(old_links) l
      where not links @> jsonb_build_array(l) and exists(
        select from jsonb_array_elements(candidate->'assignments') a
        where a->>'id'=l->>'taskId' and a#>>'{pointPlacement,nodeId}'<>l->>'pointId'
            and exists(select from jsonb_array_elements(candidate->'curriculumCoverages') p
              where p->>'nodeId'=a#>>'{pointPlacement,nodeId}'))
      and exists(select from jsonb_array_elements(candidate->'curriculumCoverages') c
        where c->>'nodeId'=l->>'pointId'))
    then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
  if links='[]' then return; end if;
  if exists(select from jsonb_array_elements(links) l group by l having count(*)>1)
    or exists(select from jsonb_array_elements(links) l
      where not exists(select from jsonb_array_elements(candidate->'assignments') a
          where a->>'id'=l->>'taskId' and a#>>'{pointPlacement,nodeId}'<>l->>'pointId'
            and exists(select from jsonb_array_elements(candidate->'curriculumCoverages') p
              where p->>'nodeId'=a#>>'{pointPlacement,nodeId}'))
        or not exists(select from jsonb_array_elements(candidate->'curriculumCoverages') c
          where c->>'nodeId'=l->>'pointId')
        or not (old_links @> jsonb_build_array(l)
          or (task is not null and l->>'taskId'=task and exists(
            select from jsonb_array_elements(saved->'assignmentCoverages') c
              where c->>'assignmentId'=task and c->>'nodeId'=l->>'pointId'))
          ))
    then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
end $$;
revoke all on function private.assert_practice_links from public,anon,authenticated,service_role;

create function private.assert_issued_links(p_saved jsonb,p_map jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare
  actual jsonb:=private.practice_map_links(p_map);
  declared jsonb:=coalesce(p_saved#>'{state,practiceLinks}','[]'::jsonb);
  scoped jsonb;
begin
  if actual='[]' and declared='[]' then return; end if;
  with points as (
    select n as point from jsonb_array_elements(p_map->'chapters') h,jsonb_array_elements(h->'nodes') n
  )
  select coalesce(jsonb_agg(l),'[]') into scoped from jsonb_array_elements(declared) l
    where exists(select from points p where p.point->>'id'=l->>'pointId')
      and exists(select from points p,jsonb_array_elements(p.point->'tasks') t,
          jsonb_array_elements(p_saved#>'{previewRuntime,assignments}') a
        where t->>'id'=l->>'taskId' and t->'practiceOnly'='true' and a->>'id'=t->>'id'
          and a#>>'{pointPlacement,nodeId}'=p.point->>'id' and p.point->>'id'<>l->>'pointId');
  if not (actual @> scoped and scoped @> actual)
    then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
end $$;
revoke all on function private.assert_issued_links from public,anon,authenticated,service_role;

create function private.check_class_practice_links() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform private.assert_issued_links((select d.payload from public.course_authoring_drafts d
    where d.course_id=new.course_id and d.revision=new.revision),new.course_map);
  return new;
end $$;
revoke all on function private.check_class_practice_links from public,anon,authenticated,service_role;
create trigger check_class_practice_links after insert on public.class_course_editions
  for each row execute function private.check_class_practice_links();

-- Preserve the existing owner, revision, and publication locks. Only the
-- navigation entries are persisted. Never reuse a confirmation on a retry.
do $$
declare
  saving text:=pg_get_functiondef('public.save_course_draft(uuid,text,integer,jsonb)'::regprocedure);
  issuing text:=pg_get_functiondef('private.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb)'::regprocedure);
  catalog text:=pg_get_functiondef('public.publish_persisted_edition(text,uuid,text,jsonb,jsonb)'::regprocedure);
  save_hook text:='next_payload:=p_change;';
  issue_hook text:='select r.revision into strict revision from public.publish_task_projection(';
  catalog_hook text:='source:=public.persisted_release_source(p_course,p_actor);';
begin
  if array_length(string_to_array(saving,save_hook),1)<>2
    or array_length(string_to_array(issuing,issue_hook),1)<>2
    or array_length(string_to_array(catalog,catalog_hook),1)<>2
    then raise exception 'Unexpected practice command'; end if;
  execute replace(saving,save_hook,$save$if p_change->'platformPointVersion'='1' or p_change->'classPointVersion'='1' then
      perform private.assert_practice_links(p_course,d.payload,p_change);
    elsif p_change ?| array['practiceMove','practiceCopy'] or p_change#>'{state,practiceLinks}' is not null
      or coalesce(d.payload#>'{state,practiceLinks}','[]'::jsonb)<>'[]'
      or (d.course_id is null and exists(select from private.platform_editions e
        where (e.course_id,e.revision)=(c.id,c.revision) and private.practice_map_links(e.course_map)<>'[]'))
      then raise sqlstate 'PT409' using message='practice_location_changed';
    end if;
    next_payload:=p_change-'practiceMove'-'practiceCopy';$save$);
  execute replace(issuing,issue_hook,$issue$perform private.assert_issued_links(payload,p_map);
  $issue$||issue_hook);
  execute replace(catalog,catalog_hook,catalog_hook||$catalog$
  if not (private.practice_map_links(source->'map') @> private.practice_map_links(p_map)
      and private.practice_map_links(p_map) @> private.practice_map_links(source->'map'))
    then raise sqlstate 'PT409' using message='practice_location_changed'; end if;$catalog$);
end $$;
notify pgrst,'reload schema';
