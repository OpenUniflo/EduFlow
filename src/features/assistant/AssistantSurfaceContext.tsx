import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { createPortal } from 'react-dom';
import { useActiveAssistantObject } from './activeObject';
import { fallbackAssistantContext } from './presentationContext';
import { createContext, useCallback, useContext, useMemo, useState, useLayoutEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import type { MockSession } from '@/features/auth/types';
import type { AssistantContext } from './assistantContext';
import type { AssistantSurfaceCapability } from './assistantContract';
import { assistantSessionScopeForPath } from './assistantSessionScope';
import { AssistantSurface } from './components/EduFlowAssistant';

export type AssistantSurfaceProps={exerciseHelp?:{scope:string;reply?:(question:string)=>string;hint:string;example?:string;onOpenChange:(open:boolean)=>void};context?:AssistantContext;contextLabel:string;children?:ReactNode;drawerOpen?:boolean;className?:string;locked?:boolean;composerDisabled?:boolean;ownedCapabilities?:readonly AssistantSurfaceCapability[]};
type Registration={id:string;route:string;props:AssistantSurfaceProps;dialogHost?:HTMLElement|null};
const RegistrationContext=createContext<((registration:Registration|null,id:string)=>void)|null>(null);
export const useAssistantRegistration=()=>useContext(RegistrationContext);

export function GlobalAssistantSurface({session,children,onUpdateCapabilities,foreground,surfaceHost}:{surfaceHost?:HTMLElement|null;session:MockSession;children:ReactNode;foreground?:AssistantSurfaceProps;onUpdateCapabilities:(courseId?:string)=>void}) {
  // The portal target remains stable while its DOM host moves into/out of the native modal.
  // React therefore preserves the open panel and unsent composer instead of remounting them.
  const [portalContainer]=useState(()=>typeof document==='undefined'?null:document.createElement('div'));
  const location=useLocation();const [registration,setRegistration]=useState<Registration|null>(null);
  const host = surfaceHost ?? (registration?.route === location.pathname ? registration.dialogHost : null);
  useLayoutEffect(() => {
    if (!portalContainer) return;
    (host ?? document.body).appendChild(portalContainer);
    return () => portalContainer.remove();
  }, [host, portalContainer]);
  const register=useCallback((next:Registration|null,id:string)=>setRegistration(current=>next??(current?.id===id?null:current)),[]);
  const fallback=useMemo<AssistantSurfaceProps>(()=>{
    const classCourse = /^\/classwork\/[^/]+\/course$/.test(location.pathname);
    return {contextLabel:classCourse ? '班级课程' : '当前页面', context:{...fallbackAssistantContext(location.pathname,coursePreviewEnabled?location.search:undefined),userRole:session.role,capabilities:session.capabilities}};
  },[location.pathname,location.search,session]);
  const active=useActiveAssistantObject();
  const practice:AssistantSurfaceProps|undefined=active?.kind==="practice" ? {
    contextLabel:active.title,
    context:{workspace:"courses",experienceMode:"learn",presentation:"practice",userRole:session.role,
      capabilities:session.capabilities,courseId:active.courseId,assignmentId:active.assignmentId,
      attemptId:active.attemptId,resultId:active.resultId,revision:active.revision,actionRunId:active.actionRunId}
  } : undefined;
  const props=foreground ?? practice ?? (registration?.route===location.pathname?registration.props:fallback);
  // Non-Home surfaces keep their own conversation source; Home keeps the mainline.
  const scope=props.exerciseHelp?.scope??(foreground?'page:evidence':assistantSessionScopeForPath(location.pathname+(coursePreviewEnabled?location.search:"")));
  // Home is the full-chat surface; every other page keeps the contextual
  // trigger. Micro reserves room for it in the bottom action bar.
  const hideFloating=!foreground && (location.pathname==="/settings" || (location.pathname==="/" && !(host && props.exerciseHelp)));
  const surface=<AssistantSurface key={props.exerciseHelp?"exercise":"course"} {...props} context={props.context??(props.exerciseHelp?fallback.context:undefined)} session={session} assistantScope={scope} locked={false} onUpdateCapabilities={()=>onUpdateCapabilities(props.context?.courseId)}/>;
  return <RegistrationContext.Provider value={register}>{children}{!hideFloating?(portalContainer?createPortal(surface,portalContainer):surface):null}</RegistrationContext.Provider>;
}
