-- No grant issuer is deployed. A maintenance grant covers only a class
-- draft's original, local point text. It never grants table access.
create table private.class_text_mandates (
  id uuid primary key default gen_random_uuid(),
  course_id text not null,
  original_author uuid not null,
  maintainer uuid not null check(maintainer<>original_author),
  allow_save boolean not null,
  allowed_points text[] not null check(cardinality(allowed_points)>0),
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  approved_by uuid not null,
  basis text not null check(length(btrim(basis)) between 1 and 500),
  recorded_by text not null default session_user,
  recorded_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  revoked_by text,
  revoked_reason text,
  check(isfinite(starts_at) and isfinite(expires_at) and starts_at<expires_at),
  check((revoked_at is null and revoked_by is null and revoked_reason is null)
    or (revoked_at is not null and revoked_by is not null and revoked_reason is not null))
);
create index on private.class_text_mandates(maintainer,course_id) where revoked_at is null;

create table private.class_text_edits (
  mandate_id uuid not null references private.class_text_mandates(id),
  course_id text not null,
  actor uuid not null,
  author_before uuid not null,
  author_after uuid not null check(author_after=author_before),
  point_id text not null,
  previous_point_revision text not null,
  point_revision text,
  transaction_id xid8 not null default pg_current_xact_id(),
  previous_revision integer not null,
  revision integer not null check(revision=previous_revision+1),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(mandate_id,revision)
);
alter table private.class_text_mandates enable row level security;
alter table private.class_text_edits enable row level security;
revoke all on private.class_text_mandates,private.class_text_edits from public,anon,authenticated,service_role;

-- A return to an earlier author, role or lifecycle cannot revive an old grant.
create function private.end_class_text_mandates() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='course_authoring_drafts' then
    update private.class_text_mandates g set revoked_at=clock_timestamp(),revoked_by=session_user,
      revoked_reason='draft_scope_changed'
    where g.course_id=old.course_id and g.revoked_at is null and (tg_op='DELETE' or exists(
      select from unnest(g.allowed_points) target
      where not exists(select from private.class_text_points(old.course_id,new.payload) p where p.point_id=target)
    ));
  elsif tg_table_name='courses' then
    update private.class_text_mandates set revoked_at=clock_timestamp(),revoked_by=session_user,
      revoked_reason='course_changed' where course_id=old.id and revoked_at is null;
  else
    update private.class_text_mandates set revoked_at=clock_timestamp(),revoked_by=session_user,
      revoked_reason='role_changed' where old.id in (maintainer,original_author) and revoked_at is null;
  end if;
  return null;
end $$;
revoke all on function private.end_class_text_mandates() from public,anon,authenticated,service_role;
-- PostgreSQL orders triggers alphabetically. Verify the resulting scope
-- after save_class_draft_points has projected any authorised text updates.
create trigger verify_text_mandates_after_projection after update of payload or delete on public.course_authoring_drafts
  for each row when(old.payload->>'classPointVersion'='1') execute function private.end_class_text_mandates();
create trigger end_class_text_on_transfer after update of author_user_id,lifecycle,class_scoped on public.courses
  for each row when(old.class_scoped and (new.author_user_id is distinct from old.author_user_id
    or not new.class_scoped or new.lifecycle='archived')) execute function private.end_class_text_mandates();
create trigger end_class_text_on_delete after delete on public.courses
  for each row when(old.class_scoped) execute function private.end_class_text_mandates();
create trigger end_class_text_on_role after update of role on public.profiles
  for each row when(new.role not in ('teacher','admin')) execute function private.end_class_text_mandates();
create trigger end_class_text_on_profile_delete after delete on public.profiles
  for each row execute function private.end_class_text_mandates();

-- A shared reference, copied point, Micro, assignment, learner record, asset
-- or other overlay data is never part of this projection. Require a unique
-- local point and its placement in this exact saved course.
create function private.class_text_points(p_course text,p_payload jsonb)
returns table(point_id text,title text,body text,point_index integer)
language sql stable set search_path='' as $$
  with candidates as (
    select item,ordinal,(count(*) over(partition by item->>'id')) copies
    from jsonb_array_elements(case when jsonb_typeof(p_payload#>'{state,addedKnowledgeCandidates}')='array'
      then p_payload#>'{state,addedKnowledgeCandidates}' else '[]'::jsonb end) with ordinality p(item,ordinal)
  )
  select item->>'id',item->>'title',coalesce(p_payload#>>array['state','learningNotes',item->>'id'],item->>'description',''),
    (ordinal-1)::integer
  from candidates
  where p_payload->'classPointVersion'='1'::jsonb
    and p_payload#>>'{state,courseId}'=p_course and p_payload#>>'{previewRuntime,course,id}'=p_course
    and copies=1 and jsonb_typeof(item->'id')='string' and item->>'id' like 'draft-%' and jsonb_typeof(item->'title')='string'
    and not item ?| array['copiedFrom','replacedCoverageIds']
    and not coalesce(p_payload#>'{state,pointReferences}' ? (item->>'id'),false)
    and jsonb_typeof(coalesce(p_payload#>'{state,learningNotes}','{}'::jsonb))='object'
    and jsonb_typeof(coalesce(p_payload#>array['state','learningNotes',item->>'id'],item->'description','""'::jsonb))='string'
    and exists(select from jsonb_array_elements(case when jsonb_typeof(p_payload#>'{previewRuntime,curriculumCoverages}')='array'
      then p_payload#>'{previewRuntime,curriculumCoverages}' else '[]'::jsonb end) c
      where c->'nodeId'=item->'id')
    and exists(select from public.class_draft_map_points v
      join public.knowledge_nodes n on n.id=v.node_id
      where v.course_id=p_course and v.node_id=item->>'id' and not v.detached and v.title=item->>'title'
      and v.description=coalesce(p_payload#>>array['state','learningNotes',item->>'id'],item->>'description','')
      and n.provenance=jsonb_build_array(jsonb_build_object('source','class-course','courseId',p_course))
      and not exists(select from private.class_point_copy_sources s where s.node_id=v.node_id)
      and not exists(select from public.curriculum_coverages k where k.node_id=v.node_id)
      and not exists(select from public.knowledge_edges k where k.lifecycle_status='active'
        and (k.source_node_id=v.node_id or k.target_node_id=v.node_id))
      and not exists(select from public.course_authoring_drafts d where d.course_id<>p_course
        and (d.payload#>'{state,pointReferences}' ? v.node_id
          or d.payload#>'{previewRuntime,curriculumCoverages}' @> jsonb_build_array(jsonb_build_object('nodeId',v.node_id))))
      and not exists(select from public.knowledge_node_revisions r where r.node_id=v.node_id and (
        exists(select from public.class_course_point_positions p where p.node_revision_id=r.id)
        or exists(select from private.point_reuse_rights g where g.revision_id=r.id)
        or exists(select from private.class_point_copy_sources s where s.revision_id=r.id))))
$$;
revoke all on function private.class_text_points(text,jsonb) from public,anon,authenticated,service_role;

create view private.live_class_text_mandates with(security_invoker=true) as
select m.* from private.class_text_mandates m
join public.courses c on c.id=m.course_id and c.author_user_id=m.original_author
join public.profiles a on a.id=m.original_author and a.role in ('teacher','admin')
join public.profiles t on t.id=m.maintainer and t.role in ('teacher','admin')
where c.class_scoped and c.course_type='standard' and c.lifecycle='draft'
  and m.revoked_at is null and m.starts_at<=clock_timestamp() and m.expires_at>clock_timestamp();
revoke all on private.live_class_text_mandates from public,anon,authenticated,service_role;

-- List and permission checks carry no text bodies. The account is supplied
-- only by the authenticated server. There is no RLS expansion for a grantee.
create function public.class_text_access(p_actor uuid,p_course text,p_content boolean)
returns table(course_id text,title text,course_revision text,draft_revision integer,mandate uuid,
  allow_save boolean,expires_at timestamptz,checked_at timestamptz,points jsonb)
language sql volatile security definer set search_path='' as $$
  select c.id,c.title,c.revision,d.revision,m.id,m.allow_save,m.expires_at,clock_timestamp(),
    case when p_content and p_course=c.id then (
      select jsonb_agg(jsonb_build_object('id',p.point_id,'title',p.title,'body',p.body) order by p.point_index)
      from private.class_text_points(c.id,d.payload) p where p.point_id=any(m.allowed_points)) end
  from private.live_class_text_mandates m
  join public.courses c on c.id=m.course_id
  join public.course_authoring_drafts d on d.course_id=c.id and d.author_user_id=m.original_author
  where m.maintainer=p_actor and (p_course=c.id or (p_course is null and not p_content))
    and exists(select from private.class_text_points(c.id,d.payload) p where p.point_id=any(m.allowed_points))
    and not exists(select from private.live_class_text_mandates other
      where other.maintainer=m.maintainer and other.course_id=c.id and other.id<>m.id)
$$;
revoke all on function public.class_text_access(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.class_text_access(uuid,text,boolean) to service_role;

-- The existing draft trigger remains the sole writer of point revisions.
-- Only a pending, exact audit entry in this transaction can name a different
-- editor. The course and graph owners remain unchanged.
create function private.record_class_text_editor() returns trigger
language plpgsql security definer set search_path='' as $$
declare editor uuid;
begin
  update private.class_text_edits e set point_revision=new.id
    from private.live_class_text_mandates m,public.course_authoring_drafts d,public.knowledge_nodes n
    where e.transaction_id=pg_current_xact_id_if_assigned() and e.point_revision is null
      and e.mandate_id=m.id and m.allow_save and m.maintainer=e.actor and e.point_id=any(m.allowed_points)
      and e.author_before=m.original_author and e.author_after=d.author_user_id and e.author_after::text=new.created_by
      and e.course_id=m.course_id and d.course_id=e.course_id and d.revision=e.revision
      and e.point_id=new.node_id and e.previous_point_revision=new.previous_revision_id
      and n.id=new.node_id and n.owner_id=e.author_before::text and n.current_revision_id=new.id
      and new.description=d.payload#>>array['state','learningNotes',e.point_id]
    returning e.actor into editor;
  if found then new.created_by:=editor::text; end if;
  return new;
end $$;
revoke all on function private.record_class_text_editor() from public,anon,authenticated,service_role;
create trigger record_class_text_editor before insert on public.knowledge_node_revisions
  for each row when(new.change_reason='Class point draft' and new.previous_revision_id is not null)
  execute function private.record_class_text_editor();

-- A standard catalog entry without a named author is open to an eligible
-- editor only until its first draft. A public edition is never a draft grant.
create policy draft_original_writer on public.course_authoring_drafts
  as restrictive for select to authenticated using(author_user_id=(select auth.uid()));
create function public.course_authoring_scope(p_actor uuid,p_course text)
returns table(course_id text,course_type text,class_scoped boolean,author_user_id uuid,
  lifecycle text,revision text,draft_revision integer)
language sql stable security definer set search_path='' as $$
  select c.id,c.course_type,c.class_scoped,c.author_user_id,c.lifecycle::text,c.revision,coalesce(d.revision,0)
  from public.courses c left join public.course_authoring_drafts d on d.course_id=c.id
  where (p_course is null or c.id=p_course)
    and exists(select from public.profiles where id=p_actor and role in ('teacher','admin'))
    and (d.course_id is null or d.author_user_id=p_actor)
    and case when c.course_type='personal' then not c.class_scoped and c.owner_user_id=p_actor
        when c.course_type='standard' then c.author_user_id=p_actor or
          (not c.class_scoped and c.author_user_id is null)
        else false end
$$;
revoke all on function public.course_authoring_scope(uuid,text) from public,anon,authenticated;
grant execute on function public.course_authoring_scope(uuid,text) to service_role;

-- Retire the unused early service-only protocol. Keep the previous app's
-- existing permissions until the application has switched to the new RPCs.
revoke all on function public.save_course_authoring_draft(text,uuid,integer,jsonb,integer)
  from public,anon,authenticated,service_role;

-- Keep a single command for course draft insertion and revision advancement.
-- Owners supply a separately validated overlay. A maintainer may send only a
-- text change for a named point. Build the next overlay from the locked row.
create function public.save_course_draft(p_actor uuid,p_course text,p_expected integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c public.courses;
  d public.course_authoring_drafts;
  grant_id uuid;
  pos integer;
  change jsonb;
  next_payload jsonb;
  point text;
  prior_point text;
  author uuid;
begin
  -- Lock the principals before the course and the overlay. A handover or
  -- role change during acquisition must fail closed, not choose a new actor.
  select author_user_id into author from public.courses where id=p_course;
  perform from public.profiles where id in (author,p_actor) order by id for share;
  select * into c from public.courses where id=p_course and author_user_id is not distinct from author
    and (not class_scoped or lifecycle<>'archived') for update;
  if not found or not exists(select from public.profiles where id=p_actor and role in ('teacher','admin'))
    then raise insufficient_privilege; end if;
  select * into d from public.course_authoring_drafts where course_id=p_course for update;
  if exists(select from public.course_authoring_scope(p_actor,p_course)) then
    author:=p_actor;
    if p_change#>>'{state,courseId}' is distinct from p_course or p_change#>>'{previewRuntime,course,id}' is distinct from p_course
      or p_change#>'{state,schemaVersion}' is distinct from '2'::jsonb or p_change ? 'maintenance'
      or (not c.class_scoped and p_change ? 'classPointVersion')
      or (c.class_scoped and p_change ? 'platformPointVersion')
      then raise invalid_parameter_value; end if;
    next_payload:=p_change;
  else
    if not c.class_scoped or c.course_type<>'standard' or d.author_user_id is distinct from author
      then raise insufficient_privilege; end if;
    change:=p_change->'maintenance';
    if jsonb_typeof(change) is distinct from 'object' or p_change-'maintenance'<>'{}'::jsonb
       or change-array['id','point','body']<>'{}'::jsonb or jsonb_typeof(change->'body') is distinct from 'string'
       or jsonb_typeof(change->'point') is distinct from 'string' or length(change->>'body')>50000
       then raise insufficient_privilege; end if;
    grant_id:=(change->>'id')::uuid;
    perform from private.class_text_mandates where id=grant_id and maintainer=p_actor and course_id=p_course for share;
    if not found or not exists(select from public.class_text_access(p_actor,p_course,false)
      where mandate=grant_id and allow_save) then raise insufficient_privilege; end if;
    if p_expected is distinct from d.revision then raise serialization_failure; end if;
    point:=change->>'point';
    if not exists(select from private.live_class_text_mandates m where m.id=grant_id and point=any(m.allowed_points))
      then raise insufficient_privilege; end if;
    select n.current_revision_id into prior_point from public.knowledge_nodes n where n.id=point for update;
    select p.point_index into pos from private.class_text_points(p_course,d.payload) p
      join private.live_class_text_mandates m on m.id=grant_id and p.point_id=any(m.allowed_points)
      where p.point_id=point and p.body<>change->>'body';
    if not found then raise insufficient_privilege; end if;
    next_payload:=jsonb_set(d.payload,array['state','addedKnowledgeCandidates',pos::text,'description'],change->'body');
    next_payload:=jsonb_set(next_payload,'{state,learningNotes}',coalesce(d.payload#>'{state,learningNotes}','{}'::jsonb)
      ||jsonb_build_object(point,change->'body'));
  end if;
  if p_expected is distinct from coalesce(d.revision,0) then raise serialization_failure; end if;
  if grant_id is not null then
    insert into private.class_text_edits(mandate_id,course_id,actor,author_before,author_after,
      point_id,previous_point_revision,previous_revision,revision)
      values(grant_id,p_course,p_actor,author,author,point,prior_point,p_expected,p_expected+1);
  end if;
  if p_expected=0 then
    insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload,revision)
      values(p_course,author,2,next_payload,1) returning * into d;
  else
    update public.course_authoring_drafts set payload=next_payload,revision=p_expected+1,updated_at=clock_timestamp()
      where course_id=p_course and author_user_id=author and revision=p_expected returning * into d;
    if not found then raise serialization_failure; end if;
  end if;
  if grant_id is not null then
    if not exists(select from private.live_class_text_mandates m join private.class_text_edits e on e.mandate_id=m.id
       where m.id=grant_id and m.allow_save and e.revision=d.revision and e.point_revision is not null)
      then raise insufficient_privilege; end if;
  end if;
  return jsonb_build_object('revision',d.revision,'updatedAt',d.updated_at);
end $$;
revoke all on function public.save_course_draft(uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.save_course_draft(uuid,text,integer,jsonb) to service_role;
-- Both publication protocols recheck ownership under the locks. Only the
-- platform path is legal here. Class publication has its own issued versions.
create function private.lock_owned_course_draft(p_actor uuid,p_course text,p_expected integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  current_revision integer;
begin
  perform from public.profiles where id=p_actor and role in ('teacher','admin') for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.courses where id=p_course and not class_scoped and lifecycle<>'archived' for update;
  if not found then raise insufficient_privilege; end if;
  select revision into current_revision from public.course_authoring_drafts where course_id=p_course for update;
  if not exists(select from public.course_authoring_scope(p_actor,p_course)) then raise insufficient_privilege; end if;
  if current_revision is null or current_revision is distinct from p_expected then raise serialization_failure; end if;
end $$;
revoke all on function private.lock_owned_course_draft(uuid,text,integer) from public,anon,authenticated,service_role;

create function public.publish_owned_course_draft(p_course_id text,p_expected_revision integer,p_actor uuid)
returns table(revision text) language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_owned_course_draft(p_actor,p_course_id,p_expected_revision);
  return query select r.revision from public.publish_course_authoring_draft(p_course_id,p_expected_revision) r;
end $$;

alter function public.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb) set schema private;
revoke all on function private.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;
create function public.publish_platform_tasks(p_course_id text,p_expected_revision integer,p_actor uuid,
  p_tasks jsonb,p_map jsonb default null,p_review_tasks jsonb default '[]')
returns table(revision text) language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_owned_course_draft(p_actor,p_course_id,p_expected_revision);
  return query select r.revision from private.publish_platform_tasks(
    p_course_id,p_expected_revision,p_actor,p_tasks,p_map,p_review_tasks) r;
end $$;
revoke all on function public.publish_owned_course_draft(text,integer,uuid),
  public.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.publish_owned_course_draft(text,integer,uuid),
  public.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb) to service_role;
-- The ordinary report and copy report both simulate publication in a
-- rollback block. Only this actor-bound entry may invoke those blocks.
create function public.preview_owned_course_readiness(p_course text,p_revision integer,p_actor uuid,
  p_copy jsonb default null)
returns table(node_id text,id text,version integer,title text,teaching boolean,independent_check boolean,work jsonb)
language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_owned_course_draft(p_actor,p_course,p_revision);
  if p_copy is null then
    return query select r.* from public.preview_course_assessment_readiness(p_course,p_revision) r;
  else
    return query select r.* from public.preview_public_copies(p_course,p_revision,p_actor,p_copy) r;
  end if;
end $$;
revoke all on function public.preview_owned_course_readiness(text,integer,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.preview_owned_course_readiness(text,integer,uuid,jsonb) to service_role;
-- A row lock requires UPDATE privilege even for SELECT ... FOR SHARE.
-- Preserve the existing invoker publication and its membership, version and
-- task checks. Acquire only the original teacher's draft lock as the owner.
create function public.lock_class_publication_draft(p_actor uuid,p_class uuid,p_course text,p_revision integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  -- The parent command already holds the classroom lock. From here use the
  -- same order as a save or a transfer: profile, then course, then draft.
  perform from public.teaching_classes where id=p_class and teacher_id=p_actor for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.profiles where id=p_actor and role in ('teacher','admin') for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.courses where id=p_course and author_user_id=p_actor and lifecycle<>'archived' for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.course_authoring_drafts where course_id=p_course and author_user_id=p_actor
    and revision=p_revision for share;
  if not found then raise serialization_failure; end if;
end $$;
revoke all on function public.lock_class_publication_draft(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.lock_class_publication_draft(uuid,uuid,text,integer) to service_role;

do $locks$
declare
  body text:=pg_get_functiondef('public.publish_class_tasks(uuid,uuid,text,integer,jsonb,jsonb,text,uuid[],uuid)'::regprocedure);
  scope constant text:='perform 1 from public.courses where id=p_course and author_user_id=p_actor for share;';
  draft constant text:='select payload into locked_draft from public.course_authoring_drafts where course_id=p_course and revision=p_revision and author_user_id=p_actor';
begin
  if position(scope in body)=0 or position(draft||' for share;' in body)=0 then
    raise exception 'Unexpected class publication lock sequence'; end if;
  body:=replace(body,scope,'perform public.lock_class_publication_draft(p_actor,p_class,p_course,p_revision);');
  execute replace(body,draft||' for share;',draft||';');
end $locks$;
notify pgrst,'reload schema';
