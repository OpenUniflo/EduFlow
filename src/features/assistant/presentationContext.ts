import type { AssistantContextSnapshot } from './assistantContract';

type Selection = Pick<AssistantContextSnapshot, 'knowledgeId' | 'chapterId' | 'lessonId' | 'positionId' | 'revision' | 'assignmentId' | 'edgeId' | 'actionId' | 'actionRunId' | 'selectedObject'>;

/** Replace presentation identity in full; never merge a previous view's selection. */
export function coursePresentationContext(input: {
  courseId: string;
  presentation: 'graph' | 'path' | 'capability';
  design: boolean;
  routeVersionId?: string;
  graph: Selection;
  path: Selection;
  capability: Selection;
}): AssistantContextSnapshot {
  const selection = input.presentation === 'graph' ? input.graph : input.presentation === 'path' ? input.path : input.capability;
  return {
    workspace: 'courses', experienceMode: input.presentation === 'graph' && input.design ? 'design' : 'learn',
    courseId: input.courseId, presentation: input.presentation === 'graph' ? 'skill-tree' : input.presentation === 'path' ? 'personal-route' : 'project-capability',
    ...(input.presentation !== 'graph' && input.routeVersionId ? { routeVersionId: input.routeVersionId } : {}), ...selection,
  };
}

export function learningPresentationContext(view: 'today' | 'knowledge' | 'history' | 'evidence', today: { courseId?: string; knowledgeId?: string }, evidence?: {sourceId?:string;runId?:string}): AssistantContextSnapshot {
  return { workspace: 'learning', experienceMode: 'learn', presentation: view, ...(view === 'today' ? today : view === 'evidence' ? {evidenceSourceId:evidence?.sourceId,diagnosisRunId:evidence?.runId} : {}) };
}

// A stored answer can reference only a concrete issued recommendation.
// Current access and the exact recommendation are checked by StudentCourse.
export function classNextAddress(path: unknown) {
  if (typeof path !== "string" || !/^\/classwork\/(?:access-)?[a-f0-9-]{36}\/course\?[^#\s\\]+$/i.test(path)) return;
  const params = new URLSearchParams(path.slice(path.indexOf("?") + 1));
  const required = ["point", "chapter", "station", "task", "nextRound", "edition"];
  for (const [key, value] of params) {
    if (!value || params.getAll(key).length !== 1 ||
        !required.includes(key) && key !== "lesson" && key !== "position") return;
  }
  if (required.every(key => params.has(key)) && /^assignment:.+/.test(params.get("station")!) &&
      /^\d+$/.test(params.get("edition")!) && ["task", "nextRound"].every(key => /^[a-f0-9-]{36}$/i.test(params.get(key)!))) return path;
}

export function fallbackAssistantContext(pathname: string, search?:string): AssistantContextSnapshot {
  const entry=/^\/classwork\/((?:access-)?[a-f0-9-]{36})\/course$/i.exec(pathname)?.[1];
  if(entry && search!==undefined){
    const params=new URLSearchParams(search);
    const valid=(v:string|null)=>v && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,239}$/.test(v)?v:undefined;
    if(["point","focus","chapter","lesson","position","task","receipt","station","nextRound","edition"]
      .some(key=>params.getAll(key).length>1))return {workspace:"courses",experienceMode:"learn"};
    const delivery=valid(params.get("task"));
    if((!delivery && ["task","point","chapter","lesson","position"].some(key=>params.has(key) && !valid(params.get(key)))) ||
      (delivery && params.has("receipt") && !valid(params.get("receipt"))))return {workspace:"courses",experienceMode:"learn"};
    return {workspace:"courses",experienceMode:"learn",classEntryId:entry,
      ...(delivery?{classDeliveryId:delivery,classReceiptId:valid(params.get("receipt"))}
        :{classChapterId:valid(params.get("chapter")),classPointId:valid(params.get("point")??params.get("focus")),
          ...(params.has("lesson")?{classLessonId:valid(params.get("lesson"))}:{}),
          ...(params.has("position")?{classPositionId:valid(params.get("position"))}:{})})};
  }
  const matched = /^\/courses\/([^/]+)/.exec(pathname)?.[1];
  const courseId = matched && matched !== 'create' ? decodeURIComponent(matched) : undefined;
  const workspace = pathname.startsWith('/archive') ? 'explore' : pathname.startsWith('/courses') ? 'courses' : pathname.startsWith('/teaching') ? 'teaching' : pathname.startsWith('/works') ? 'canvas' : 'learning';
  return { workspace, experienceMode: 'learn', ...(courseId ? { courseId } : {}) };
}
