-- Read-only catalog. Hash definitions in place. Do not return code, defaults or user rows.
with relations as (
  select c.oid, n.nspname as schema_name, c.relname as object_name, c.relkind,
         c.relrowsecurity, c.relforcerowsecurity, c.reloptions
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname in ('public','private','workflow_archive','workflow_memory','workflow_private','workflow_checkpoints','pgmq','storage','auth')
     and c.relkind in ('r','p','v','m','f')
), objects as (
  select n.nspname as schema_name,'schema' as kind,n.nspname::text as object_name,
    jsonb_build_object('grants',(select jsonb_agg(role_name||':'||permission order by role_name,permission)
       from (values ('anon'),('authenticated'),('service_role')) clients(role_name)
       cross join unnest(array['USAGE','CREATE']) as permissions(permission)
       where has_schema_privilege(role_name,n.oid,permission))) as facts
  from pg_namespace n where n.nspname in ('public','private','workflow_archive','workflow_memory','workflow_private','workflow_checkpoints','pgmq','storage','auth')
  union all
  select schema_name, case relkind when 'v' then 'view' when 'm' then 'materialized'
    when 'f' then 'foreign' else 'table' end as kind, object_name,
    jsonb_build_object('rls',relrowsecurity,'forced',relforcerowsecurity,'options',reloptions,
      'columns',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,
                   a.attidentity,a.attgenerated,(select pg_get_expr(d.adbin,d.adrelid) from pg_attrdef d
                       where d.adrelid=r.oid and d.adnum=a.attnum))
                   order by a.attnum) from pg_attribute a where a.attrelid=r.oid and a.attnum>0 and not a.attisdropped),
      'definition',case when relkind in ('v','m') then pg_get_viewdef(oid,false) end,
      'grants',(select jsonb_agg(role_name||':'||permission order by role_name,permission)
        from (values ('anon'),('authenticated'),('service_role')) clients(role_name)
        cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES','MAINTAIN']) as permissions(permission)
        where has_table_privilege(role_name,r.oid,permission))) as facts
  from relations r
  union all
  select n.nspname,'sequence',c.relname,
    jsonb_build_object('grants',(select jsonb_agg(role_name||':'||permission order by role_name,permission)
        from (values ('anon'),('authenticated'),('service_role')) clients(role_name)
        cross join unnest(array['SELECT','UPDATE','USAGE']) as permissions(permission)
        where has_sequence_privilege(role_name,c.oid,permission)))
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('public','private','workflow_archive','workflow_memory','workflow_private','workflow_checkpoints') and c.relkind='S'
  union all
  select schema_name,'index',idx.relname,
    jsonb_build_object('valid',i.indisvalid,'ready',i.indisready,'definition',pg_get_indexdef(i.indexrelid))
  from pg_index i join relations r on r.oid=i.indrelid join pg_class idx on idx.oid=i.indexrelid
  union all
  select n.nspname,'routine',p.proname||'('||oidvectortypes(p.proargtypes)||')',
    jsonb_build_object('definition',pg_get_functiondef(p.oid),'definer',p.prosecdef,
      'grants',(select jsonb_agg(role_name order by role_name)
        from (values ('anon'),('authenticated'),('service_role')) clients(role_name)
        where has_function_privilege(role_name,p.oid,'EXECUTE')))
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private','workflow_archive','workflow_memory','workflow_private','workflow_checkpoints') and p.prokind in ('f','p')
  union all
  select schema_name,'trigger',object_name||'.'||t.tgname,
    jsonb_build_object('enabled',t.tgenabled,'definition',pg_get_triggerdef(t.oid,false))
  from pg_trigger t join relations r on r.oid=t.tgrelid where not t.tgisinternal
  union all
  select schemaname,'policy',tablename||'.'||policyname,to_jsonb(pol)
  from pg_policies pol where schemaname in ('public','private','workflow_archive','workflow_memory','workflow_private','workflow_checkpoints','pgmq','storage','auth')
  union all
  select schema_name,'constraint',object_name||'.'||conname,
    jsonb_build_object('validated',convalidated,'definition',pg_get_constraintdef(c.oid,false))
  from pg_constraint c join relations r on r.oid=c.conrelid
)
select schema_name,kind,object_name,encode(sha256(convert_to(facts::text,'UTF8')),'hex') as fingerprint
from objects order by schema_name,kind,object_name;
