# Shared by the isolated, disposable rehearsals. pg_dump omits initial
# privileges on extension members. The installer determines the defaults
# in pgmq, even when all final objects belong to postgres.
pgmq_source() {
  local proof
  proof=$(psql -XqAt -v ON_ERROR_STOP=1 -d "$1" <<'SQL'
set search_path=pg_catalog;
with members as (
  select c.relname, c.relkind, i.privtype,
    array(select a::text from unnest(i.initprivs) a order by a::text collate "C") as initial_acl,
    array(select a::text from unnest(c.relacl) a order by a::text collate "C") as current_acl,
    case when c.relkind='S' then has_sequence_privilege('pg_monitor',c.oid,'SELECT')
         else has_table_privilege('pg_monitor',c.oid,'SELECT') end as monitor,
    case when c.relkind='S' then 'postgres=rwU/postgres' else 'postgres=arwdDxtm/postgres' end as owner_acl,
    case when c.relkind='S' then 'service_role=rU/postgres' else 'service_role=arwdDxtm/postgres' end as service_acl
  from pg_class c join pg_depend d
    on d.classid='pg_class'::regclass and d.objid=c.oid and d.objsubid=0 and d.deptype='e'
  join pg_extension e on d.refclassid='pg_extension'::regclass and e.oid=d.refobjid
  left join pg_init_privs i on i.objoid=c.oid and i.classoid='pg_class'::regclass and i.objsubid=0
  where c.relnamespace='pgmq'::regnamespace and e.extname='pgmq' and e.extversion='1.5.1'
    and e.extowner='postgres'::regrole and c.relowner=e.extowner
    and ((c.relkind='r' and c.relname in ('a_workflow_v2','q_workflow_v2'))
      or (c.relkind='S' and c.relname='q_workflow_v2_msg_id_seq'))
), installer as (
  select case
    when count(*) filter(where privtype='e' and monitor
      and initial_acl=array['pg_monitor=r/postgres',owner_acl]
      and current_acl=initial_acl||service_acl)=3 then 'postgres'
    when count(*) filter(where privtype is null and not monitor
      and current_acl=array[owner_acl,service_acl])=3 then 'supabase_admin'
  end as name from members having count(distinct relname)=3
), objects(kind,id,key,owner,acl,permissions) as (
  select 'schema',n.oid,n.nspname::text,n.nspowner,n.nspacl,array['USAGE','CREATE']
    from pg_namespace n where n.oid='pgmq'::regnamespace
  union all
  select c.relkind::text,c.oid,c.relname::text,c.relowner,c.relacl,
    case when c.relkind='S' then array['SELECT','UPDATE','USAGE']
         else array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] end
    from pg_class c where c.relnamespace='pgmq'::regnamespace and c.relkind in ('r','p','v','m','S','f')
  union all
  select 'function',p.oid,p.oid::regprocedure::text,p.proowner,p.proacl,array['EXECUTE']
    from pg_proc p where p.pronamespace='pgmq'::regnamespace
  union all
  select 'default',d.oid,pg_get_userbyid(d.defaclrole)||'.'||d.defaclobjtype::text,d.defaclrole,
    d.defaclacl,array[]::text[] from pg_default_acl d where d.defaclnamespace='pgmq'::regnamespace
), snapshot as (
  select kind,key,pg_get_userbyid(owner) as owner,
    array(select a::text from unnest(acl) a order by a::text collate "C") as grants,
    array(select jsonb_build_array(r.rolname,p||opt) from pg_roles r cross join unnest(permissions) p
      cross join (values (''),(' WITH GRANT OPTION')) g(opt)
      where case kind when 'schema' then has_schema_privilege(r.oid,id,p||opt)
                      when 'function' then has_function_privilege(r.oid,id,p||opt)
                      when 'S' then has_sequence_privilege(r.oid,id,p||opt)
                      else has_table_privilege(r.oid,id,p||opt) end
      order by 1) as effective
  from objects
)
select name,encode(sha256(convert_to(jsonb_agg(to_jsonb(s) order by kind,key)::text,'UTF8')),'hex')
from installer cross join snapshot s
where name is not null and current_user='supabase_admin'
group by name
having count(*)=case name when 'postgres' then 47 else 49 end
  and count(*) filter(where kind='function' and owner='postgres'
    and grants=array['=X/postgres','postgres=X/postgres','service_role=X/postgres'])=40
  and count(*) filter(where kind='schema' and owner='postgres'
    and grants=array['pg_monitor=U/postgres','postgres=UC/postgres','service_role=U/postgres'])=1
  and count(*) filter(where kind='r' and key='meta' and owner='postgres'
    and grants=array['pg_monitor=r/postgres','postgres=arwdDxtm/postgres','service_role=arwdDxtm/postgres'])=1
  and count(*) filter(where kind='default' and key in ('postgres.S','postgres.r','supabase_admin.S','supabase_admin.r')
    and owner in ('postgres',name) and grants=array['pg_monitor=r/'||owner])=
      case name when 'postgres' then 2 else 4 end;
SQL
  ) || return 1
  [[ $proof =~ ^(postgres|supabase_admin)\|[0-9a-f]{64}$ ]] ||
    { echo "Unrecognized pgmq source privileges" >&2; return 1; }
  printf '%s\n' "$proof"
}

# Bind each image to a source observation on both sides of pg_dump.
declare -A pgmq_proofs=()
dump_local() {
  local db=$1 image=$2 proof
  proof=$(pgmq_source "$db")
  pg_dump -Fc --no-publications --no-subscriptions "$db" >"$image"
  [[ $(pgmq_source "$db") == "$proof" ]] || { echo "Source pgmq privileges changed" >&2; return 1; }
  pgmq_proofs[$image]=$proof
}

restore_local() {
  local db=$1 image=$2 proof=$3 pattern=' (SCHEMA|EXTENSION) - pgmq '
  local role=()
  [[ $proof =~ ^(postgres|supabase_admin)\|[0-9a-f]{64}$ ]] || return 1
  case "$proof" in
    postgres\|*) role=(--role=postgres) ;;
  esac
  pg_restore -l "$image" | grep -E "$pattern" | pg_restore "${role[@]}" -L /dev/stdin --exit-on-error -d "$db" "$image"
  psql -X -v ON_ERROR_STOP=1 -d "$db" -c "set role postgres;select pgmq.create('workflow_v2');"
  pg_restore -l "$image" | grep -Ev "$pattern" | pg_restore -L /dev/stdin --exit-on-error -d "$db" "$image"
  [[ $(pgmq_source "$db") == "$proof" ]] || { echo "Restored pgmq privileges differ from source" >&2; return 1; }
}
