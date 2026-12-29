-- The unified editor submits the text of code and trace exercises as code.
-- Use the same authorized task revision as the reference contract. Keep the
-- source locks, expiry recheck and existing answer/workflow branches intact.
do $upgrade$
declare body text := pg_get_functiondef('private.pin_platform_inputs()'::regprocedure);
        edit record;
begin
  for edit in select * from (values
    ('declare refs jsonb;', 'declare refs jsonb; code_answer boolean;'),
    (' into refs from public.practice_tasks(',
     $new$, a.mode='instruction' and a.experience->>'type' in ('code','trace')
    into refs, code_answer from public.practice_tasks($new$),
    ($old$when 'workflow' then$old$,
     $new$when 'code' then code_answer and item.key='answer' and o.body->>'type'='text'
            and jsonb_typeof(new.response->'code')='string' and strpos(new.response->>'code',o.body->>'value')>0
          when 'workflow' then$new$)
  ) as changes(needle,replacement) loop
    if cardinality(string_to_array(body,edit.needle)) <> 2 then
      raise exception 'Unexpected platform input guard';
    end if;
    body := replace(body,edit.needle,edit.replacement);
  end loop;
  execute body;
end $upgrade$;
