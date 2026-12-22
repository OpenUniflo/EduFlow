-- Retain the exact v1 computation for native activities, including historical
-- pins. A package without a digest cannot participate in cross-release credit.
alter view private.micro_step_versions rename to native_micro_step_versions;
create view private.micro_step_versions as
select * from private.native_micro_step_versions
union all
select p.knowledge_id,p.course_id,p.id,p.revision,u.id,s.id,
  sha256(convert_to(jsonb_build_array('h5p-v1',u.title,u.description,s.kind,s.title,s.content,
    s.success_feedback,s.retry_feedback,s.transition,h.id,h.revision,h.package_sha256,
    h.library_name,h.library_major,h.library_minor)::text,'UTF8')),
  sha256(convert_to(jsonb_build_array('h5p-v1',p.mode,p.required,u.required,s.interaction,h.completion_policy,
    (select jsonb_agg(jsonb_build_array(c.criterion_id,c.criterion_version,c.purpose)
      order by c.criterion_id,c.criterion_version,c.purpose) from public.micro_step_criteria c
      where c.step_id=s.id))::text,'UTF8'))
from public.micro_learning_paths p
join public.micro_units u on u.path_id=p.id
join public.micro_steps s on s.unit_id=u.id
join public.h5p_contents h on h.id=s.interaction->>'contentRef'
where p.status='published' and p.mode='learn' and s.interaction->>'type'='h5p'
  and h.status='published' and h.package_sha256 is not null
  and coalesce(s.interaction->>'completionPolicy',h.completion_policy)=h.completion_policy;
revoke all on private.micro_step_versions from public,anon,authenticated,service_role;

-- PostgreSQL view dependencies follow the renamed object by OID. Rebind
-- the review view to the combined projection, preserving its original rules.
do $$
declare definition text:=pg_get_viewdef('private.micro_progress_review'::regclass,true);
begin
  if position('native_micro_step_versions' in definition)=0 then raise exception 'Unexpected review source';end if;
  execute 'create or replace view private.micro_progress_review as '||
    replace(definition,'native_micro_step_versions','micro_step_versions');
end $$;

create or replace function private.capture_micro_revision_proof() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.interaction_type='h5p' then
    -- Older clients did not carry the loaded package. Never grant a proof
    -- based on whichever content happens to be published at submission time.
    if new.response->>'contentRevision' is null then return new; end if;
    perform 1 from public.h5p_contents h join public.micro_steps s on h.id=s.interaction->>'contentRef'
      where s.id=new.step_id and s.unit_id=new.unit_id and s.interaction->>'type'='h5p'
        and h.status='published' and h.id=new.response->>'contentRef'
        and h.revision::text=new.response->>'contentRevision'
        and h.package_sha256=new.response->>'packageHash'
        and h.completion_policy=new.response->>'completionPolicy'
      for share of h,s;
    if not found then raise exception 'H5P package changed' using errcode='PT409';end if;
  end if;
  insert into private.micro_revision_proofs(attempt_id,source_course_id,content_digest,rule_digest)
  select new.id,v.course_id,v.content_digest,v.rule_digest
  from private.micro_step_versions v where (v.knowledge_id,v.path_id,v.path_revision,v.unit_id,v.step_id)=
    (new.knowledge_id,new.path_id,new.path_revision,new.unit_id,new.step_id);
  return new;
end $$;
revoke all on function private.capture_micro_revision_proof() from public,anon,authenticated,service_role;
