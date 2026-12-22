-- The legacy candidate binder stores the initial description only. An author's
-- subsequent private edits must not silently point at that initial revision.
create function public.pin_authored_class_text() returns trigger language plpgsql
security invoker set search_path='' as $$
declare
  point jsonb;
  author text;
  original public.knowledge_nodes;
  previous public.knowledge_node_revisions;
  retained text;
  next_id text;
begin
  select ch->'nodes'->(new.position-1), c.author_user_id::text into strict point,author
  from public.class_course_editions e join public.courses c on c.id=e.course_id,
    jsonb_array_elements(e.course_map->'chapters') ch
  where e.course_id=new.course_id and e.revision=new.revision and ch->>'id'=new.chapter_id;
  if point ? 'revisionId' then return new; end if;
  select * into strict original from public.knowledge_nodes n
    where n.id=point->>'id' and n.scope='user' and n.owner_id=author and n.status='active'
      and n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',new.course_id))
    for update;
  select node_revision_id into retained from public.class_course_point_positions p
    where (p.course_id,p.revision,p.chapter_id,p.position)=(new.course_id,new.revision,new.chapter_id,new.position);
  if found then
    new.node_revision_id:=retained;
    return new;
  end if;
  select * into strict previous from public.knowledge_node_revisions
    where id=original.current_revision_id and node_id=original.id;
  if previous.title=point->>'title' and previous.description=point->>'content' then
    new.node_revision_id:=previous.id;
    return new;
  end if;
  next_id:='revision-'||gen_random_uuid()::text;
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,
      mastery_criteria,created_by,previous_revision_id,change_reason)
    values(next_id,original.id,previous.version+1,point->>'title',point->>'content',previous.node_type,
      previous.mastery_criteria,author,previous.id,'Private course point publication');
  update public.knowledge_nodes set title=point->>'title',description=point->>'content',
    current_revision_id=next_id,updated_at=now() where id=original.id;
  new.node_revision_id:=next_id;
  return new;
end $$;
revoke all on function public.pin_authored_class_text() from public,anon,authenticated;
-- Trigger names determine order. Validate the reference first, then the author's own text.
create trigger pin_private_class_text before insert on public.class_course_point_positions
for each row execute function public.pin_authored_class_text();
