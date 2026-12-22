create temporary table audited_positions on commit drop as
with revisions as (
 select r.node_id,r.id,t.id as target_id,
    jsonb_build_object('title',r.title,'description',r.description,'type',r.node_type,
      'criteria',r.mastery_criteria,'activities',jsonb_build_array('step'),'requirements',jsonb_build_array(30)) as base,
    jsonb_build_object('title',t.title,'description',t.description,'type',t.node_type,
      'criteria',t.mastery_criteria,'activities','[]'::jsonb,'requirements','[]'::jsonb) as edited
 from private.class_point_copy_sources c
 join public.knowledge_node_revisions r on r.id=c.revision_id
 join public.knowledge_nodes n on n.id=c.node_id
 join public.knowledge_node_revisions t on t.id=n.current_revision_id
)
select 'local'::text as source_environment,kind||':'||node_id as position_key,
 node_id as source_node_id,case when kind<>'unknown' then id end as source_revision_id,
 case when kind='edited' then target_id end as copy_revision_id,
 case when kind='forged' then jsonb_set(base,'{criteria}','["wrong"]') else base end as original_base,
 case kind when 'forged' then jsonb_set(base,'{criteria}','["wrong"]') when 'edited' then edited when 'lowered' then jsonb_set(base,'{requirements}','[1]') else base end as retained_base,
 encode(sha256(convert_to(jsonb_build_array(kind,id,base,'course addition')::text,'UTF8')),'hex') as snapshot_digest,
 gen_random_uuid() as batch_id
from revisions cross join (values ('added'),('edited'),('unknown'),('lowered'),('forged')) kinds(kind);
