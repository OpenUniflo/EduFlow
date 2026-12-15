-- Materialize a course author's new nodes exactly once without making class content public.
create function public.bind_class_course_knowledge() returns trigger
language plpgsql security invoker set search_path='' as $$
declare draft public.course_authoring_drafts; item jsonb; existing public.knowledge_nodes;
begin
 select * into strict draft from public.course_authoring_drafts where course_id=new.course_id and revision=new.revision;
 for item in select value from jsonb_array_elements(coalesce(draft.payload #> '{state,addedKnowledgeCandidates}','[]'::jsonb))
 loop
  if not exists(select from jsonb_array_elements(new.course_map->'chapters') ch, jsonb_array_elements(ch->'nodes') nd where nd->>'id'=item->>'id') then continue; end if;
  if not (item->>'id' like 'draft-%') then raise invalid_parameter_value; end if;
  select * into existing from public.knowledge_nodes where id=item->>'id';
  if found then
   if existing.owner_id is distinct from draft.author_user_id::text or not existing.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',new.course_id)) then raise insufficient_privilege; end if;
  else
   insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,owner_id,provenance,current_revision_id,status)
    values(item->>'id',item->>'title',coalesce(item->>'description',''),'conceptual','[]','user',draft.author_user_id::text,jsonb_build_array(jsonb_build_object('source','class-course','courseId',new.course_id)),(item->>'id')||':r1','active');
   insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values((item->>'id')||':r1',item->>'id',1,item->>'title',coalesce(item->>'description',''),'conceptual','[]',draft.author_user_id::text,'Class course publication');
  end if;
 end loop;
 return new;
end $$;
create trigger bind_class_course_nodes before insert on public.class_course_editions for each row execute function public.bind_class_course_knowledge();
revoke execute on function public.bind_class_course_knowledge() from public,anon,authenticated;
