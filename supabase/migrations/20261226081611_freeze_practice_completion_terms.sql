-- Physical restores and archived rows keep their recorded terms. Validate the
-- two publication transactions after their existing authorization and locks.
-- Expand the same check in the invoker and definer without adding an RPC or
-- granting access to the private schema.
do $migration$
declare
  body text; marker text; statement text;
  guard constant text := $checks$
  if jsonb_typeof(p_map->'chapters') is distinct from 'array' or jsonb_typeof(p_tasks) is distinct from 'array'
    then raise invalid_parameter_value; end if;
  if exists(
    with original as (
      select item->'id' as id,item->%1$L as rule from jsonb_array_elements(%2$s) item
    ), overlay as (
      select item->'id' as id,item->'completionCriterion' as rule from jsonb_array_elements(%3$s) item
      where item ? 'completionCriterion'
    ), positions as (
      select distinct item->'id' as id,item->'completionCriterion' as rule
      from jsonb_array_elements(p_map->'chapters') chapter,
        jsonb_array_elements(chapter->'nodes') point,jsonb_array_elements(point->'tasks') item
    ), issued as (
      select item->'id' as id,item->'completionCriterion' as rule from jsonb_array_elements(p_tasks) item
    )
    select from positions p left join original o using(id) left join overlay a using(id)
      where jsonb_typeof(p.id) is distinct from 'string'
        or (p.rule in ('"submitted"'::jsonb,'"accepted"'::jsonb)) is not true
        or p.rule is distinct from o.rule or (a.id is not null and p.rule is distinct from a.rule)
    union all
    select from issued i left join positions p using(id)
      where p.id is null or p.rule is distinct from i.rule
    union all
    -- A class release may issue a subset of tasks. A platform edition is complete.
    select from original o left join issued i using(id) where %4$s and i.id is null
  ) then raise exception 'practice_completion_unconfirmed' using errcode='23514'; end if;
$checks$;
begin
  body:=pg_get_functiondef('public.publish_class_tasks(uuid,uuid,text,integer,jsonb,jsonb,text,uuid[],uuid)'::regprocedure);
  marker:=' insert into public.class_course_editions values(p_course,p_revision,p_map) on conflict do nothing;';
  if position(marker in body)=0 or position('declare task jsonb;' in body)=0 or
    position('perform 1 from public.course_authoring_drafts where course_id=p_course and revision=p_revision and author_user_id=p_actor for share;' in body)=0
    then raise exception 'Unexpected class publication lock'; end if;
  body:=replace(body,'declare task jsonb;','declare locked_draft jsonb; task jsonb;');
  body:=replace(body,'perform 1 from public.course_authoring_drafts where',
    'select payload into locked_draft from public.course_authoring_drafts where');
  statement:=format(guard,'completionCriterion',$ref$locked_draft#>'{previewRuntime,assignments}'$ref$,
    $ref$locked_draft#>'{state,assignments}'$ref$,'false');
  body:=replace(body,marker,statement||marker||$check$
  if not exists(select from public.class_course_editions e where e.course_id=p_course and e.revision=p_revision
    and e.course_map=p_map) then raise serialization_failure; end if;
$check$);
  marker:='and r.round_id=publish_class_tasks.round_id and r.draft_revision=p_revision;';
  if position(marker in body)=0 then raise exception 'Unexpected class release identity'; end if;
  execute replace(body,marker,$check$and r.round_id=publish_class_tasks.round_id and r.draft_revision=p_revision
     and r.requirements->'completionCriterion'=task->'completionCriterion';$check$);

  -- The old edition is captured with a null map internally, before replacement.
  -- Both standard draft publication and reactivation supply a real map.
  body:=pg_get_functiondef('private.freeze_platform_edition(text,jsonb,jsonb)'::regprocedure);
  marker:='  payload:=private.platform_content(p_course);';
  if position(marker in body)=0 then raise exception 'Unexpected platform release source'; end if;
  statement:=format(guard,'completion_criterion',$ref$payload->'course_assignments'$ref$,'null::jsonb','true');
  execute replace(body,marker,marker||' if p_map is not null then '||statement||' end if;');

  -- Personal publications have no platform edition. The projection still has
  -- to agree with the locked runtime and any explicit authoring override.
  body:=pg_get_functiondef('public.publish_task_projection(text,integer,uuid,jsonb)'::regprocedure);
  marker:=$ref$select d.payload->'previewRuntime' into strict saved$ref$;
  if position(marker in body)=0 or position('saved jsonb;' in body)=0 or
    position('where not exists(select from jsonb_array_elements(saved->' in body)=0
    then raise exception 'Unexpected platform task projection'; end if;
  body:=replace(body,'saved jsonb;','saved jsonb; overrides jsonb;');
  body:=replace(body,marker,$ref$select d.payload->'previewRuntime',d.payload#>'{state,assignments}' into strict saved,overrides$ref$);
  execute replace(body,$ref$where not exists(select from jsonb_array_elements(saved->'assignments') original$ref$,
    $check$where (task->'completionCriterion' in ('"submitted"'::jsonb,'"accepted"'::jsonb)) is not true
       or exists(select from jsonb_array_elements(overrides) o where o->>'id'=task->>'id'
         and o ? 'completionCriterion' and o->'completionCriterion' is distinct from task->'completionCriterion')
       or not exists(select from jsonb_array_elements(saved->'assignments') original$check$);
end $migration$;
