\set ON_ERROR_STOP on
-- Provide learner, cutoff and keep_until as psql variables. The research key stays in the operator environment.
\getenv study_key EDUFLOW_STUDY_KEY
select public.save_research_export(:'learner'::uuid, :'cutoff'::timestamptz, :'study_key', :'keep_until'::timestamptz) as export_id;
