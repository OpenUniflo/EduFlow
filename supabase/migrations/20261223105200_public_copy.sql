-- Never widen the visibility of historical private revisions. Prepare the
-- new public identity inside the same transaction as readiness/publication.
create function private.prepare_public_copies(p_course text,p_revision integer,p_actor uuid,p_copy jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  original jsonb;
  item jsonb;
  target text;
  pin text;
begin
  select d.payload into strict original from public.course_authoring_drafts d
    join public.courses c on c.id=d.course_id join public.profiles u on u.id=c.author_user_id
    where c.id=p_course and d.revision=p_revision and u.id=p_actor and d.author_user_id=u.id
      and c.course_type='standard' and not c.class_scoped and c.lifecycle<>'archived'
      and u.role in ('teacher','admin') for update of d,c;
  for item in select value from jsonb_array_elements(original#>'{state,addedKnowledgeCandidates}') where value ? 'copiedFrom' loop
    target:=p_copy#>>array['aliases',item->>'id'];
    pin:=item#>>'{copiedFrom,revisionId}';
    perform from private.point_reuse_rights where revision_id=pin for share;
    if target is null or target not like 'public-copy-%' or not exists (
      select from public.knowledge_nodes n join private.class_point_copy_sources s on s.node_id=n.id
      where n.id=item->>'id' and s.revision_id=pin and n.scope='user' and n.owner_id=p_actor::text and n.status='active'
        and n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',p_course))
        and n.title=item->>'title' and n.description=coalesce(original#>>array['state','learningNotes',n.id],item->>'description','')
      for share of n
    ) or not exists(select from public.reusable_point_revisions(p_actor,jsonb_build_array(
      jsonb_build_object('node_id',item#>>'{copiedFrom,nodeId}','revision_id',pin)),'public'))
      then raise serialization_failure; end if;
  end loop;
  update public.course_authoring_drafts set payload=p_copy->'payload' where course_id=p_course;
end $$;

create function public.preview_public_copies(p_course text,p_revision integer,p_actor uuid,p_copy jsonb)
returns table(node_id text,id text,version integer,title text,teaching boolean,independent_check boolean,work jsonb)
language plpgsql security definer set search_path='' as $$
declare projected jsonb;
begin
  begin
    perform private.prepare_public_copies(p_course,p_revision,p_actor,p_copy);
    select coalesce(jsonb_agg(to_jsonb(r)),'[]') into projected
      from public.preview_course_assessment_readiness(p_course,p_revision) r;
    raise exception using errcode='ZC002',message='rollback_copy_preview';
  exception when sqlstate 'ZC002' then null;
  end;
  return query select * from jsonb_to_recordset(projected) as r(
    node_id text,id text,version integer,title text,teaching boolean,independent_check boolean,work jsonb);
end $$;

create function public.publish_public_copies(p_course_id text,p_expected_revision integer,p_actor uuid,
  p_tasks jsonb,p_map jsonb,p_review_tasks jsonb,p_copy jsonb)
returns table(revision text) language plpgsql security definer set search_path='' as $$
begin
  perform private.prepare_public_copies(p_course_id,p_expected_revision,p_actor,p_copy);
  return query select r.revision from public.publish_platform_tasks(
    p_course_id,p_expected_revision,p_actor,p_tasks,p_map,p_review_tasks) r;
  -- Preserve the original license chain, independently of the public grant.
  insert into private.class_point_copy_sources(node_id,revision_id)
    select item->>'id',item#>>'{copiedFrom,revisionId}'
    from jsonb_array_elements(p_copy#>'{payload,state,addedKnowledgeCandidates}') item where item ? 'copiedFrom';
end $$;
revoke all on function private.prepare_public_copies(text,integer,uuid,jsonb),
 public.preview_public_copies(text,integer,uuid,jsonb),
 public.publish_public_copies(text,integer,uuid,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.preview_public_copies(text,integer,uuid,jsonb),
 public.publish_public_copies(text,integer,uuid,jsonb,jsonb,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
