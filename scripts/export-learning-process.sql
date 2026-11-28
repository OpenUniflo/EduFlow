\set ON_ERROR_STOP on
-- Run with psql -XqAt -v learner=<authorized UUID> -v cutoff=<UTC timestamp>
-- Supply the same secret study_key (at least 32 characters) for all authorized exports in a study.
-- Only structured data is exported. Keep the pseudonymization key outside research files.
begin transaction isolation level repeatable read read only;
select value from public.research_export_rows(:'learner'::uuid,:'cutoff'::timestamptz,:'study_key') with ordinality as rows(value,position) order by position;
commit;
