-- A reference fixes the original Learn paths when the author adopts a point
-- revision, including an explicitly empty collection. The same approved source
-- backs a public edition and any class issue of that course. Private documents
-- and assessment digests are never accepted from a map or returned to a client.
create table private.course_reference_micro(
  course_id text not null references public.courses(id) on delete cascade,
  node_id text not null,
  node_revision text not null,
  draft_revision int not null check(draft_revision>=0),
  paths jsonb not null check(jsonb_typeof(paths)='array'),
  basis jsonb not null check(jsonb_typeof(basis)='object'),
  primary key(course_id,node_id,node_revision)
);
alter table private.course_reference_micro enable row level security;
revoke all on private.course_reference_micro from public,anon,authenticated,service_role;

-- This view has no API grants. An optional path, too, must be recoverable
-- from the approved version, not from whichever path is live when reissued.
create view private.global_micro_documents as
select p.id,p.knowledge_id,p.revision,p.required,
  to_jsonb(p)||jsonb_build_object('units',(
    select jsonb_agg(to_jsonb(u)||jsonb_build_object('steps',(
      select jsonb_agg(to_jsonb(s) order by s.position,s.id) from public.micro_steps s where s.unit_id=u.id
    )) order by u.position,u.id) from public.micro_units u where u.path_id=p.id
  )) as document
from public.micro_learning_paths p
where p.status='published' and not p.class_edition and p.mode='learn' and p.scope='global' and p.course_id is null;
revoke all on private.global_micro_documents from public,anon,authenticated,service_role;

-- Only exact, still published ordinary steps can establish a new binding.
-- A legacy definition without its evaluator must never adopt a current H5P
-- package or a current rule attached through a separate criterion row.
create function private.base_micro_basis(p_node text,p_paths jsonb,p_legacy boolean)
returns jsonb language sql stable set search_path='' as $$
  select case when bool_and((p.id is not null and p.document=path and v.content_digest is not null
    and v.rule_digest is not null and (not p_legacy or ((step#>>'{interaction,type}') is distinct from 'h5p'
      and not exists(select from public.micro_step_criteria k where k.step_id=step->>'id')))) is true) is not false
    then coalesce(jsonb_object_agg(step->>'id',jsonb_build_array(p.id,unit->>'id',p.revision,
      encode(v.content_digest,'hex'),encode(v.rule_digest,'hex'))) filter(where v.step_id is not null),'{}') end
  from jsonb_array_elements(p_paths) path
  left join private.global_micro_documents p on p.id=path->>'id' and p.knowledge_id=p_node
  left join lateral jsonb_array_elements(case when jsonb_typeof(path->'units')='array' then path->'units' else '[]' end) unit
    on unit->'required'='true'
  left join lateral jsonb_array_elements(case when jsonb_typeof(unit->'steps')='array' then unit->'steps' else '[]' end) step on true
  left join private.micro_step_versions v on v.path_id=p.id and v.path_revision=p.revision
    and v.unit_id=unit->>'id' and v.step_id=step->>'id'
$$;
revoke all on function private.base_micro_basis(text,jsonb,boolean) from public,anon,authenticated,service_role;

-- The first catalog publication may adopt current sources only for an
-- observed new draft. A retired identity keeps a tombstone across deletion.
-- No pre-existing course is marked new by this migration.
create table private.catalog_origins(
  course_id text primary key, creation_xid xid8, import_stamp bytea
);
alter table private.catalog_origins enable row level security;
revoke all on private.catalog_origins from public,anon,authenticated,service_role;

create function private.capture_catalog_origin() returns trigger
language plpgsql security definer set search_path='' as $$
declare id text;
begin
  if tg_table_name='course_authoring_drafts' then id:=new.course_id;
  elsif tg_op='INSERT' then
    insert into private.catalog_origins(course_id,creation_xid)
      values(new.id,case when new.lifecycle='draft' and new.source_course_id is null and not new.class_scoped and new.course_type='standard'
        then pg_current_xact_id() end) on conflict do nothing;
    return new;
  elsif tg_op='UPDATE' then
    if (old.id,old.source_course_id,old.author_user_id,old.course_type,old.class_scoped,old.lifecycle)
        is not distinct from (new.id,new.source_course_id,new.author_user_id,new.course_type,new.class_scoped,new.lifecycle)
      then return new; end if;
    id:=old.id;
  else id:=old.id;
  end if;
  insert into private.catalog_origins(course_id) values(id)
    on conflict(course_id) do update set creation_xid=null,import_stamp=null;
  return null;
end $$;
revoke all on function private.capture_catalog_origin() from public,anon,authenticated,service_role;
create trigger capture_catalog_origin after insert or delete or update of id,source_course_id,lifecycle,author_user_id,course_type,class_scoped
  on public.courses for each row execute function private.capture_catalog_origin();
create trigger consume_catalog_origin after insert on public.course_authoring_drafts
  for each row execute function private.capture_catalog_origin();

-- The existing reviewed snapshot import calls this private function inside
-- its own transaction. A browser or service request cannot grant this right.
create function private.catalog_import_stamp(p_course text,p_content jsonb)
returns bytea language sql stable set search_path='' as $$
  select sha256(convert_to(jsonb_build_array(p_content,(
      select jsonb_agg(jsonb_build_array(n.id,n.current_revision_id) order by n.id)
      from public.knowledge_nodes n where exists(select from public.curriculum_coverages k
        where k.course_id=p_course and k.node_id=n.id)),(
      select jsonb_agg(jsonb_build_array(v.path_id,v.step_id,encode(v.content_digest,'hex'),encode(v.rule_digest,'hex'))
        order by v.path_id,v.step_id)
      from private.micro_step_versions v where exists(select from jsonb_array_elements(p_content->'paths') p
        where p->>'id'=v.path_id)))::text,'UTF8'))
$$;
revoke all on function private.catalog_import_stamp(text,jsonb) from public,anon,authenticated,service_role;
create function private.approve_catalog_import(p_course text)
returns void language sql set search_path='' as $$
  update private.catalog_origins o
    set import_stamp=private.catalog_import_stamp(p_course,private.platform_content(p_course))
    where o.course_id=p_course and o.creation_xid=pg_current_xact_id() and o.import_stamp is null
      and exists(select from public.courses c where c.id=p_course and c.lifecycle='draft'
        and c.author_user_id is null and c.course_type='standard' and not c.class_scoped)
$$;
revoke all on function private.approve_catalog_import(text) from public,anon,authenticated,service_role;

create function private.catalog_initial(p_course text,p_content jsonb)
returns boolean language sql stable set search_path='' as $$
  select exists(select from private.catalog_origins o join public.courses c on c.id=o.course_id
    where o.course_id=p_course and o.creation_xid is not null and not c.class_scoped
      and c.course_type='standard' and c.source_course_id is null and c.lifecycle='draft' and
        (c.author_user_id is not null or o.import_stamp=private.catalog_import_stamp(c.id,p_content)))
    and not exists(select from private.platform_editions where course_id=p_course)
    and not exists(select from private.legacy_course_micro where course_id=p_course)
    and not exists(select from public.class_course_editions where course_id=p_course)
    and not exists(select from public.class_task_releases where course_id=p_course)
    and not exists(select from public.class_course_access where course_id=p_course)
    and not exists(select from public.course_authoring_drafts where course_id=p_course)
    and not exists(select from public.learning_attempts where course_id=p_course)
    and not exists(select from public.performance_results where course_id=p_course)
    and not exists(select from public.user_assignment_states where course_id=p_course)
    and not exists(select from public.user_course_states where course_id=p_course)
    and not exists(select from public.user_material_states where course_id=p_course)
    and not exists(select from public.micro_step_attempts where course_id=p_course)
    and not exists(select from public.user_micro_path_progress g
      join public.micro_learning_paths p on p.id=g.path_id where p.course_id=p_course)
$$;
revoke all on function private.catalog_initial(text,jsonb) from public,anon,authenticated,service_role;
-- Reopening a catalog entry is not a new import. Preserve the exact earlier
-- source when it exists. A missing map requires a reviewed new author draft.
create function private.without_shared_learn(source jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_set(source,'{paths}',coalesce(jsonb_agg(p order by p->>'id'),'[]'))
    from jsonb_array_elements(source->'paths') p
    where (p->>'scope'='global' and p->>'mode'='learn' and p->>'course_id' is null) is not true
$$;
revoke all on function private.without_shared_learn(jsonb) from public,anon,authenticated,service_role;

create or replace function public.persisted_release_source(p_course text,p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  source jsonb;
  original private.platform_editions;
  initial boolean;
begin
  if not exists(select from public.courses c join public.profiles u on u.id=p_actor
      where c.id=p_course and not c.class_scoped and c.course_type='standard' and c.lifecycle='draft'
      and (c.author_user_id is null or c.author_user_id=p_actor) and u.role in ('teacher','admin'))
    then raise insufficient_privilege; end if;
  if exists(select from public.course_authoring_drafts where course_id=p_course)
    then raise serialization_failure; end if;
  select e.* into original from private.platform_editions e join public.courses c
    on e.course_id=c.id and e.revision=c.revision where c.id=p_course;
  source:=private.platform_content(p_course);
  initial:=private.catalog_initial(p_course,source);
  if original.course_map is not null then
    if jsonb_typeof(original.course_map->'chapters') is distinct from 'array'
      or jsonb_typeof(original.content->'paths') is distinct from 'array'
      or original.content#>>'{courses,id}' is distinct from p_course
      or original.content#>>'{courses,revision}' is distinct from original.revision
      then raise serialization_failure; end if;
    if (private.without_shared_learn(original.content)-'courses') is distinct from
       (private.without_shared_learn(source)-'courses') then raise serialization_failure; end if;
    source:=jsonb_set(original.content,'{courses}',source->'courses');
  end if;
  return jsonb_build_object('content',source,'map',original.course_map,'initial',initial,
    'stamp',md5(jsonb_build_array(source,original.course_map,initial,
      case when initial then encode(private.catalog_import_stamp(p_course,source),'hex') end)::text));
end $$;

-- Unlisted editions remain absent from learner APIs. The actual editor may
-- restore only the current course's previously frozen author-visible map.
create function public.course_draft_edition(p_actor uuid,p_course text)
returns table(revision text,course_map jsonb) language sql stable security definer set search_path='' as $$
  select e.revision,e.course_map from public.course_authoring_scope(p_actor,p_course) c
  join private.platform_editions e on e.course_id=c.course_id and e.revision=c.revision
    and e.content#>>'{courses,id}'=c.course_id and e.content#>>'{courses,revision}'=c.revision
  where c.author_user_id=p_actor and not c.class_scoped and c.course_type='standard' and c.lifecycle='draft'
$$;
revoke all on function public.course_draft_edition(uuid,text) from public,anon,authenticated;
grant execute on function public.course_draft_edition(uuid,text) to service_role;
-- Take over a live pre-edition course once. Only the same verified course
-- additions that the unfrozen reader can show enter this historical snapshot.
-- Electives record availability at takeover; they are not past obligations.
alter table private.platform_editions add column micro_intake jsonb;
create function private.previous_micro_source(p_actor uuid,p_course text,payload jsonb)
returns jsonb language sql stable set search_path='' as $$
  with known as materialized (
    select * from public.issued_platform_micro(p_actor,array[p_course]) m
      where m.course_id=p_course and m.course_revision=payload#>>'{courses,revision}'
  ), gaps as (
    select distinct k->>'node_id' as node
    from jsonb_array_elements(payload->'curriculum_coverages') k
    left join known m on m.point_id=k->>'node_id'
    where m.binding is distinct from 'legacy' or (m.required and m.available is not true)
  ), accepted as (
    select p from jsonb_array_elements(payload->'paths') p
      where p->>'course_id'=p_course and p->>'scope'='course' and
        (p->>'mode'<>'learn' or exists(select from known m
          where m.binding='legacy' and m.available and m.point_id=p->>'knowledge_id'
            and m.path_id=p->>'id' and m.path_revision::text=p->>'revision'
            and m.source_course_id=p_course and to_jsonb(m.required)=p->'required'
            and not exists(select from gaps where node=m.point_id)))
  ), proof as (
    select v.* from accepted a join private.micro_step_versions v
      on v.path_id=a.p->>'id' and v.path_revision::text=a.p->>'revision' and v.course_id=p_course
  )
  select jsonb_build_object('paths',coalesce((select jsonb_agg(p order by p->>'id') from accepted),'[]'),
    'basis',coalesce((select jsonb_object_agg(step_id,jsonb_build_array(path_id,unit_id,path_revision,
      encode(content_digest,'hex'),encode(rule_digest,'hex'))) from proof),'{}'),
    'intake',jsonb_build_object('unverified',coalesce((select jsonb_agg(node order by node) from gaps),'[]'),
      'availableElectives',coalesce((select jsonb_agg(p->>'id' order by p->>'id') from accepted
        where p->>'mode'='learn' and p->'required'='false'),'[]')))
$$;
revoke all on function private.previous_micro_source(uuid,text,jsonb) from public,anon,authenticated,service_role;

-- Retain the existing lock, task validation and single edition insert. Only
-- the internal takeover call supplies the actor and an absent course map.
do $$
declare
  writer text:=pg_get_functiondef('private.freeze_platform_edition(text,jsonb,jsonb)'::regprocedure);
  publisher text:=pg_get_functiondef('private.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb)'::regprocedure);
  reader text:=pg_get_functiondef('public.issued_platform_micro(uuid,text[])'::regprocedure);
  marker text:='  insert into private.platform_editions(course_id,revision,course_map,content,review_tasks)';
  prior text:='perform private.freeze_platform_edition(c.id,null,''[]'');';
  gaps text:='where c.frozen and (not c.valid or exists(select from entries e';
begin
  if strpos(writer,marker)=0 or strpos(writer,'p_map jsonb, p_tasks jsonb)')=0
    or strpos(writer,'values(p_course,current_course.revision,p_map,payload,p_tasks);')=0
    or strpos(publisher,prior)=0 or strpos(reader,gaps)=0 then raise exception 'Unexpected frozen Micro source'; end if;
  writer:=replace(writer,'p_map jsonb, p_tasks jsonb)','p_map jsonb, p_tasks jsonb, p_actor uuid)');
  writer:=replace(writer,'payload jsonb;','payload jsonb; previous jsonb;');
  writer:=replace(writer,marker,$source$  if p_map is null and p_actor is not null then
    previous:=private.previous_micro_source(p_actor,p_course,payload);
    payload:=jsonb_set(payload,'{paths}',previous->'paths');
  end if;
  insert into private.platform_editions(course_id,revision,course_map,content,review_tasks,micro_basis,micro_intake)$source$);
  execute replace(writer,'values(p_course,current_course.revision,p_map,payload,p_tasks);',
    'values(p_course,current_course.revision,p_map,payload,p_tasks,previous->''basis'',previous->''intake'');');
  execute replace(publisher,prior,'perform private.freeze_platform_edition(c.id,null,''[]'',p_actor);');
  execute replace(reader,gaps,$gaps$where c.frozen and (not c.valid or exists(select from private.platform_editions a
    where (a.course_id,a.revision)=(c.id,c.revision) and a.micro_intake->'unverified'?pt.node)
    or exists(select from entries e$gaps$);
end $$;
revoke all on function private.freeze_platform_edition(text,jsonb,jsonb,uuid)
  from public,anon,authenticated,service_role;
create or replace function private.freeze_platform_edition(p_course text,p_map jsonb,p_tasks jsonb)
returns void language sql security definer set search_path='' as $$
  select private.freeze_platform_edition(p_course,p_map,p_tasks,null);
$$;

-- An existing source belongs to one course, point and exact point revision.
-- A published snapshot can prove an empty set. Missing rows in older class
-- tables cannot. For those editions require a complete, positive step match.
create function private.point_micro_source(p_course text,p_node text,p_pin text,p_new boolean)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  saved private.course_reference_micro;
  edition private.platform_editions;
  docs jsonb;
  proofs jsonb;
  prior integer;
  current_pin text;
  found_point boolean;
begin
  select n.current_revision_id into current_pin from public.knowledge_nodes n
    join public.knowledge_node_revisions r on r.node_id=n.id and r.id=p_pin
    where n.id=p_node and n.scope='global' and n.status='active';
  if not found then return null; end if;
  select * into saved from private.course_reference_micro
    where course_id=p_course and node_id=p_node and node_revision=p_pin;
  if found then return jsonb_build_object('paths',saved.paths,'basis',saved.basis); end if;
  select e.* into edition from public.courses c join private.platform_editions e
    on e.course_id=c.id and e.revision=c.revision
    where c.id=p_course and not c.class_scoped;
  if found and edition.course_map is not null then
    if edition.content#>>'{courses,id}' is distinct from p_course
      or edition.content#>>'{courses,revision}' is distinct from edition.revision
      or jsonb_typeof(edition.course_map->'chapters') is distinct from 'array' then return null; end if;
    select bool_or(n->>'revisionId'=p_pin) into found_point
      from jsonb_array_elements(edition.course_map->'chapters') ch,jsonb_array_elements(ch->'nodes') n
      where n->>'id'=p_node;
    if found_point then
      if jsonb_typeof(edition.content->'paths') is distinct from 'array'
        or not exists(select from jsonb_array_elements(edition.content->'curriculum_coverages') k
          where k->>'course_id'=p_course and k->>'node_id'=p_node)
        or exists(select from jsonb_array_elements(edition.content->'paths') p
          where coalesce(p->>'knowledge_id','')='' or (p->>'knowledge_id'=p_node and
            (p->>'mode' in ('learn','review','apply','transfer') and p->>'status'='published' and
              p->'class_edition'='false' and p?'course_id' and
              ((p->>'scope'='global' and p->>'course_id' is null) or
               (p->>'scope'='course' and p->>'course_id'=p_course))) is not true))
        then return null; end if;
      select coalesce(jsonb_agg(p order by p->>'id'),'[]') into docs
        from jsonb_array_elements(edition.content->'paths') p
        where p->>'knowledge_id'=p_node and p->>'scope'='global' and p->>'mode'='learn';
      if exists(select from jsonb_array_elements(edition.course_map->'chapters') ch,jsonb_array_elements(ch->'nodes') n
          where n->>'id'=p_node and (n->>'revisionId' is distinct from p_pin or
            (n->'requiredBaseMicro'='true' and not exists(select from jsonb_array_elements(docs) p
              where p->'required'='true')))) then return null; end if;
      if edition.micro_basis is null then
        proofs:=private.base_micro_basis(p_node,docs,true);
      else
        select coalesce(jsonb_object_agg(k,v),'{}') into proofs
        from jsonb_each(edition.micro_basis) t(k,v) where exists(
          select from jsonb_array_elements(docs) p where p->>'id'=v->>0);
      end if;
    end if;
  end if;
  if docs is null then
    select max(pos.revision) into prior from public.class_course_point_positions pos
      where pos.course_id=p_course and pos.node_revision_id=p_pin;
    if prior is not null then
      select jsonb_agg(p.document order by p.id) into docs from private.global_micro_documents p
      where p.knowledge_id=p_node and exists(select from private.class_micro_steps s
        where s.course_id=p_course and s.revision=prior and s.node_id=p_node and s.source_course_id is null
          and s.path_id=p.id and s.path_revision=p.revision and s.required=p.required and s.title=p.document->>'title');
      if docs is null then return null; end if;
      proofs:=private.base_micro_basis(p_node,docs,false);
      if proofs is distinct from (select jsonb_object_agg(s.step_id,jsonb_build_array(s.path_id,s.unit_id,s.path_revision,
          encode(s.content_digest,'hex'),encode(s.rule_digest,'hex')))
        from private.class_micro_steps s where s.course_id=p_course and s.revision=prior
          and s.node_id=p_node and s.source_course_id is null) then return null; end if;
    elsif p_new and current_pin=p_pin then
      select coalesce(jsonb_agg(p.document order by p.id),'[]') into docs
        from private.global_micro_documents p where p.knowledge_id=p_node;
      proofs:=private.base_micro_basis(p_node,docs,false);
    end if;
  end if;
  if docs is null or proofs is null then return null; end if;
  return jsonb_build_object('paths',docs,'basis',proofs);
end $$;
revoke all on function private.point_micro_source(text,text,text,boolean) from public,anon,authenticated,service_role;


-- Fill a source once, as part of the save. Reopening or renaming a course
-- cannot give a previously unverified pin the meaning of a new selection.
create function private.remember_reference_micro(p_course text,p_node text,p_pin text,p_revision integer,p_new boolean)
returns void language plpgsql set search_path='' as $$
declare chosen jsonb;
begin
  if exists(select from private.course_reference_micro where course_id=p_course and node_id=p_node
      and node_revision=p_pin) then return; end if;
  chosen:=private.point_micro_source(p_course,p_node,p_pin,p_new);
  if chosen is not null then
    insert into private.course_reference_micro(course_id,node_id,node_revision,draft_revision,paths,basis)
      values(p_course,p_node,p_pin,p_revision,chosen->'paths',chosen->'basis') on conflict do nothing;
  end if;
end $$;
revoke all on function private.remember_reference_micro(text,text,text,integer,boolean)
  from public,anon,authenticated,service_role;

create function private.capture_reference_micro() returns trigger
language plpgsql security definer set search_path='' as $$
declare item record; previous jsonb;
begin
  if jsonb_typeof(new.payload#>'{state,pointReferences}') is distinct from 'object'
     or not exists(select from public.courses c where c.id=new.course_id and c.course_type='standard')
     then return new; end if;
  if tg_op='UPDATE' then previous:=old.payload#>'{state,pointReferences}'; end if;
  for item in select * from public.reusable_point_revisions(new.author_user_id,
    coalesce((select jsonb_agg(jsonb_build_object('node_id',id,'revision_id',ref->>'revisionId'))
      from jsonb_each(new.payload#>'{state,pointReferences}') r(id,ref)
      where coalesce(ref->>'revisionId','')<>''),'[]'),'draft') x where not x.authored order by x.id loop
    perform private.remember_reference_micro(new.course_id,item.id,item.revision_id,new.revision,
      previous#>>array[item.id,'revisionId'] is distinct from item.revision_id);
  end loop;
  return new;
end $$;
revoke all on function private.capture_reference_micro() from public,anon,authenticated,service_role;
create trigger capture_reference_micro after insert or update of payload on public.course_authoring_drafts
  for each row execute function private.capture_reference_micro();

-- The source may advance without changing an already fixed point. A withdrawn
-- path, a missing step or a different evaluator at the same revision may not
-- be silently substituted. Always verify the stored step-to-path identities.
create function private.reference_micro_problem(p_node text,p_source jsonb)
returns text language plpgsql stable set search_path='' as $$
declare item jsonb; live private.global_micro_documents; expected jsonb;
begin
  if p_source is null then return ''; end if;
  for item in select value from jsonb_array_elements(p_source->'paths') loop
    select * into live from private.global_micro_documents p where p.id=item->>'id' and p.knowledge_id=p_node;
    if not found or coalesce(item->>'revision','') !~ '^[1-9][0-9]{0,8}$' or live.revision<(item->>'revision')::integer
       or jsonb_typeof(item->'required') is distinct from 'boolean' or jsonb_typeof(item->'units') is distinct from 'array'
       then return coalesce(item->>'id',''); end if;
    select coalesce(jsonb_object_agg(k,v),'{}') into expected from jsonb_each(p_source->'basis') t(k,v)
      where v->>0=item->>'id';
    if expected='{}' or (live.revision::text=item->>'revision' and
          expected is distinct from private.base_micro_basis(p_node,jsonb_build_array(item),false))
      or exists(
        select from jsonb_array_elements(item->'units') u left join lateral jsonb_array_elements(
          case when jsonb_typeof(u->'steps')='array' then u->'steps' else '[]' end) s on true
        left join lateral (select expected->(s->>'id') as b) proof on true
        where u->'required'='true' and (s->>'id'<>'' and b->>1=u->>'id' and b->>2=item->>'revision'
          and b->>3 ~ '^[0-9a-f]{64}$' and b->>4 ~ '^[0-9a-f]{64}$') is not true)
      then return item->>'id'; end if;
  end loop;
  return null;
end $$;
revoke all on function private.reference_micro_problem(text,jsonb) from public,anon,authenticated,service_role;

-- Dry run uses the same immutable point source and validation as commit.
-- A same-revision reissue requires the frozen source and the published
-- supplement to still describe exactly the same activity and grading steps.
-- The preview checks without locks. The writer repeats this after locking.
create function private.class_supplement_matches(p_course text,p_revision integer,item jsonb)
returns boolean language plpgsql stable set search_path='' as $$
declare
  path public.micro_learning_paths;
  live jsonb;
  issued jsonb;
begin
  select p.* into path from public.micro_learning_paths p
    where p.id=item->>'id' and p.course_id=p_course and p.knowledge_id=item->>'pointId'
      and p.scope='course' and p.mode='learn' and not p.class_edition and p.status='published'
      and to_jsonb(p.revision)=item->'revision';
  if not found or (item ? 'required' and item->'required' is distinct from to_jsonb(path.required))
    then return false; end if;
  select jsonb_object_agg(s.id,jsonb_build_array(u.id,path.required,v.content_digest,v.rule_digest))
    into live from public.micro_units u join public.micro_steps s on s.unit_id=u.id
    join private.micro_step_versions v on (v.path_id,v.path_revision,v.unit_id,v.step_id)
      =(path.id,path.revision,u.id,s.id)
    where u.path_id=path.id and u.required and v.content_digest is not null and v.rule_digest is not null;
  if live is null or exists(select from public.micro_units u left join public.micro_steps s on s.unit_id=u.id
      where u.path_id=path.id and u.required and (s.id is null or not live ? s.id))
    then return false; end if;
  if exists(select from public.class_course_editions e where e.course_id=p_course and e.revision=p_revision) then
    select jsonb_object_agg(f.step_id,jsonb_build_array(f.unit_id,f.required,f.content_digest,f.rule_digest))
      into issued from private.class_micro_steps f
      where (f.course_id,f.revision,f.node_id,f.source_course_id,f.path_id,f.path_revision)
        =(p_course,p_revision,path.knowledge_id,p_course,path.id,path.revision);
    if issued is distinct from live then return false; end if;
  end if;
  return true;
end $$;
revoke all on function private.class_supplement_matches(text,integer,jsonb) from public,anon,authenticated,service_role;

-- A teacher may only ask about pins in the specified draft (or about the
-- current persisted curriculum when republishing without an editable draft).
create function public.course_release_micro(p_actor uuid,p_course text,p_revision integer,p_audience text,p_points jsonb)
returns table(knowledge_id text,revision_id text,path_id text,path_revision integer,required boolean,issue boolean,stamp text,path_title text)
language plpgsql stable security definer set search_path='' as $$
declare
  refs jsonb;
  catalog jsonb;
  entry record;
  chosen jsonb;
  problem text;
  supplement jsonb;
begin
  if p_audience not in ('class','public') or p_audience is null or jsonb_typeof(p_points) is distinct from 'array'
    or not exists(select from public.course_authoring_scope(p_actor,p_course) c
      where c.course_type='standard' and c.draft_revision=p_revision and c.lifecycle<>'archived'
        and (p_audience='class' and c.author_user_id=p_actor or p_audience='public' and not c.class_scoped))
    then raise insufficient_privilege; end if;
  if p_revision=0 then
    if p_audience<>'public' then raise insufficient_privilege; end if;
    catalog:=public.persisted_release_source(p_course,p_actor);
  else
    select payload#>'{state,pointReferences}' into strict refs from public.course_authoring_drafts
      where course_id=p_course and revision=p_revision and author_user_id=p_actor;
  end if;
  -- Read the original envelope, including supplements no longer present in
  -- the candidate. No step bodies or verdicts are exposed to callers.
  if p_audience='class' and p_revision>0 then
    for supplement in select item from public.class_course_editions e,
        jsonb_array_elements(e.course_map->'courseMicro') item
      where (e.course_id,e.revision)=(p_course,p_revision) and not item ? 'draftId'
      order by item->>'id' loop
      if not private.class_supplement_matches(p_course,p_revision,supplement) then
        return query select supplement->>'pointId',null::text,supplement->>'id',null::integer,false,true,null::text,
          (select p.title from public.micro_learning_paths p where p.id=supplement->>'id' and p.course_id=p_course);
        return;
      end if;
    end loop;
  end if;
  for entry in select a.* from public.reusable_point_revisions(p_actor,p_points,p_audience) a order by a.id loop
    if p_revision>0 then
      if refs#>>array[entry.id,'revisionId'] is distinct from entry.revision_id then raise insufficient_privilege; end if;
    elsif not exists(select from public.curriculum_coverages x where x.course_id=p_course and x.node_id=entry.id)
       or not ((catalog->'initial'='true' and entry.current_revision_id=entry.revision_id) or exists(
         select from jsonb_array_elements(catalog#>'{map,chapters}') ch,jsonb_array_elements(ch->'nodes') nd
           where nd->>'id'=entry.id and nd->>'revisionId'=entry.revision_id))
      then raise insufficient_privilege; end if;
    if entry.authored then
      chosen:='{"paths":[],"basis":{}}';
    else
      chosen:=private.point_micro_source(p_course,entry.id,entry.revision_id,coalesce(p_revision=0 and catalog->'initial'='true',false));
    end if;
    problem:=private.reference_micro_problem(entry.id,chosen);
    if problem is not null then
      return query select entry.id,entry.revision_id,nullif(problem,''),null::integer,false,true,null::text,
        (select p.document->>'title' from private.global_micro_documents p where p.id=problem and p.knowledge_id=entry.id);
    else
      return query select entry.id,entry.revision_id,doc->>'id',(doc->>'revision')::integer,
          coalesce(doc->'required'='true',false),false,encode(sha256(convert_to(chosen::text,'UTF8')),'hex'),doc->>'title'
        from (values(1)) one left join lateral jsonb_array_elements(chosen->'paths') doc on true
        order by doc->>'id';
    end if;
  end loop;
end $$;
revoke all on function public.course_release_micro(uuid,text,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.course_release_micro(uuid,text,integer,text,jsonb) to service_role;

-- Lock in path/unit/step order, then validate the exact stored evidence.
-- A later global revision may exist but is never selected by this check.
create function private.confirm_reference_micro(p_course text,p_node text,p_pin text,p_revision integer,p_new boolean)
returns void language plpgsql set search_path='' as $$
declare chosen jsonb; ids text[];
begin
  perform private.remember_reference_micro(p_course,p_node,p_pin,p_revision,p_new);
  chosen:=private.point_micro_source(p_course,p_node,p_pin,false);
  select array_agg(path->>'id') into ids from jsonb_array_elements(chosen->'paths') path;
  perform from public.micro_learning_paths p where p.id=any(ids) order by p.id for share;
  perform from public.micro_units u where u.path_id=any(ids) order by u.id for share;
  perform from public.micro_steps s where s.id in (select jsonb_object_keys(chosen->'basis')) order by s.id for share;
  perform from public.micro_step_criteria c where c.step_id in (select jsonb_object_keys(chosen->'basis'))
    order by c.step_id for share;
  perform from public.h5p_contents h where h.id::text in
    (select s.interaction->>'contentRef' from public.micro_steps s
      where s.id in (select jsonb_object_keys(chosen->'basis')) and s.interaction->>'type'='h5p')
    order by h.id for share;
  if private.reference_micro_problem(p_node,chosen) is not null then
    raise exception 'Edition Micro changed' using errcode='40001';
  end if;
end $$;
revoke all on function private.confirm_reference_micro(text,text,text,integer,boolean)
  from public,anon,authenticated,service_role;

-- Class editions and their reissues already hold the roster, course and
-- draft locks. Do the same final pin check before any frozen row is written.
create function private.check_class_micro_source() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  refs jsonb;
  item jsonb;
  pin text;
  path public.micro_learning_paths;
begin
  select c.author_user_id,d.payload#>'{state,pointReferences}' into strict actor,refs
    from public.courses c join public.course_authoring_drafts d
      on d.course_id=c.id and d.author_user_id=c.author_user_id and d.revision=new.revision
    where c.id=new.course_id;
  for item in select distinct nd from jsonb_array_elements(new.course_map->'chapters') ch,
      jsonb_array_elements(ch->'nodes') nd order by nd loop
    pin:=item->>'revisionId';
    perform from public.knowledge_nodes n where n.id=item->>'id' and n.scope='global' for share;
    if not found then continue; end if;
    perform from private.point_reuse_rights where revision_id=pin for share;
    if pin is null or pin is distinct from refs#>>array[item->>'id','revisionId']
      or not exists(select from public.reusable_point_revisions(actor,
        jsonb_build_array(jsonb_build_object('node_id',item->>'id','revision_id',pin)),'class'))
      then raise insufficient_privilege; end if;
    perform private.confirm_reference_micro(new.course_id,item->>'id',pin,new.revision,false);
  end loop;
  -- A course supplement stays on its own point. Older maps did not carry
  -- required, but the actual class step rows always froze that flag.
  for item in select value from jsonb_array_elements(new.course_map->'courseMicro')
      where not (value ? 'draftId') order by value->>'id' loop
    select p.* into path from public.micro_learning_paths p
      where p.id=item->>'id' and p.course_id=new.course_id and p.knowledge_id=item->>'pointId'
        and p.scope='course' and p.mode='learn' and not p.class_edition and p.status='published'
        and to_jsonb(p.revision)=item->'revision' for share;
    if not found or (item ? 'required' and item->'required' is distinct from to_jsonb(path.required))
      then raise exception 'class_micro_revision_changed' using errcode='40001'; end if;
    perform from public.micro_units u where u.path_id=path.id and u.required order by u.id for share;
    perform from public.micro_steps s join public.micro_units u on u.id=s.unit_id
      where u.path_id=path.id and u.required order by s.id for share of s;
    perform from public.micro_step_criteria c join public.micro_steps s on s.id=c.step_id
      join public.micro_units u on u.id=s.unit_id where u.path_id=path.id and u.required
      order by c.step_id for share of c;
    perform from public.h5p_contents h join public.micro_steps s on s.interaction->>'contentRef'=h.id
      join public.micro_units u on u.id=s.unit_id where u.path_id=path.id and u.required
      and s.interaction->>'type'='h5p' order by h.id for share of h;
    perform from private.class_micro_steps f
      where (f.course_id,f.revision,f.path_id)=(new.course_id,new.revision,path.id) order by f.step_id for share;
    if not private.class_supplement_matches(new.course_id,new.revision,item)
      then raise exception 'class_micro_revision_changed' using errcode='40001'; end if;
  end loop;
  return new;
end $$;
revoke all on function private.check_class_micro_source() from public,anon,authenticated,service_role;
create trigger check_class_micro_source before insert on public.class_course_editions
  for each row execute function private.check_class_micro_source();

-- The existing issued supplement checks stay intact. Only replace the
-- unversioned global scan with the private, already checked point document.
do $$
declare original text:=pg_get_functiondef('private.pin_class_micro_steps()'::regprocedure);
  first_block integer:=strpos(original,'  insert into private.class_micro_steps');
  next_block integer:=strpos(original,'  if approved is null then return new; end if;');
begin
  if first_block=0 or next_block<=first_block then raise exception 'Unexpected issued Micro source'; end if;
  execute substr(original,1,first_block-1)||$insert$  insert into private.class_micro_steps
    (course_id,revision,node_id,path_id,path_revision,title,required,unit_id,step_id,content_digest,rule_digest)
  select new.course_id,new.revision,source_node,p->>'id',(p->>'revision')::int,p->>'title',p->'required'='true',
         u->>'id',s->>'id',decode(doc.basis#>>array[s->>'id','3'],'hex'),decode(doc.basis#>>array[s->>'id','4'],'hex')
    from private.course_reference_micro doc cross join lateral jsonb_array_elements(doc.paths) p
    cross join lateral jsonb_array_elements(p->'units') u
    cross join lateral jsonb_array_elements(case when u->'required'='true' then u->'steps' else '[]' end) s
    where doc.course_id=new.course_id and doc.node_id=source_node and doc.node_revision=new.node_revision_id
    on conflict do nothing;
$insert$||substr(original,next_block);
end $$;

-- The global paths in a new publication are exactly those of the selected
-- point versions. Other modes and course-local additions keep their producer.
create function private.composed_micro_content(p_course text,p_map jsonb,p_content jsonb)
returns jsonb language sql stable set search_path='' as $$
  with pins as (
    select distinct p->>'id' node,p->>'revisionId' pin from jsonb_array_elements(p_map->'chapters') ch,
      jsonb_array_elements(ch->'nodes') p
  ), paths as (
    select p as doc from jsonb_array_elements(p_content->'paths') p
      where not(p->>'mode'='learn' and p->>'scope'='global' and p->>'course_id' is null)
    union all
    select p from pins k join private.course_reference_micro r
      on r.course_id=p_course and r.node_id=k.node and r.node_revision=k.pin,
      jsonb_array_elements(r.paths) p
  )
  select jsonb_set(p_content,'{paths}',coalesce(jsonb_agg(doc order by doc->>'id'),'[]')) from paths
$$;
revoke all on function private.composed_micro_content(text,jsonb,jsonb) from public,anon,authenticated,service_role;

-- Reuse each publisher's current role checks, resource checks, locks and
-- failure semantics. Fail installation if the audited call sites move.
do $$
declare
  publisher text:=pg_get_functiondef('private.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb)'::regprocedure);
  catalog text:=pg_get_functiondef('public.publish_persisted_edition(text,uuid,text,jsonb,jsonb)'::regprocedure);
  binding text:=pg_get_functiondef('private.bind_edition_micro()'::regprocedure);
  save_hook text:='      elsif exists(select from public.knowledge_nodes n where n.id=point->>''id'')';
  before_points text:='  for point in select nd from jsonb_array_elements(p_map->''chapters'') ch,';
  catalog_hook text:=E'  end loop;\n  next_revision:=';
  catalog_compare text:='(source->''content'')-''courses''';
  filter_hook text:='where path->>''mode''=''learn'';';
  bind_hook text:='  select coalesce(jsonb_object_agg(s.id,';
  end_hook text:=E'  return new;\nend';
begin
  if array_length(string_to_array(publisher,save_hook),1)<>2
      or array_length(string_to_array(catalog,catalog_hook),1)<>2
      or array_length(string_to_array(catalog,before_points),1)<>2
      or array_length(string_to_array(catalog,catalog_compare),1)<>2
      or array_length(string_to_array(binding,filter_hook),1)<>2
      or array_length(string_to_array(binding,bind_hook),1)<>2
      or array_length(string_to_array(binding,end_hook),1)<>2
    then raise exception 'Unexpected edition publisher'; end if;
  execute replace(publisher,save_hook,$saved$        perform private.confirm_reference_micro(
          p_course_id,point->>'id',pin,p_expected_revision,false);
$saved$||save_hook);
  catalog:=replace(catalog,before_points,$check$
  if (source->'initial' is distinct from 'true'::jsonb and jsonb_typeof(source->'map') is distinct from 'object')
    or not exists(select from public.curriculum_coverages where course_id=p_course)
    or exists(
      select from (select distinct node_id from public.curriculum_coverages where course_id=p_course) expected
      full join (select distinct nd->>'id' node_id from jsonb_array_elements(p_map->'chapters') ch,
        jsonb_array_elements(ch->'nodes') nd) actual using(node_id)
      where expected.node_id is null or actual.node_id is null)
    then raise serialization_failure; end if;
$check$||before_points);
  execute replace(replace(catalog,catalog_hook,$adopt$    if source->'initial'='true' then
      if not exists(select from public.knowledge_nodes n where n.id=point->>'id'
          and n.current_revision_id=point->>'revisionId') then raise serialization_failure; end if;
    elsif not exists(select from jsonb_array_elements(source#>'{map,chapters}') ch,
        jsonb_array_elements(ch->'nodes') nd where nd->>'id'=point->>'id'
          and nd->>'revisionId'=point->>'revisionId') then raise serialization_failure;
    end if;
    perform private.confirm_reference_micro(
      p_course,point->>'id',point->>'revisionId',0,source->'initial'='true');
$adopt$||E'  end loop;\n  if public.persisted_release_source(p_course,p_actor)->>''stamp'' is distinct from p_stamp\n'
      ||E'    then raise serialization_failure; end if;\n  next_revision:='),catalog_compare,
    'private.composed_micro_content(p_course,p_map,source->''content'')-''courses''');
  binding:=replace(binding,bind_hook,
    E'  new.content:=private.composed_micro_content(new.course_id,new.course_map,new.content);\n'||bind_hook);
  binding:=replace(binding,filter_hook,'where path->>''mode''=''learn'' and path->>''scope''=''course'';');
  execute replace(binding,end_hook,$merge$  select new.micro_basis||coalesce(jsonb_object_agg(k,v),'{}') into new.micro_basis
    from (select distinct nd->>'id' node,nd->>'revisionId' pin
      from jsonb_array_elements(new.course_map->'chapters') ch,jsonb_array_elements(ch->'nodes') nd) pins
    join private.course_reference_micro r on r.course_id=new.course_id and r.node_id=pins.node and r.node_revision=pins.pin,
    jsonb_each(r.basis) t(k,v);
$merge$||end_hook);
end $$;
notify pgrst,'reload schema';
