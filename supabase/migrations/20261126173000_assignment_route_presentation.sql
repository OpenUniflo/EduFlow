alter table public.course_assignments
  add column route_presentation jsonb
  check (route_presentation is null or jsonb_typeof(route_presentation) = 'object');
