-- Zero rows expected. Check effective privileges (including PUBLIC and inherited
-- roles), not just ACL entries. Column grants can survive a table-level audit.
with clients(role_name) as (values ('anon'),('authenticated')),
relations as (
  select oid,relname,relrowsecurity from pg_class
  where relnamespace='public'::regnamespace and relkind in ('r','p','v','m','f')
), allowed as (
  select 'authenticated' as role_name, name, op from
    (values ('assistant_sessions'),('assistant_messages')) names(name)
    cross join (values ('INSERT'),('UPDATE')) operations(op)
  union all select 'authenticated','assistant_sessions','DELETE'
), privileges as (
  select role_name,relname::text as name,op,
    has_table_privilege(role_name,oid,op) as granted,
    case when op in ('INSERT','UPDATE','REFERENCES') then has_any_column_privilege(role_name,oid,op)
      else false end as any_column,relrowsecurity
  from relations cross join clients
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) ops(op)
)
select role_name,name,op,'unexpected' as mismatch from privileges p
where (granted or any_column) and not exists(select from allowed a where (a.role_name,a.name,a.op)=(p.role_name,p.name,p.op))
union all
select role_name,name,op,'missing grant or RLS' from allowed left join privileges using(role_name,name,op)
where (granted and relrowsecurity) is not true
union all
select role_name,relname,'sequence','unexpected' from pg_class cross join clients
where relnamespace='public'::regnamespace and relkind='S' and has_sequence_privilege(role_name,oid,'SELECT,USAGE,UPDATE')
union all
select 'authenticated',tablename,cmd,'legacy course policy' from pg_policies
where schemaname='public' and tablename='courses' and cmd<>'SELECT' and roles && array['public','authenticated','anon']::name[]
union all
select 'authenticated',relname,'SELECT','missing grant or RLS' from relations
where relname in ('user_course_states','user_material_states')
  and (not relrowsecurity or not has_table_privilege('authenticated',oid,'SELECT'))
union all
select 'anon',relname,'SELECT','unexpected' from relations
where relname in ('user_course_states','user_material_states')
  and has_any_column_privilege('anon',oid,'SELECT')
union all
select 'authenticated',tablename,cmd,'legacy activity policy' from pg_policies
where schemaname='public' and tablename in ('user_course_states','user_material_states')
  and cmd<>'SELECT' and roles && array['public','authenticated','anon']::name[]
order by 1,2,3;
