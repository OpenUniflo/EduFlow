create table public.learning_research_consent (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 granted_at timestamptz not null, window_start timestamptz not null,
 expires_at timestamptz not null, revoked_at timestamptz,
 check(window_start<=granted_at and granted_at<expires_at)
);
alter table public.learning_research_consent enable row level security;
revoke all on public.learning_research_consent from public,anon,authenticated;
grant select,insert,update on public.learning_research_consent to service_role;
create function public.learning_research_window(p_owner uuid,p_cutoff timestamptz,p_key text) returns timestamptz
language plpgsql stable security invoker set search_path='' as $$
declare first_event timestamptz;
begin
 if length(coalesce(p_key,''))<32 then raise exception 'study_key_required'; end if;
 select window_start into first_event from public.learning_research_consent where owner_id=p_owner and revoked_at is null
   and now() < expires_at and p_cutoff between window_start and now();
 if not found then raise insufficient_privilege using message='learner_consent_required'; end if;
 return first_event;
end $$;
revoke all on function public.learning_research_window(uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.learning_research_window(uuid,timestamptz,text) to service_role;
