-- Extend the existing Micro interaction CHECK without changing its function OID.
do $migration$
declare
  previous_definition text;
begin
  if to_regprocedure('public.validate_micro_interaction_v2(jsonb)') is null then
    previous_definition := pg_get_functiondef('public.validate_micro_interaction(jsonb)'::regprocedure);
    execute replace(previous_definition, 'FUNCTION public.validate_micro_interaction(', 'FUNCTION public.validate_micro_interaction_v2(');
  end if;
end;
$migration$;

create or replace function public.validate_micro_interaction(candidate jsonb)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  granularity text;
  entries jsonb;
begin
  if candidate is null or coalesce(candidate->>'type','') not in ('tokenization-lab','sampling-lab') then
    return public.validate_micro_interaction_v2(candidate);
  end if;
  if candidate->>'mode' is distinct from 'explore' then return false; end if;

  if candidate->>'type' = 'sampling-lab' then
    entries := candidate->'candidates';
    if jsonb_typeof(entries) is distinct from 'array' then return false; end if;
    return jsonb_array_length(entries) between 2 and 12
      and (select count(distinct item->>'label') from jsonb_array_elements(entries) as x(item)) = jsonb_array_length(entries)
      and not exists (
        select 1 from jsonb_array_elements(entries) as x(item)
        where jsonb_typeof(item->'label') is distinct from 'string'
           or item->>'label' !~ '[^[:space:]]' or char_length(item->>'label') > 32
           or case when jsonb_typeof(item->'logit') = 'number' then abs((item->>'logit')::numeric) > 50 else true end
      );
  end if;

  foreach granularity in array array['samples','character','word','subword'] loop
    entries := case when granularity = 'samples' then candidate->'samples' else candidate->'vocabularies'->granularity end;
    if jsonb_typeof(entries) is distinct from 'array' then return false; end if;
    if jsonb_array_length(entries) not between 1 and (case when granularity = 'samples' then 4 else 128 end)
       or (select count(distinct item) from jsonb_array_elements(entries) as x(item)) <> jsonb_array_length(entries)
       or exists (
        select 1 from jsonb_array_elements(entries) as x(item)
         where jsonb_typeof(item) <> 'string' or item#>>'{}' !~ '[^[:space:]]'
            or char_length(item#>>'{}') > (case when granularity = 'character' then 1 else 48 end)
       ) then return false;
    end if;
  end loop;
  return true;
end;
$$;
