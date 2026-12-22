-- Publish only explicitly edited course paths. An omitted, unplaced or archived
-- path must never be swept up by an unrelated change in the same course.
create function private.publish_micro_edits(p_course text, draft jsonb)
returns void language plpgsql set search_path='' as $$
declare
  item jsonb; unit jsonb; step jsonb; step_position integer;
  change jsonb; prior public.micro_learning_paths%rowtype;
  edits jsonb:=draft->'microEdits';
begin
  if jsonb_typeof(edits) is distinct from 'array' or jsonb_array_length(edits)=0
    or exists(select from jsonb_array_elements(edits) e group by e->>'id' having count(*)>1)
    or jsonb_typeof(draft->'microPaths') is distinct from 'array'
    or exists(select from jsonb_array_elements(draft->'microPaths') p group by p->>'id' having count(*)>1)
    then raise exception 'micro_edit_scope_required' using errcode='PT409'; end if;
  -- Retire explicitly removed versions before checking the unique required path.
  for change in select value from jsonb_array_elements(edits)
    order by (value->>'archive'='true') desc nulls last, value->>'id' loop
    select * into prior from public.micro_learning_paths where id=change->>'id' for update;
    if (prior.id is not null and (prior.course_id is distinct from p_course or prior.status='archived'))
      or (change->>'revision')::integer is distinct from prior.revision
      then raise exception 'micro_edit_conflict' using errcode='PT409'; end if;
    select value into item from jsonb_array_elements(draft->'microPaths') where value->>'id'=change->>'id';
    if change->>'archive'='true' then
      if prior.id is null or item is not null then raise exception 'micro_edit_conflict' using errcode='PT409'; end if;
      if exists(select from private.class_micro_steps f
          join public.class_course_access a on (a.course_id,a.revision)=(f.course_id,f.revision)
          where f.path_id=prior.id)
        or exists(select from public.course_action_bindings where micro_path_id=prior.id and available)
        then raise exception 'micro_active_grant' using errcode='PT409'; end if;
      update public.micro_learning_paths set status='archived',updated_at=now() where id=prior.id;
      continue;
    end if;
    if item is null or item->>'scope' is distinct from 'course' or item->>'courseId' is distinct from p_course
      or (prior.id is not null and prior.knowledge_id is distinct from item->>'knowledgeId')
      or not exists(select from public.curriculum_coverages where course_id=p_course and node_id=item->>'knowledgeId')
      then raise exception 'micro_edit_position' using errcode='PT409'; end if;
    if prior.id is not null then
      -- A version with real evidence stays readable. The teacher can archive it
      -- and add a replacement with its own IDs in this same draft.
      if exists(select from public.user_micro_path_progress where path_id=prior.id)
        or exists(select from public.user_micro_unit_progress where path_id=prior.id)
        or exists(select from public.micro_step_attempts where path_id=prior.id)
        or exists(select from public.course_action_bindings where micro_path_id=prior.id)
        or exists(select from public.edge_action_runs where micro_path_id=prior.id)
        or exists(select from private.class_micro_steps where path_id=prior.id)
        then raise exception 'micro_version_in_use' using errcode='PT409'; end if;
      delete from public.micro_units where path_id=prior.id;
      update public.micro_learning_paths set title=item->>'title',description=nullif(item->>'description',''),
        mode=item->>'mode',estimated_minutes=(item->>'estimatedMinutes')::integer,
        required=coalesce((item->>'required')::boolean,true),status='published',revision=prior.revision+1,
        updated_at=now() where id=prior.id;
    else
      insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,description,mode,estimated_minutes,required,status,revision)
      values(item->>'id',item->>'knowledgeId',p_course,'course',item->>'title',nullif(item->>'description',''),item->>'mode',
        (item->>'estimatedMinutes')::integer,coalesce((item->>'required')::boolean,true),'published',1);
    end if;
      for unit in select value from jsonb_array_elements(coalesce(item->'units','[]'::jsonb)) loop
        insert into public.micro_units(id,path_id,title,description,position,estimated_minutes,required)
        values(unit->>'id',item->>'id',unit->>'title',nullif(unit->>'description',''),(unit->>'position')::integer,(unit->>'estimatedMinutes')::integer,coalesce((unit->>'required')::boolean,true));
        for step, step_position in select value, ordinal - 1 from jsonb_array_elements(coalesce(unit->'steps','[]'::jsonb)) with ordinality as steps(value, ordinal) loop
          insert into public.micro_steps(id,unit_id,position,kind,title,content,interaction,success_feedback,retry_feedback,transition)
          values(step->>'id',unit->>'id',step_position,step->>'kind',step->>'title',step->>'body',step->'interaction',nullif(step->>'successFeedback',''),nullif(step->>'retryFeedback',''),step->'transition');
        end loop;
      end loop;
  end loop;
end $$;
revoke all on function private.publish_micro_edits(text,jsonb) from public,anon,authenticated,service_role;

-- Preserve all other publication code and its existing service-only ACL.
do $migration$
declare
  fn regprocedure:='public.publish_course_authoring_draft(text,integer)'::regprocedure;
  body text:=pg_get_functiondef(fn);
  start_at int:=strpos(body,'    delete from micro_learning_paths where course_id=p_course_id;');
  end_at int:=strpos(body,'  insert into micro_step_criteria(');
begin
  if (select md5(prosrc) from pg_proc where oid=fn)<>'c932df62bbb258cdc9fbf3bb6803d43d'
    or start_at=0 or end_at<=start_at then raise exception 'Unexpected publication implementation'; end if;
  body:=left(body,start_at-1)||$patch$    perform private.publish_micro_edits(p_course_id,draft_payload->'state');
  end if;

$patch$||substr(body,end_at);
  -- No restoration from live progress is necessary. Changed paths with
  -- progress cannot be replaced, and unchanged paths are never deleted.
  start_at:=strpos(body,'  select coalesce(jsonb_agg(to_jsonb(progress))');
  end_at:=strpos(body,'  select coalesce(jsonb_agg(jsonb_build_object(''mapping''');
  if start_at=0 or end_at<=start_at then raise exception 'Unexpected progress capture'; end if;
  execute left(body,start_at-1)||substr(body,end_at);
end $migration$;
notify pgrst,'reload schema';
