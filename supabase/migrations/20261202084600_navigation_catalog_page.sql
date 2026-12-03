-- Bound each collection independently; rows stay subject to the caller's RLS.
create function public.navigation_catalog_page(p_course text, p_sections text[], p_offset integer)
returns json language sql stable strict security invoker set search_path = ''
as $catalog$
  select json_build_object(
    'micro', case when 'micro' = any(p_sections) then (
      select coalesce(json_agg(json_build_object('id', page.id, 'knowledge_id', page.knowledge_id, 'required', page.required)
                               order by page.knowledge_id, page.id), '[]'::json)
      from (
        select id, knowledge_id, required from public.micro_learning_paths
        where course_id = p_course and status = 'published' and mode = 'learn'
        order by knowledge_id, id limit 500 offset p_offset
      ) as page
    ) end,
    'assignments', case when 'assignments' = any(p_sections) then (
      select coalesce(json_agg(json_build_object('id', page.id, 'display_order', page.display_order)
                               order by page.display_order, page.id), '[]'::json)
      from (
        select id, display_order from public.course_assignments
        where course_id = p_course
        order by display_order, id limit 500 offset p_offset
      ) as page
    ) end,
    'assignmentCoverage', case when 'assignmentCoverage' = any(p_sections) then (
      select coalesce(json_agg(json_build_object('id', page.id, 'assignment_id', page.assignment_id, 'node_id', page.node_id, 'required', page.required)
                               order by page.assignment_id, page.node_id, page.id), '[]'::json)
      from (
        select id, assignment_id, node_id, required from public.assignment_coverages
        where course_id = p_course
        order by assignment_id, node_id, id limit 500 offset p_offset
      ) as page
    ) end,
    'materials', case when 'materials' = any(p_sections) then (
      select coalesce(json_agg(json_build_object('id', page.id, 'display_order', page.display_order)
                               order by page.display_order, page.id), '[]'::json)
      from (
        select id, display_order from public.materials
        where course_id = p_course
        order by display_order, id limit 500 offset p_offset
      ) as page
    ) end,
    'materialCoverage', case when 'materialCoverage' = any(p_sections) then (
      select coalesce(json_agg(json_build_object('id', page.id, 'material_id', page.material_id, 'node_id', page.node_id)
                               order by page.material_id, page.node_id, page.id), '[]'::json)
      from (
        select id, material_id, node_id from public.material_knowledge_coverages
        where course_id = p_course
        order by material_id, node_id, id limit 500 offset p_offset
      ) as page
    ) end,
    'dependencies', case when 'dependencies' = any(p_sections) then (
      select coalesce(json_agg(json_build_object('source_assignment_id', page.source_assignment_id, 'target_assignment_id', page.target_assignment_id, 'strength', page.strength)
                               order by page.id), '[]'::json)
      from (
        select source_assignment_id, target_assignment_id, strength, id from public.assignment_dependencies
        where course_id = p_course
        order by id limit 500 offset p_offset
      ) as page
    ) end
  )
  from public.courses where id = p_course and lifecycle = 'published';
$catalog$;

revoke all on function public.navigation_catalog_page(text,text[],integer) from public, anon, authenticated, service_role;
grant execute on function public.navigation_catalog_page(text,text[],integer) to authenticated, service_role;
