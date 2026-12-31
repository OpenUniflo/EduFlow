-- Apply after the class editor and its API have switched to exact lookups and
-- the eight-argument save routine. No existing membership or alias is removed.
drop function public.save_teaching_class(uuid,uuid,text,uuid[],uuid[]);
drop function public.search_teaching_directory(uuid,text);
notify pgrst,'reload schema';
