alter table public.personal_work_proposals add column scope_key text;
alter table public.personal_work_proposals add unique(owner_id,course_id,format_version,scope_key);
