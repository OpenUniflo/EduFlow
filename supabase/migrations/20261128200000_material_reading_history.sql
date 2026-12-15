create table public.material_reading_history (
 id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade,
 course_id text not null, material_id text not null, segment_id text not null,
 kind text not null check(kind in ('open','view','complete')), recorded_at timestamptz not null default now()
);
create index material_reading_owner_time on public.material_reading_history(user_id,recorded_at);
alter table public.material_reading_history enable row level security;
revoke all on public.material_reading_history from public,anon,authenticated;
grant select on public.material_reading_history to service_role;
create function public.observe_material_reading() returns trigger language plpgsql security definer set search_path='' as $$
declare previous_completed jsonb:='[]'; previous_seen jsonb:='[]'; previous_segment text;
begin
 if tg_op='UPDATE' then
   previous_completed:=old.completed_segment_ids;previous_seen:=old.viewed_segment_ids;previous_segment:=old.recent_segment_id;
 end if;
 insert into public.material_reading_history(user_id,course_id,material_id,segment_id,kind)
 select new.user_id,new.course_id,new.material_id,s.id,events.kind
 from (
  select new.recent_segment_id as segment,'open' as kind where new.recent_segment_id is distinct from previous_segment
  union
  select v,'view' from jsonb_array_elements_text(new.viewed_segment_ids)v where not (coalesce(previous_seen,'[]') ? v)
  union
  select v,'complete' from jsonb_array_elements_text(new.completed_segment_ids)v where not (coalesce(previous_completed,'[]') ? v)
 )events join public.material_segments s on s.course_id=new.course_id and s.material_id=new.material_id and s.id=events.segment;
 return new;
end $$;
revoke all on function public.observe_material_reading() from public,anon,authenticated;
create trigger observe_material_reading after insert or update on public.user_material_states for each row execute function public.observe_material_reading();
