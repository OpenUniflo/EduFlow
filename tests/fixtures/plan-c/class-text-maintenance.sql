-- Local synthetic databases only. Load with plan_c.fixture set to
-- 'isolated-maintenance'. These session-local procedures are never migrated.
do $fixture$
begin
  if current_setting('plan_c.fixture',true) is distinct from 'isolated-maintenance'
     or current_user<>'postgres' then raise insufficient_privilege; end if;
end $fixture$;

create function pg_temp.class_text_proposal(p_course text,p_maintainer uuid,p_approver uuid,p_basis text,
  p_start timestamptz,p_expiry timestamptz,p_save boolean,p_revoke uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  c public.courses; d public.course_authoring_drafts; m private.class_text_mandates;
begin
  if current_setting('plan_c.fixture',true) is distinct from 'isolated-maintenance'
      or current_user<>'postgres' or p_save is null or nullif(btrim(p_basis),'') is null or length(p_basis)>500
      or not exists(select from public.profiles where id=p_approver and role='admin') then
    raise insufficient_privilege; end if;
  select * into strict c from public.courses where id=p_course and class_scoped and course_type='standard';
  if p_approver in (p_maintainer,c.author_user_id) or p_maintainer=c.author_user_id
    then raise insufficient_privilege; end if;
  select * into strict d from public.course_authoring_drafts
    where course_id=p_course and author_user_id=c.author_user_id;
  if p_revoke is null then
    if c.lifecycle<>'draft' or (select count(*) from public.profiles
      where id in (c.author_user_id,p_maintainer) and role in ('teacher','admin'))<>2
      or (isfinite(p_start) and isfinite(p_expiry) and p_start<p_expiry and p_expiry>clock_timestamp()) is not true
      or not exists(select from private.class_text_points(p_course,d.payload))
      or exists(select from private.class_text_mandates g where g.course_id=p_course and g.maintainer=p_maintainer
        and g.revoked_at is null and g.starts_at<p_expiry and g.expires_at>p_start)
      then raise insufficient_privilege; end if;
  else
    select * into strict m from private.class_text_mandates where id=p_revoke and course_id=p_course
      and maintainer=p_maintainer and original_author=c.author_user_id and revoked_at is null;
    p_start:=m.starts_at; p_expiry:=m.expires_at; p_save:=m.allow_save;
  end if;
  return jsonb_build_object('action',case when p_revoke is null then 'grant' else 'revoke' end,
    'course',p_course,'author',c.author_user_id,'maintainer',p_maintainer,'approver',p_approver,'basis',p_basis,
    'starts',p_start,'expires',p_expiry,'allowSave',p_save,'revoke',p_revoke,'revision',d.revision,
    'scope','course-local-text','points',(select jsonb_agg(point_id order by point_id) from private.class_text_points(p_course,d.payload)),
    'fingerprint',encode(sha256(convert_to(jsonb_build_array(
      c.updated_at,d.updated_at,d.payload,(select count(*) from private.class_text_mandates where course_id=p_course)
    )::text,'UTF8')),'hex'));
end $$;

create function pg_temp.confirm_class_text_mandate(p_preview jsonb,p_confirm boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  course text:=p_preview->>'course'; owner_id uuid:=(p_preview->>'author')::uuid;
  delegate_id uuid:=(p_preview->>'maintainer')::uuid; approver uuid:=(p_preview->>'approver')::uuid;
  reason text:=p_preview->>'basis'; starts timestamptz:=(p_preview->>'starts')::timestamptz;
  expires timestamptz:=(p_preview->>'expires')::timestamptz; allow_save boolean:=(p_preview->>'allowSave')::boolean;
  grant_id uuid:=(p_preview->>'revoke')::uuid;
begin
  if p_confirm is not true or current_setting('plan_c.fixture',true) is distinct from 'isolated-maintenance'
    then raise insufficient_privilege; end if;
  perform from public.profiles where id in (owner_id,delegate_id,approver) order by id for share;
  perform from public.courses where id=course for update;
  perform from public.course_authoring_drafts where course_id=course for update;
  if grant_id is not null then perform from private.class_text_mandates where id=grant_id for update; end if;
  if pg_temp.class_text_proposal(course,delegate_id,approver,reason,starts,expires,allow_save,grant_id)
    is distinct from p_preview then raise serialization_failure; end if;
  if grant_id is null then
    insert into private.class_text_mandates(course_id,original_author,maintainer,approved_by,basis,
      starts_at,expires_at,allow_save,allowed_points)
      values(course,owner_id,delegate_id,approver,reason,starts,expires,allow_save,
        array(select jsonb_array_elements_text(p_preview->'points')))
      returning id into grant_id;
  else
    update private.class_text_mandates set revoked_at=clock_timestamp(),revoked_by=approver::text,
      revoked_reason=reason where id=grant_id and revoked_at is null;
    if not found then raise serialization_failure; end if;
  end if;
  return grant_id;
end $$;
