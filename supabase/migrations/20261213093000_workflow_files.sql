-- Uploaded objects are untrusted until scanned. The private copy is never writable by a client.
insert into storage.buckets(id,name,public,file_size_limit)
 values ('workflow-files','workflow-files',false,20971520);
create table public.workflow_files (
 id uuid primary key, owner_id uuid not null references auth.users(id),
 name text not null, bytes integer not null check(bytes between 1 and 20971520),
 sha256 text, mime text, created_at timestamptz not null default now(),
 retained boolean not null default false
);
create index workflow_files_owner on public.workflow_files(owner_id,created_at);
alter table public.workflow_files enable row level security;
revoke all on public.workflow_files from anon,authenticated;
grant select,insert,update,delete on public.workflow_files to service_role;
create function public.workflow_file_access(actor uuid, file_id uuid)
returns boolean stable language sql security invoker set search_path='' as $$
 select exists (
 select 1 from public.workflow_files f where f.id=file_id and f.sha256 is not null and (
 f.owner_id=actor or exists (
 select 1 from public.class_task_deliveries d
 join public.class_task_releases r on d.release_id=r.id
 join public.teaching_classes c on c.id=r.class_id
 join public.teaching_class_members m on m.class_id=c.id and m.student_id=d.student_id
 where (d.student_id=actor and c.teacher_id=f.owner_id and
 jsonb_path_exists(r.requirements,'$.cases[*].input.** ? (@.kind == "workflow-file" && @.id == $id)',jsonb_build_object('id',f.id)))
 or (c.teacher_id=actor and d.student_id=f.owner_id and exists(
 select 1 from public.class_task_submissions s where s.delivery_id=d.id and s.withdrawn_at is null and
 jsonb_path_exists(s.runs,'$[*].input.** ? (@.kind == "workflow-file" && @.id == $id)',jsonb_build_object('id',f.id))))
 )));
$$;
revoke all on function public.workflow_file_access(uuid,uuid) from public,anon,authenticated;
grant execute on function public.workflow_file_access(uuid,uuid) to service_role;

-- Bound consumption on the shared preview volume, including in-flight uploads.
create function public.workflow_file_quota() returns trigger language plpgsql
security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(20261213,93000);
 if (select coalesce(sum(bytes),0) from public.workflow_files)+new.bytes>536870912 then
   raise exception 'workflow file storage full';
 end if;
 return new;
end $$;
create trigger workflow_file_quota before insert on public.workflow_files
 for each row execute function public.workflow_file_quota();
