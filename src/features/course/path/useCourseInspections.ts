import {useEffect,useState} from "react";
import {applicationServices} from "@/app/services/applicationServices";
import type {NavigationPlan} from "@/shared/learning/navigation";

/** Display-only reads share the server's selected route. Never pair a
 * previous account, local revision or selected course version with a row. */
export function useCourseInspections(owner:string|undefined,courses:readonly {id:string;revision?:string}[],revision:string|number){
  const key=JSON.stringify([owner,revision,courses.map(c=>[c.id,c.revision])]);
  const [state,setState]=useState<{key:string;plans:ReadonlyMap<string, NavigationPlan|null>}>();
  useEffect(()=>{
    if(!owner || !courses.length)return;
    let live=true;
    void Promise.all(courses.map(async course=>{
      const plan=await applicationServices.learnerStateService.inspectNavigation(course.id).catch(()=>null);
      const matches=plan?.courseId===course.id && (!plan.courseRevision || plan.courseRevision===course.revision);
      return [course.id,matches?plan:null] as const;
    })).then(entries=>{if(live)setState({key,plans:new Map(entries)});});
    return ()=>{live=false;};
  },[key]);
  return state?.key===key ? state.plans : undefined;
}

