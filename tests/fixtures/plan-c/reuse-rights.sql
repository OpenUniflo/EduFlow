-- A61. Run as postgres on the isolated bootstrap only.
\set ON_ERROR_STOP on
begin;
set local role postgres;
do $$
declare
  author uuid:=gen_random_uuid();
  other_teacher uuid:=gen_random_uuid();
  learner uuid:=gen_random_uuid();
  course text:=gen_random_uuid()::text;
  original text:='draft-'||gen_random_uuid()::text;
  library text:=gen_random_uuid()::text;
  requested jsonb:=jsonb_build_array(jsonb_build_object('node_id',original));
  shared jsonb:=jsonb_build_array(jsonb_build_object('node_id',library));
  actor uuid;
begin
  if has_function_privilege('anon','public.reusable_point_revisions(uuid,jsonb,text)','execute')
    or has_function_privilege('authenticated','public.reusable_point_revisions(uuid,jsonb,text)','execute')
    or has_table_privilege('service_role','private.point_reuse_rights','select,insert,update,delete')
    then raise exception 'unexpected point grant access'; end if;
  insert into auth.users(id) values (author),(other_teacher),(learner);
  insert into public.profiles(id,role) values (author,'teacher'),(other_teacher,'teacher'),(learner,'student');
  insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values(course,'Sample','','1',author,true,'draft');
  insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload)
    values(course,author,2,jsonb_build_object('classPointVersion',1,'state',jsonb_build_object('addedKnowledgeCandidates',
      jsonb_build_array(jsonb_build_object('id',original,'title','Private','description','Original')))));
  insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
    values(library,'Library','Body','conceptual','[]','global','[]',library||':2','active');
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values(library||':2',library,2,'Library','Body','conceptual','[]',author::text,'Sample'),
          (library||':1',library,1,'Library','Never published','conceptual','[]',author::text,'Sample');
  set constraints all immediate;
  if not exists(select from public.reusable_point_revisions(author,requested,'draft') where authored and revision_id=original||':r1')
    or not exists(select from public.reusable_point_revisions(author,requested,'class'))
    or exists(select from public.reusable_point_revisions(author,requested,'public'))
    or exists(select from public.reusable_point_revisions(other_teacher,requested,'draft'))
    or exists(select from public.reusable_point_revisions(learner,shared,'draft'))
    then raise exception 'incorrect private scope or role'; end if;
  foreach actor in array array[author,other_teacher] loop
    if not exists(select from public.reusable_point_revisions(actor,shared,'public') where revision_id=library||':2')
      or exists(select from public.reusable_point_revisions(actor,jsonb_set(shared,'{0,revision_id}',to_jsonb(library||':1')),'draft'))
      or exists(select from public.reusable_point_revisions(actor,jsonb_set(shared,'{0,revision_id}',to_jsonb(original||':r1')),'draft'))
      then raise exception 'publication or pin mismatch'; end if;
  end loop;
  update private.point_reuse_rights set allow_public=false where revision_id=library||':2';
  if exists(select from public.reusable_point_revisions(other_teacher,shared,'public'))
    or not exists(select from public.reusable_point_revisions(other_teacher,shared,'class'))
    then raise exception 'audience mismatch'; end if;
  update private.point_reuse_rights set expires_at=now()-interval '1 day' where revision_id=library||':2';
  if exists(select from public.reusable_point_revisions(other_teacher,shared,'draft'))
    then raise exception 'expired source'; end if;
  update private.point_reuse_rights set expires_at=null,revoked_at=now() where revision_id=library||':2';
  update public.knowledge_nodes set status='active' where id=library;
  if exists(select from public.reusable_point_revisions(other_teacher,shared,'class'))
    then raise exception 'revocation reset'; end if;
  update public.courses set lifecycle='archived' where id=course;
  if exists(select from public.reusable_point_revisions(author,requested,'draft'))
    then raise exception 'archived source'; end if;
end $$;
rollback;
