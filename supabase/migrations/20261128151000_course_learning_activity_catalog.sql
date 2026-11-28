-- An approved activity teaches a versioned standard within a course.
-- Multiple assignments may refer to this single published learning resource.
create table public.course_criterion_activities (
  course_id text not null references public.courses(id),
  criterion_id text not null,
  criterion_version integer not null,
  path_id text not null references public.micro_learning_paths(id),
  path_revision integer not null,
  purpose text not null check (purpose in ('example','guided','check')),
  position integer not null check (position >= 0),
  primary key (course_id,criterion_id,criterion_version,path_id,path_revision),
  foreign key (criterion_id,criterion_version) references public.mastery_criteria(id,version)
);
alter table public.course_criterion_activities enable row level security;
revoke all on public.course_criterion_activities from anon, authenticated, public;
grant select,insert,update,delete on public.course_criterion_activities to service_role;
insert into public.course_criterion_activities
select course_id,criterion_id,criterion_version,path_id,path_revision,min(purpose),min(position)
from public.personal_learning_goal_activities
group by course_id,criterion_id,criterion_version,path_id,path_revision
having count(distinct purpose)=1;
