-- Extend only the instruction response. The release lock, immutable update
-- check, digest and whole-artifact request comparison stay in their original
-- transactions. This attachment is a fixed definition, never proof of a run.
do $migration$
declare
  body text := pg_get_functiondef('public.classwork_review_guard()'::regprocedure);
  marker text := $old$(new.artifact->'response') - array['kind','text']='{}'::jsonb$old$;
begin
  if cardinality(string_to_array(body,marker))<>2 then
    raise exception 'Unexpected class answer guard';
  end if;
  body:=replace(body,'  task jsonb;', '  task jsonb; work jsonb;');
  if strpos(body,'work jsonb;')=0 then raise exception 'Unexpected class answer declaration'; end if;
  body:=replace(body,$old$if task->>'mode'='instruction' then$old$,
    $new$if task->>'mode'='instruction' then
    work:=new.artifact#>'{response,linkedWork}';$new$);
  if strpos(body,'work:=new.artifact')=0 then raise exception 'Unexpected class answer mode'; end if;
  execute replace(body,marker,$new$(new.artifact->'response') - array['kind','text','linkedWork']='{}'::jsonb
      and (work is null or (
        jsonb_typeof(work)='object'
        and work - array['origin','workflowId','revision','name','definition','references','confirmation']='{}'
        and work->>'origin' in ('browser','server')
        and jsonb_typeof(work->'workflowId')='string' and work->>'workflowId' ~ '^[A-Za-z0-9_.:-]{1,160}$'
        and jsonb_typeof(work->'revision')='number' and work->>'revision' ~ '^[1-9][0-9]*$'
        and jsonb_typeof(work->'name')='string' and length(work->>'name') between 1 and 160
        and work#>>'{definition,schemaVersion}'='2.0'
        and work#>'{definition,workflowId}'=work->'workflowId'
        and work#>'{definition,revision}'=work->'revision'
        and work#>'{definition,name}'=work->'name'
        and jsonb_typeof(work#>'{definition,nodes}')='array'
        and jsonb_typeof(work->'references')='array' and jsonb_array_length(work->'references')<=32
        and jsonb_typeof(work->'confirmation')='string' and work->>'confirmation' ~ '^[0-9a-f]{64}$'
      ))$new$);
end $migration$;
