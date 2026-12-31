-- A directory number is an optional, teacher-local alias, not an enrollment grant.
-- Limit exact lookups across API instances without persisting the search text.
create table private.class_lookup_window (
  teacher_id uuid primary key references public.profiles(id) on delete cascade,
  started_at timestamptz not null,
  queries integer not null
);
alter table private.class_lookup_window enable row level security;
revoke all on private.class_lookup_window from public,anon,authenticated,service_role;

create function private.match_class_accounts(p_actor uuid,p_keys text[])
returns table(match_index integer,id uuid,name text,number text)
language sql stable set search_path='' as $$
  with keys as (
    select ord::integer pos,btrim(k) key from unnest(p_keys) with ordinality a(k,ord)
    where length(btrim(k)) between 1 and 254
  ), matches as (
    select k.pos,u.id from keys k join auth.users u on lower(u.email)=lower(k.key)
      where k.key ~ '^[^[:space:]@]+@[^[:space:]@]+$'
    union
    select k.pos,p.id from keys k join public.profiles p on p.id::text=lower(k.key)
    union
    select k.pos,d.student_id from keys k join public.teaching_student_directory d
      on d.teacher_id=p_actor and d.student_number=k.key
  )
  select m.pos,p.id,p.display_name,coalesce(d.student_number,'')
    from matches m join auth.users u on u.id=m.id join public.profiles p on p.id=m.id
    left join public.teaching_student_directory d on d.teacher_id=p_actor and d.student_id=m.id
    where u.id<>p_actor and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=now())
      and not exists(select from matches other where other.pos=m.pos and other.id<>m.id)
    order by m.pos
$$;
revoke all on function private.match_class_accounts from public,anon,authenticated,service_role;

-- Keep the prior teacher-local directory RPC for the deployed client while
-- Preview is migrated. It cannot search registered accounts outside that list.
create function public.resolve_class_accounts(p_actor uuid,p_search text[])
returns table(match_index integer,id uuid,name text,number text)
language plpgsql security definer set search_path='' as $$
declare used integer;
begin
  if not exists(select from public.profiles p where p.id=p_actor and p.role in ('teacher','admin'))
    then raise insufficient_privilege; end if;
  if cardinality(p_search) is null or cardinality(p_search) not between 1 and 200
    then raise invalid_parameter_value; end if;
  insert into private.class_lookup_window as budget values(p_actor,now(),cardinality(p_search))
    on conflict(teacher_id) do update set
      queries=case when budget.started_at<=now()-interval '10 minutes' then 0 else budget.queries end + excluded.queries,
      started_at=case when budget.started_at<=now()-interval '10 minutes' then now() else budget.started_at end
    returning queries into used;
  if used>400 then raise exception 'class_lookup_limited' using errcode='PT429'; end if;
  return query select * from private.match_class_accounts(p_actor,p_search);
end $$;
revoke all on function public.resolve_class_accounts from public,anon,authenticated;
grant execute on function public.resolve_class_accounts to service_role;

-- Serialize with publication. A rename or removal never needs a fresh account
-- lookup, and every new member must still match the exact reviewed identity.
create function public.save_teaching_class(p_actor uuid,p_id uuid,p_name text,p_students uuid[],p_previous uuid[],
  p_keys text[],p_previous_name text,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  roster uuid[]:='{}';
  desired uuid[];
  original text;
  fresh boolean:=p_id is null;
  created boolean:=false;
begin
  if p_students is null or p_previous is null or cardinality(p_students)>1000 or
     array_position(p_students,null) is not null or cardinality(p_keys)>1000 then raise invalid_parameter_value; end if;
  desired:=array(select distinct s from unnest(p_students) s order by s);
  if fresh then
    p_id:=coalesce(p_request,gen_random_uuid());
    insert into public.teaching_classes(id,teacher_id,name) values(p_id,p_actor,trim(p_name))
      on conflict(id) do nothing;
    created:=found;
  end if;
  select c.name into original from public.teaching_classes c where c.id=p_id and c.teacher_id=p_actor for update;
  if not found then raise insufficient_privilege; end if;
  perform from public.profiles where id=p_actor and role in ('teacher','admin') for share;
  if not found then raise insufficient_privilege; end if;
  select coalesce(array_agg(student_id order by student_id),'{}') into roster
    from public.teaching_class_members where class_id=p_id;
  if roster=desired and original=trim(p_name) then return p_id; end if;
  if roster is distinct from array(select distinct s from unnest(p_previous) s order by s) or
     (p_previous_name is not null and original<>p_previous_name) or
     (fresh and not created) then raise serialization_failure; end if;
  if exists(select s from unnest(desired) s where not s=any(roster)
    except select id from private.match_class_accounts(p_actor,p_keys)) then raise insufficient_privilege; end if;
  update public.teaching_classes set name=trim(p_name) where id=p_id and name<>trim(p_name);
  delete from public.teaching_class_members where class_id=p_id and not(student_id=any(desired));
  insert into public.teaching_class_members(class_id,student_id)
    select p_id,s from unnest(desired) s where not s=any(roster);
  return p_id;
end $$;
revoke all on function public.save_teaching_class(uuid,uuid,text,uuid[],uuid[],text[],text,uuid) from public,anon,authenticated;
grant execute on function public.save_teaching_class(uuid,uuid,text,uuid[],uuid[],text[],text,uuid) to service_role;

-- While the new site rolls out, turn the old teacher-directory selection
-- into aliases and delegate to the same roster transaction.
create or replace function public.save_teaching_class(p_actor uuid,p_id uuid,p_name text,p_students uuid[],p_previous uuid[])
returns uuid language sql security invoker set search_path='' as $$
  select public.save_teaching_class(p_actor,p_id,p_name,p_students,p_previous,
    array(select d.student_number from public.teaching_student_directory d
      join public.profiles p on p.id=d.student_id and p.role='student'
      where d.teacher_id=p_actor and d.student_id=any(p_students)),null,null)
$$;
notify pgrst,'reload schema';
