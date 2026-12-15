-- Index the authored requirements in the active public Knowledge revision.
-- Changing its version requires fresh review before evidence can transfer.
alter table public.mastery_criteria add column from_revision boolean not null default false;
alter table public.mastery_criteria alter column cognitive_level drop not null;
alter table public.mastery_criteria alter column criterion_type drop not null;
alter table public.mastery_criteria add check (from_revision or (cognitive_level is not null and criterion_type is not null));

create function public.refresh_revision_learning_standards(p_node text) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.mastery_criteria m set status='archived',updated_at=now()
 where m.from_revision and m.knowledge_id=p_node and m.status='active'
 and not exists(select 1 from public.knowledge_nodes n where n.id=p_node and n.scope='global'
   and n.status='active' and n.current_revision_id=m.knowledge_revision_id);
 insert into public.mastery_criteria(id,version,knowledge_id,knowledge_revision_id,title,description,
   required,display_order,status,from_revision)
 select 'revision-'||md5(jsonb_build_array(r.id,entry.label)::text),1,n.id,r.id,entry.label,entry.label,
   true,min(entry.ordinality)::int-1,'active',true
 from public.knowledge_nodes n join public.knowledge_node_revisions r on r.id=n.current_revision_id and r.node_id=n.id
 cross join lateral jsonb_array_elements_text(r.mastery_criteria) with ordinality entry(label,ordinality)
 where n.id=p_node and n.scope='global' and n.status='active' and length(btrim(entry.label))>0
 and not exists(select 1 from public.mastery_criteria m where not m.from_revision and m.status='active'
   and m.knowledge_revision_id=r.id and m.title=entry.label)
 group by n.id,r.id,entry.label
 on conflict(id,version) do update set status='active',updated_at=now() where mastery_criteria.status='archived';
end $$;
revoke all on function public.refresh_revision_learning_standards(text) from public,anon,authenticated;
grant execute on function public.refresh_revision_learning_standards(text) to service_role;
create function public.on_revision_learning_standards_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin perform public.refresh_revision_learning_standards(new.id); return new; end $$;
revoke all on function public.on_revision_learning_standards_changed() from public,anon,authenticated;
create trigger sync_revision_learning_standards after insert or update of current_revision_id,status,scope on public.knowledge_nodes
 for each row execute function public.on_revision_learning_standards_changed();
do $$ declare n record; begin
 for n in select id from public.knowledge_nodes where status='active' and scope='global' loop
   perform public.refresh_revision_learning_standards(n.id);
 end loop;
end $$;
