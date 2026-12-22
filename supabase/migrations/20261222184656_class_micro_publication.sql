-- A later edition can replace a required activity while an older class keeps
-- its own frozen version. Enforce uniqueness per edition in the pin trigger.
alter table public.micro_learning_paths add column class_edition boolean not null default false;
create unique index micro_required_context_v2 on public.micro_learning_paths
  (knowledge_id,coalesce(course_id,'')) where mode='learn' and status='published' and required and not class_edition;
drop index public.micro_learning_paths_one_required_learn_per_context_idx;
alter index public.micro_required_context_v2 rename to micro_learning_paths_one_required_learn_per_context_idx;

-- Reuse the platform path/unit/step writer. A class position is an alternative
-- to curriculum coverage only inside the current locked publication.
do $$
declare src text;
begin
  select pg_get_functiondef('private.publish_micro_edits(text,jsonb)'::regprocedure) into src;
  src:=replace(src,
    'or not exists(select from public.curriculum_coverages where course_id=p_course and node_id=item->>''knowledgeId'')',
    $body$or (not exists(select from public.curriculum_coverages where course_id=p_course and node_id=item->>'knowledgeId')
      and not exists(select from public.class_course_point_positions cp
        join public.courses c on c.id=cp.course_id and c.class_scoped
        join public.knowledge_node_revisions nr on nr.id=cp.node_revision_id
        where cp.course_id=p_course and nr.node_id=item->>'knowledgeId' and cp.revision=(draft->>'issuedRevision')::integer))$body$);
  src:=replace(src,'estimated_minutes,required,status,revision)','estimated_minutes,required,status,revision,class_edition)');
  src:=replace(src,'''published'',1);','''published'',1,exists(select from public.courses where id=p_course and class_scoped));');
  if strpos(src,'issuedRevision')=0 or strpos(src,'revision,class_edition')=0 or strpos(src,'1,exists(select from public.courses')=0
    then raise exception 'Unexpected Micro writer'; end if;
  execute src;
end $$;

create function private.materialize_class_micro(p_course text,p_revision integer,p_node text,approved jsonb)
returns void language plpgsql set search_path='' as $$
declare paths jsonb; item jsonb; spec jsonb; unit jsonb; step jsonb; path_id text;
  units jsonb; steps jsonb; uid text; required_count integer:=0;
begin
  select d.payload#>'{state,microPaths}' into strict paths from public.course_authoring_drafts d
    where d.course_id=p_course and d.revision=p_revision;
  for spec in select value from jsonb_array_elements(approved) where value->>'pointId'=p_node loop
    path_id:=spec->>'id';
    select value into strict item from jsonb_array_elements(paths)
      where value->>'knowledgeId'=p_node and value->>'id'=spec->>'draftId';
    if path_id is null or path_id !~ '^cm-[0-9a-f]{64}$' or item->>'mode' is distinct from 'learn'
      or item->>'courseId' is distinct from p_course or item->>'scope' is distinct from 'course'
      then raise invalid_parameter_value; end if;
    if coalesce((item->>'required')::boolean,true) then required_count:=required_count+1; end if;
    if required_count>1 then raise invalid_parameter_value; end if;
    if exists(select from public.micro_learning_paths p where p.id=path_id and p.class_edition
      and p.course_id=p_course and p.knowledge_id=p_node and p.status='published') then continue; end if;
    units:='[]';
    for unit in select value from jsonb_array_elements(item->'units') loop
      uid:=path_id||'-u'||jsonb_array_length(units);
      steps:='[]';
      for step in select value from jsonb_array_elements(unit->'steps') loop
        if step ? 'transition' then raise invalid_parameter_value; end if;
        steps:=steps||jsonb_build_array(step||jsonb_build_object('id',uid||'-s'||jsonb_array_length(steps)));
      end loop;
      units:=units||jsonb_build_array(unit||jsonb_build_object('id',uid,'pathId',path_id,'steps',steps));
    end loop;
    item:=item||jsonb_build_object('id',path_id,'units',units);
    perform private.publish_micro_edits(p_course,jsonb_build_object('issuedRevision',p_revision,
      'microEdits',jsonb_build_array(jsonb_build_object('id',path_id)),'microPaths',jsonb_build_array(item)));
  end loop;
end $$;
revoke all on function private.materialize_class_micro from public,anon,authenticated,service_role;

do $$
declare src text;
begin
  select pg_get_functiondef('private.pin_class_micro_steps()'::regprocedure) into src;
  src:=replace(src,'if approved is null then return new; end if;',
    $pin$if approved is null then return new; end if;
    if exists(select from public.courses where id=new.course_id and class_scoped) then
      perform private.materialize_class_micro(new.course_id,new.revision,source_node,approved);
    end if;$pin$);
  src:=replace(src,'n.id=p.knowledge_id and n.scope=''global'' and n.status=''active''',
    'n.id=p.knowledge_id and (n.scope=''global'' or (n.scope=''user'' and c.class_scoped and n.owner_id=c.author_user_id::text)) and n.status=''active''');
  src:=replace(src,'not c.class_scoped and c.course_type=''standard'' and c.lifecycle=''published''',
    'c.course_type=''standard'' and ((not c.class_scoped and not p.class_edition and c.lifecycle=''published'')
      or (c.class_scoped and p.class_edition and c.lifecycle<>''archived''))');
  if strpos(src,'materialize_class_micro')=0 or strpos(src,'c.class_scoped and p.class_edition')=0
    or strpos(src,'n.owner_id=c.author_user_id')=0 then raise exception 'Unexpected class pin function'; end if;
  execute src;
end $$;
notify pgrst,'reload schema';
