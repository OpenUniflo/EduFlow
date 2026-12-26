-- Existing 'runs' releases still require a full work. New 'proofs' releases
-- use the minimal v3 receipt, with no output fields or shared definition.
-- Each declared run must identify the exact inputs pinned by the write RPC.
create function private.check_run_inputs(work jsonb, inputs jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare actual jsonb;
begin
  if inputs='{}' then
    if work ? 'inputVersions' then raise exception 'Unexpected input versions' using errcode='22023'; end if;
    return;
  end if;
  select jsonb_agg(jsonb_build_object('runId',proof->'runId','fields',inputs) order by seq)
    into actual from jsonb_array_elements(work->'caseResults') with ordinality p(proof,seq);
  if actual is null or work->'inputVersions' is distinct from actual then
    raise exception 'Run input versions do not match the submission' using errcode='22023';
  end if;
end $$;
revoke all on function private.check_run_inputs(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Class references are inserted in the same transaction after the receipt.
-- Compare against the pinned rows at commit, including direct server writes.
create function private.check_class_run_inputs() returns trigger
language plpgsql security definer set search_path='' as $$
declare inputs jsonb;
begin
  select coalesce(jsonb_object_agg(r.input,r.snapshot_id),'{}') into inputs
    from private.submission_output_references r where r.submission_id=new.id;
  perform private.check_run_inputs(new.artifact,inputs);
  return null;
end $$;
revoke all on function private.check_class_run_inputs() from public,anon,authenticated,service_role;
create constraint trigger check_class_run_inputs after insert on public.class_task_submissions
  deferrable initially deferred for each row when (new.artifact->'version'='3')
  execute function private.check_class_run_inputs();

-- Keep the established validation of closure, case identity, distinct launches,
-- results, locking and historical receipts. Fail the migration on a stale guard.
do $$
declare body text; marker text; fn regprocedure;
begin
  body:=pg_get_functiondef('private.check_selected_results(jsonb,jsonb,text,text)'::regprocedure);
  marker:=$old$task->>'submissionMode'='results' and jsonb_typeof(fields)='array' and jsonb_array_length(fields) between 1 and 128$old$;
  if strpos(body,marker)=0 or strpos(body,$old$'caseResults','releaseId','templateId','confirmation','pack'$old$)=0
    then raise exception 'Unexpected run validation'; end if;
  body:=replace(body,marker,$new$(
      (task->>'submissionMode'='results' and jsonb_typeof(fields)='array' and jsonb_array_length(fields) between 1 and 128)
      or (task->>'submissionMode'='proofs' and required_runs>0 and fields is null and
          not (task ? 'includeDefinition') and not (work ? 'pack'))
    )$new$);
  execute replace(body,$old$'caseResults','releaseId','templateId','confirmation','pack'$old$,
    $new$'caseResults','releaseId','templateId','confirmation','pack','inputVersions'$new$);

  foreach fn in array array['public.classwork_review_guard()'::regprocedure,
      'private.guard_selected_class_results()'::regprocedure,
      'private.guard_selected_platform_results()'::regprocedure] loop
    body:=pg_get_functiondef(fn);
    marker:=$old$->>'submissionMode'='results'$old$;
    if strpos(body,marker)=0 then raise exception 'Unexpected issued mode guard %',fn; end if;
    body:=replace(body,marker,$new$->>'submissionMode' in ('proofs','results')$new$);
    if fn='private.guard_selected_platform_results()'::regprocedure then
      marker:=$old$perform private.check_selected_results(task.practice_settings,work,task.workflow_template_id,edition);$old$;
      if strpos(body,marker)=0 or strpos(body,$old$and snapshot->>'delivery'='results'$old$)=0
        then raise exception 'Unexpected platform run guard'; end if;
      body:=replace(body,$old$if snapshot->>'delivery'='results'$old$,
        $new$if snapshot->>'delivery' in ('proofs','results')$new$);
      body:=replace(body,$old$and snapshot->>'delivery'='results'$old$,
        $new$and snapshot->>'delivery'=task.practice_settings->>'submissionMode'$new$);
      body:=replace(body,marker,marker||$new$
  perform private.check_run_inputs(work,coalesce(new.response->'practiceInputs','{}'));$new$);
    end if;
    execute body;
  end loop;

  foreach fn in array array['public.submitted_practice_outputs(uuid,uuid)'::regprocedure,
      'public.platform_submitted_inputs(uuid,uuid)'::regprocedure] loop
    body:=pg_get_functiondef(fn);
    marker:=$old$not in ('definition','results')$old$;
    if strpos(body,marker)=0 then raise exception 'Unexpected input reader %',fn; end if;
    execute replace(body,marker,$new$not in ('definition','proofs','results')$new$);
  end loop;
end $$;
