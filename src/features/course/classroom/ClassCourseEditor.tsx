import { attachCopyPaths } from "../authoring/copyMicro";
import { setReadingRequirement } from "../authoring/readingRequirement";
import { PointCopyEditor } from "../authoring/PointCopyEditor";
import {MicroAuthoringEditor} from "../authoring/MicroAuthoringEditor";
import {DraftMicroPreview} from "../authoring/DraftMicroPreview";
import type {IssuedMicroVersion} from "../authoring/previewMicroChoices";
import {linkAssignment,planAssignmentUnlink} from "../authoring/assignmentEdit";
import {ArticleDraftForm} from "../authoring/ArticleDraftForm";
import {saveCourseDraft} from "../authoring/draftWriter";
import { chapterScope } from "./chapterScope";
import { pointLabel, practiceLabel } from "./labels";
import {planPointRemoval} from "../authoring/pointRemoval";
import { copyReferencedPoint, updateReferencedPoint, referenceBody, type PointReference } from "../learningPoints/reference";
import { draftPracticeNotice } from "./practicePresentation";
import {Eye,Send,ArrowLeft,Workflow,FilePenLine,Info,Undo2,ClipboardCheck} from "lucide-react"
import {Modal} from "./RatingStudio"
import {changeSurface, panelParams,storedView,rememberView} from "./editorView"
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import { globalKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { apiRequest } from "@/shared/api/apiClient";
import {
  addDraftChapter, addDraftDependency, removeDraftDependency, validateDependencyAddition,
  updateDraftChapter,
  addExistingKnowledge,
  addKnowledgeCandidate,
  addMaterialLink,
  applyCourseAuthoringDraft,
  createEditableKnowledgeGraph,
  emptyCourseAuthoringDraft,
  moveCourseKnowledge,
  removeMaterialLink,
  type CourseAuthoringDraftState,
} from "../authoring/courseAuthoringDraft";
import { AssignmentAuthoringEditor } from "../authoring/AssignmentAuthoringEditor";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import { courseMap, type ClassCourseMap } from "./courseMap";
import { ClassCourseCanvas } from "./ClassCourseCanvas";
import { TeacherTaskPreview } from "./TeacherTaskPreview";
import type { PracticeTask } from "./model";
import {classRequest,useClassData} from "./client";
import {CourseNodeReading,CourseTaskStop} from "./CourseNodeReading";
import { PublishPanel } from "./PublishPanel";
import "./classroom.css";

const repo = applicationServices.courseAuthoringDraftRepository;
export function ClassCourseEditor({owner}:{owner:string}) {
  const { courseId = "" } = useParams(),
    [data, load] = useState<{
      base: CourseRuntimeData;
      state: CourseAuthoringDraftState;
      revision: number;
    }>(),
    [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    Promise.all([
      apiRequest<{ course: CourseRuntimeData }>(
        "/api/courses?id=" + encodeURIComponent(courseId),
      ),
      repo.getDraft(courseId),
    ])
      .then(([x, d]) => {
        if (!x.course) throw Error("没有找到课程。");
        if (live)
          load({
            base: x.course,
            state: d.draft?.state ?? emptyCourseAuthoringDraft(courseId),
            revision: d.draft?.revision ?? 0,
          });
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [courseId]);
  return data && data.base.course.id === courseId ? (
    <Editor owner={owner} key={courseId} {...data} />
  ) : (
    <main className="cw-page">
      <Link to="/teaching">教学管理</Link>
      <p role={error ? "alert" : "status"}>{error || "正在打开课程…"}</p>
    </main>
  );
}
function Editor({
  owner,base,
  state: initial,
  revision: initialRevision,
}: {
  owner:string; base: CourseRuntimeData;
  state: CourseAuthoringDraftState;
  revision: number;
}) {
  const [params, setParams] = useSearchParams();
  const navigate=useNavigate();
  const viewKey="class-editor:"+owner+":"+base.course.id
  const [memory]=useState<ReturnType<typeof storedView>>(()=>params.has("resume")?storedView(viewKey):{})
  const [resume]=useState(()=>({...memory}))
  const [studentView, setStudentView]=useState<ReturnType<typeof storedView>>(()=>({...memory}))
  const saved=useRef({query:"",panel:"",node:"",task:""})
  const [info,changeInfo]=useState<{title:string;targetOutcome:string}>()
  const [buffers,buffer]=useState<Record<string,string>>({})
  const [pendingMicro,setPendingMicro]=useState<CourseAuthoringDraftState["microPaths"]>();
  const unsaved=!!pendingMicro||!!info||Object.keys(buffers).length>0
  const [leave,leaving]=useState(false)
  const [scopeChoice,chooseScope]=useState<string[]>();
  const [chooseKind,askKind]=useState(false)
  const [newName,setNewName]=useState<{after:string;title:string}>()
  const preview=params.has("student");
  const past=preview?Number(params.get("revision"))||0:0;
  const classId=past?params.get("classId")??"":"";
  const history=useClassData<{
    map:ClassCourseMap; micro?:IssuedMicroVersion[]; tasks:(PracticeTask & {releaseId:string})[];
    versions:number[]; classId:string; classes:{id:string;name:string}[];
  }>("teaching-edition",{scope:"class",course:base.course.id,revision:String(past),classId},0,!!past,owner);
  const issued=history.data;
  const [,refreshPreview]=useState(0);
  useEffect(()=>{
    if (!issued?.micro?.length) return;
    const repository=applicationServices.microLearningRepository;
    const unsubscribe=repository.subscribe(()=>refreshPreview(value=>value+1));
    const paths=issued.micro.filter(path=>path.available).map(path=>path.id);
    // The teacher may have just published these paths in the same session.
    // DraftMicroPreview shows unavailable versions without substituting another path.
    void repository.refreshIssued?.(owner,paths).catch(()=>{});
    return unsubscribe;
  },[owner,issued]);
  const selectedClass=issued?.classes.find(c=>c.id===issued.classId);
  // Explicit class changes are encoded in the query. The latest published
  // class is the server default until the teacher chooses another one.
  const issuedStates=issued && new Map(issued.tasks.map(task=>[task.id,"已布置"]));
  const [undo, remember] = useState<CourseAuthoringDraftState[]>([]);
  const [draft, setDraft] = useState(initial),
    [revision, setRevision] = useState(initialRevision),
    [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const [taskForm, setTaskForm] = useState<{id?:string; field?:string;kind?:"workflow"|"instruction"}>();
  const [linkPicker, setLinkPicker] = useState(false);
  const [publish, setPublish] = useState<string | boolean>(false),
    [panel, open] = useState(params.get("task") ? "task" : params.get("node") ? (params.has("tasks")?"tasks":"node") : ""),
    [node, select] = useState(params.get("node") ?? ""),
    [taskId, selectTask] = useState(params.get("task") ?? ""),
    [chapter, chooseChapter] = useState("");
  const [nameEdit, setNameEdit] = useState<{ id: string; value: string } | null>(null);
  const [draggedTask,dragTask]=useState("");
  const [beforePoint,placeBefore]=useState("");
  const [connecting,connect]=useState("");
  const [edition,setEdition]=useState<number>();
  const owned=useClassData<{learningPoints?:boolean;courses:{id:string;edition?:number}[]}>("owned-courses",{});
  const published=edition??owned.data?.courses.find(c=>c.id===base.course.id)?.edition;
  const [materialId, setMaterialId] = useState("");
  const [query, type] = useState(""),
    [title, name] = useState("");
  const runtime = useMemo(
    () => applyCourseAuthoringDraft(base, draft),
    [base, draft],
  );
  const knowledge = useMemo(
    () =>
      createEditableKnowledgeGraph(
        applicationServices.knowledgeRepository.getVisibleGraph(
          globalKnowledgeAccess,
        ),
        draft,
      ),
    [draft],
  );
  const liveMap = useMemo(
    () => {
      const projection=courseMap(
        runtime,
        new Map(knowledge.nodes.map((n) => [n.id, draft.pointReferences?.[n.id] ?? n])),
        {...draft.learningNotes,...Object.fromEntries(Object.entries(draft.pointReferences??{}).map(([id,ref])=>[id,referenceBody(ref)]))},
        draft.knowledgeOrder, knowledge.edges.filter(e=>e.relation==="prerequisite"), draft.materialVersions,
      );
      const required=new Set(draft.requiredReadings);
      for(const chapter of projection.chapters) for(const point of chapter.nodes) {
        if(!required.has(point.id)) continue;
        point.readingRequired=true;
        point.minimumReadingSeconds=draft.readingSeconds?.[point.id];
      }
      return projection;
    },
    [runtime, knowledge, draft],
  );
  const studentMap=useMemo(()=>chapterScope(liveMap,draft.openChapterIds).map,[liveMap,draft.openChapterIds]);
  const map:ClassCourseMap=past ? issued?.map??{title:base.course.title,chapters:[]} : preview ? studentMap : liveMap;
  const nodes = map.chapters.flatMap((c) => c.nodes),
    selected = nodes.find((n) => n.id === node);
  const [reviewSource,setReviewSource]=useState<{point:string;source:PointReference}>();
  const [copySource,setCopySource]=useState<string>();
  const reference=draft.pointReferences?.[node];
  const legacy=!!owned.data?.learningPoints && !reference && draft.addedKnowledgeNodeIds.some(n=>n.nodeId===node);
  const current=reviewSource?.point===node ? reviewSource.source : undefined;
  const needsCopy=legacy && draft.learningNotes?.[node]!==undefined && draft.learningNotes[node]!==current?.description;
  async function checkSource(){
    setBusy(true);
    fail("");
    try {
      const {reference:source}=await classRequest<{reference?:PointReference}>("reusable-knowledge",{id:node});
      if(!source) throw new Error("原学习点暂不可引用。请核对可见范围。");
      setReviewSource({point:node,source});
    } catch(error){fail((error as Error).message);}
    finally{setBusy(false);}
  }
  async function acceptSource(){
    if(!current || busy || unsaved) return;
    const copyId=needsCopy ? "draft-knowledge-"+crypto.randomUUID() : undefined;
    try{
      const next=updateReferencedPoint(draft,node,current,copyId);
      if(await commit(next)){
        setReviewSource(undefined);
        if(copyId) inspect(copyId);
      }
    }catch(error){fail((error as Error).message);}
  }
  const savedNotes=reference?.supplement??selected?.content??"";
  const notes=buffers[node]??savedNotes;
  function withNotes(changes:Record<string,string>){
    const learningNotes={...draft.learningNotes};
    const pointReferences={...draft.pointReferences};
    for (const [id,value] of Object.entries(changes)){
      if (pointReferences[id]) pointReferences[id]={...pointReferences[id],supplement:value};
      else learningNotes[id]=value;
    }
    return {...draft,learningNotes,pointReferences};
  }
  function saveReading(seconds:number|null) {
    try {
      void commit(setReadingRequirement(draft,node,seconds));
    } catch (error) {
      fail((error as Error).message);
    }
  }
  async function forkPoint(text:string,id:string,seconds:number|null,paths:NonNullable<CourseAuthoringDraftState["microPaths"]>){
    if (!reference || busy || copySource!==node) return false;
    const next=setReadingRequirement(copyReferencedPoint(draft,node,id,text),id,seconds);
    if(!await commit(attachCopyPaths(next,id,paths))) return false;
    setCopySource(undefined);
    dropBuffer(node);
    inspect(id);
    return true;
  }
  const dropBuffer=(id:string)=>buffer(prev=>{const copy={...prev};delete copy[id];return copy})
  const infoValue=info??{title:runtime.course.title,targetOutcome:runtime.course.targetOutcome??""}
  useEffect(()=>{
    if(!preview){
      Object.assign(memory,{node,task:taskId,panel})
      rememberView(viewKey,memory)
    }
  },[memory,viewKey,node,taskId,panel,preview])
  useEffect(()=>{
    function protect(e:BeforeUnloadEvent){if(unsaved||busy){e.preventDefault();e.returnValue=true}}
    function record(){if(!preview)rememberView(viewKey,memory)}
    window.addEventListener("beforeunload",protect);window.addEventListener("pagehide",record)
    return()=>{window.removeEventListener("beforeunload",protect);window.removeEventListener("pagehide",record)}
  },[memory,viewKey,unsaved,busy,preview])
  function exit(){rememberView(viewKey,memory);navigate("/teaching")}
  async function commit(next: CourseAuthoringDraftState, undoing = false) {
    if (busy) return;
    setBusy(true);
    fail("");
    try {
      const saved = await saveCourseDraft(repo,base,next,revision);
      remember(stack => undoing ? stack.slice(0,-1) : [...stack.slice(-19), draft]);
      setRevision(saved.revision);
      setDraft(next);
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function saveMicro(paths:NonNullable<CourseAuthoringDraftState["microPaths"]>) {
    setPendingMicro(paths);
    if(await commit({...draft,microPaths:paths,microPathsEdited:true}))setPendingMicro(undefined);
  }
  async function removePoint(id:string) {
    try {
      const plan=planPointRemoval(draft,runtime,map,id);
      if(!window.confirm(plan.details.join("\n"))) return;
      if(await commit(plan.draft)) {
        dropBuffer(id);
        setParams(panelParams(params),{replace:true});
        open("");select("");selectTask("");
      }
    } catch(error) {fail((error as Error).message);}
  }
  function addConnection(from:string, to:string) {
    const check=validateDependencyAddition(nodes.map(n=>n.id),map.relations??[],from,to);
    if(!check.valid){fail(check.reason==="cycle"?"这条先修关系会形成循环。":check.reason==="self"?`请选择另一个${pointLabel}。`:"已有这条先修关系。");return;}
    void commit(addDraftDependency(draft,{id:"draft-edge-"+crypto.randomUUID(),source:from,target:to,relation:"prerequisite",strength:"hard",reason:"课程先修"})).then(ok=>{if(ok)connect("");});
  }
  const panelRoute = params.toString();
  const lastRoute = useRef<string | undefined>(undefined);
  useLayoutEffect(()=>{
    if(lastRoute.current===panelRoute)return;
    lastRoute.current=panelRoute;
    const route=new URLSearchParams(panelRoute)
    if(!route.has("student")&&route.has("info")){open("info");return}
    if(!route.has("student")&&route.has("resume")&&resume.node&&nodes.some(n=>n.id===resume.node)){
      setParams({view:resume.view==="route"?"route":"course",layer:resume.practice?"practice":"knowledge",node:resume.node,...(resume.task?{task:resume.task}:resume.panel==="tasks"?{tasks:"1"}:{})},{replace:true});return
    }
    const next=new URLSearchParams(panelRoute), id=next.get("node") ?? "", task=next.get("task") ?? "";
    select(id);selectTask(task);
    open(task ? "task" : id ? (next.has("tasks") ? "tasks" : "node") : "");

  },[panelRoute,map,resume,setParams,nodes]);
  function inspect(id: string, task = "", taskLayer=false) {
    if(!preview && connecting && id){addConnection(connecting,id);return;}
    const next=panelParams(params);
    if(id) next.set("anchor",id);
    if(next.get("view")!=="route")next.set("layer",taskLayer?"practice":"knowledge");
    if(id)next.set("node",id);
    if(task)next.set("task",task);
    if(taskLayer && !task)next.set("tasks","1");
    if(next.toString()!==panelRoute)setParams(next);
    if(taskLayer&&!task&&id){select(id);selectTask("");open("tasks");return;}
    setLinkPicker(false);
    name("");
    select(id);
    selectTask(task);

    open(task ? "task" : "node");
  }
  function newChapter(after=""){setNewName({after,title:""})}
  async function saveChapter(after:string,title:string) {
    const id="draft-chapter-"+crypto.randomUUID(), order=map.chapters.map(c=>c.id);
    if (map.chapters.some(c=>c.title===title)) {fail("该章节名称已存在，请换一个名称。");return;}
    order.splice(after?order.indexOf(after)+1:order.length,0,id);
    const next=addDraftChapter(draft,{id,courseId:base.course.id,title,order:order.indexOf(id)+1,description:"",outcome:"",color:base.course.accentColor??"#6e5be8"});
    if(await commit({...next,chapterOrder:order})){open("");setNewName(undefined);}
  }
  function picker(id: string,before?:string) {
    placeBefore(before??"");
    chooseChapter(id);
    type("");
    open("picker");
  }
  function insertPoint(state:typeof draft,id:string){
    const ordered=nodes.map(n=>n.id).filter(key=>key!==id);
    const index=ordered.indexOf(beforePoint);
    if(index>=0)ordered.splice(index,0,id);else ordered.push(id);
    return commit({...state,knowledgeOrder:ordered}).then(ok=>{ if(ok){ select(id);selectTask("");open("node"); }return ok;});
  }
  async function move(id: string, ch: string, before?: string) {
    const ordered = nodes.map((n) => n.id).filter((n) => n !== id);
    const inChapter = map.chapters
      .find((c) => c.id === ch)
      ?.nodes.filter((n) => n.id !== id);
    const last = inChapter?.[inChapter.length - 1];
    const pos = before
      ? ordered.indexOf(before)
      : last
        ? ordered.indexOf(last.id) + 1
        : ordered.length;
    ordered.splice(pos < 0 ? ordered.length : pos, 0, id);
    if (
      map.chapters.find((c) => c.id === ch)?.nodes.some((n) => n.id === id) &&
      ordered.every((value, i) => value === nodes[i]?.id)
    )
      return;
    await commit({
      ...moveCourseKnowledge(draft, id, ch),
      knowledgeOrder: ordered,
    });
  }
  const orphan = runtime.assignments.filter(
    (a) => !a.pointPlacement && !runtime.assignmentCoverages.some((v) => v.assignmentId === a.id),
  );
  const activeTask = runtime.assignments.find(a=>a.id===taskId);
  const covered = nodes.filter(n=>n.tasks.some(t=>t.id===taskId));
  const a = activeTask;
  const settings = owned.data?.learningPoints && a?.mode==="instruction"
    ? {minimumRuns:0,cases:[]} : a?.classPractice;
  const practice: PracticeTask | undefined = preview&&past ? history.data?.tasks.find(t=>t.id===taskId) : a && settings ? {
    ...a, ...settings, courseTitle:runtime.course.title, workflowTemplateId:a.workflowTemplateId ?? "",
    knowledge:a.pointPlacement ? [] : covered.map(n=>({id:n.id,title:n.title})), prerequisites:[], materials:[...new Map(covered.flatMap(n=>n.materials.map(m=>[m.id,m] as const))).values()]
  } : undefined;
  function linkDraft(id:string, target:string) {
    const task=orphan.find(a=>a.id===id);
    if (!task || !nodes.some(n=>n.id===target)) return;
    void commit({...draft,assignmentCoverages:linkAssignment(runtime.assignmentCoverages,task,target,crypto.randomUUID())});
  }
  function switchEdition(revision:number,group?:string){
    const next=panelParams(params);
    next.set("student","1");
    next.delete("anchor");
    if(revision)next.set("revision",String(revision));else next.delete("revision");
    if(group)next.set("classId",group);else next.delete("classId");
    setStudentView({view:studentView.view,practice:studentView.practice,route:studentView.route});
    open("");select("");selectTask("");
    setParams(next);
  }
  function previewTask(){
    const next=new URLSearchParams(params);
    next.set("preview","1");next.set("task",taskId);
    if(node)next.set("node",node);
    setParams(next);
  }
  const tools = (
    <>
      {preview ? (<>
        {(published||past>0)&&<select aria-label="预览课程版本" value={past} onChange={e=>switchEdition(Number(e.target.value))}>
          <option value={0}>当前草稿</option>
          {[...new Set([published,past,...(issued?.versions??[])])].filter(Boolean).map(v=><option key={v} value={v}>已发布 v{v}</option>)}
        </select>}
        {issued&&<select aria-label="预览班级" value={issued.classId} onChange={e=>switchEdition(past,e.target.value)}>
          {issued.classes.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>}
        <button className="cw-primary" onClick={()=>{
          const prev=saved.current
          setParams(new URLSearchParams(prev.query),{replace:true})
          select(prev.node);selectTask(prev.task);open(prev.panel)
          lastRoute.current=prev.query
        }}><ArrowLeft size={16}/>返回编辑</button>
      </>) : (
        <>
          <button disabled={busy} onClick={()=>{
            saved.current={query:params.toString(),panel,node,task:taskId}
            // The mounted tree keeps its live pose. Its cleanup captures the
            // editor camera after this click, so an earlier snapshot is stale.
            setStudentView({...memory,camera:memory.view === "route" ? memory.camera : undefined})
            const next=changeSurface(params,memory.view??"tree",!!memory.practice,node||params.get("anchor")||"",taskId);
            next.set("student","1");
            connect("");open("");select("");selectTask("");
            setParams(next)
          }}><Eye size={16}/>预览学生视角</button>
          <button
            className="cw-primary"
            disabled={busy}
            onClick={() => setPublish(true)}
          >
            <Send size={16}/>{published?"发布更新":"发布课程"}
          </button>
        </>
      )}
    </>
  );
  const taskActions = selected && <div className="cw-task-actions">
    <button onClick={()=>setLinkPicker(!linkPicker)} aria-expanded={linkPicker}>关联已有任务</button>
    <button onClick={()=>askKind(true)}>新建任务</button>
    {linkPicker && <ul className="cw-list">{runtime.assignments.filter(a=>!a.pointPlacement && !selected.tasks.some(t=>t.id===a.id)).map(a=><li key={a.id}>
      <button disabled={busy} onClick={async()=>{
        if(await commit({...draft,assignmentCoverages:linkAssignment(runtime.assignmentCoverages,a,selected.id,crypto.randomUUID())}))setLinkPicker(false);
      }}>{a.title}{orphan.some(t=>t.id===a.id)?" · 草稿":""}</button></li>)}
      {runtime.assignments.every(a=>a.pointPlacement || selected.tasks.some(t=>t.id===a.id)) && <li>暂无可关联的任务</li>}</ul>}
  </div>;
  let detail;
  if (panel === "info") detail=<form onSubmit={async e=>{e.preventDefault(); if(await commit({...draft,courseInfo:infoValue})){changeInfo(undefined);setParams(panelParams(params));open("")}}}>
    <h2>课程信息</h2><label>课程名称<input required maxLength={180} value={infoValue.title} onChange={e=>changeInfo({...infoValue,title:e.target.value})}/></label>
    <label>课程目标<textarea required value={infoValue.targetOutcome} onChange={e=>changeInfo({...infoValue,targetOutcome:e.target.value})}/></label><button className="cw-primary" disabled={busy||!infoValue.title.trim()||!infoValue.targetOutcome.trim()}>保存</button></form>;
  if (panel === "picker") {
    const matches = knowledge.nodes
      .filter(
        (n) =>
          !nodes.some((x) => x.id === n.id) &&
          n.title.toLowerCase().includes(query.toLowerCase()),
      )
      .slice(0, 15);
    detail = (
      <>
        <h2>添加{pointLabel}</h2>
        <label>
          名称或关键词
          <input
            autoFocus
            value={query}
            onChange={(e) => type(e.target.value)}
          />
        </label>
        <ul className="cw-list">
          {matches.map((n) => (
            <li key={n.id}>
              <span>{n.title}</span>
              <button
                disabled={busy}
                onClick={async () => {
                  let next=addExistingKnowledge(draft,n.id,chapter);
                  if(!draft.addedKnowledgeCandidates.some(c=>c.id===n.id)){
                    setBusy(true);
                    try{
                      const result=await classRequest<{title:string|null;reference?:PointReference}>("reusable-knowledge",{id:n.id});
                      if(result.reference){
                        next={...next,pointReferences:{...next.pointReferences,[n.id]:result.reference}};
                      }
                      if(result.title!==n.title){
                        fail("当前课程库无法复用「"+n.title+`」。请选择其他${pointLabel}，或在本章创建${pointLabel}。`);
                        return;
                      }
                    }catch(e){fail((e as Error).message);return}
                    finally{setBusy(false)}
                  }
                  await insertPoint(next,n.id);
                }}
              >
                复用
              </button>
            </li>
          ))}
        </ul>
        <button
          disabled={busy || !query.trim()}
          onClick={async () => {
            const id="draft-knowledge-" + crypto.randomUUID();
            await insertPoint(addKnowledgeCandidate(draft,{id,chapterId:chapter,title:query.trim(),description:""}),id);
          }}
        >
          创建{pointLabel}{query.trim() ? "「" + query.trim() + "」" : ""}
        </button>
      </>
    );
  }
  if (panel === "drafts")
    detail = (
      <>
        <h2>草稿任务</h2>
        {orphan.length ? (
          <ul className="cw-list">
            {orphan.map((a) => (
              <li key={a.id} draggable={!busy} onDragStart={e=>{e.dataTransfer.setData("application/x-eduflow-draft-task",a.id);dragTask(a.id)}} onDragEnd={()=>dragTask("")}>
                <button onClick={()=>inspect("",a.id)}>{a.title} ›</button>
                <label>关联{pointLabel}<select value="" onChange={e=>linkDraft(a.id,e.target.value)}
                  >
                    <option value="">请选择</option>
                    {nodes.map((n) => (
                      <option value={n.id} key={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p>没有待关联的任务。</p>
        )}
      </>
    );
  if (panel === "resources")
    detail = (
      <>
        <h2>课程材料</h2>
        <button disabled={busy} onClick={()=>{setMaterialId("");open("material")}}>添加文章材料</button>
        {runtime.materials.length ? (
          runtime.materials.map((m) => (
            <details key={m.id}>
              <summary>{m.title} · v{draft.materialVersions?.[m.id]??1}</summary>
              <small>引用位置 · {nodes.filter(n=>n.materials.some(x=>x.id===m.id)).map(n=>n.title).join("、")||"尚未关联"}</small><p>
                {m.segments
                  .flatMap((s) => [
                    s.content?.lead,
                    ...(s.content?.paragraphs ?? []),
                  ])
                  .filter(Boolean)
                  .join(" ")}
              </p>
              {draft.generatedMaterials.some((x) => x.id === m.id) &&
                m.type === "article" && (
                  <button
                    onClick={() => {
                      setMaterialId(m.id);
                      open("material");
                    }}
                  >
                    替换版本
                  </button>
                )}
            </details>
          ))
        ) : (
          <p>选择课程中的{pointLabel}即可添加学习材料。</p>
        )}
      </>
    );
  if (panel === "material")
    detail = <ArticleDraftForm key={materialId || "new"} runtime={runtime} draft={draft}
      materialId={materialId || undefined} busy={busy} cancel={()=>open("resources")}
      commit={async next=>{
        const saved=await commit(next);
        if(saved)open("resources");
        return !!saved;
      }}/>;
  if (panel === "node" && selected)
    detail = (
      <>
        <h2>{selected.title}</h2>
        <h3>{reference?"原有内容":"学习内容"}</h3>
        <p className="ct-read">{(reference?.description??selected.content) || "尚无学习内容。"}</p>
        {reference && <><button disabled={busy || !!pendingMicro} onClick={()=>{fail("");setCopySource(node);}}>创建副本并修改原文</button>
          {reference.supplement && <p className="ct-read">{reference.supplement}</p>}</>}
        {(reference || legacy) && <button disabled={busy || unsaved} onClick={checkSource}>
          {legacy?"核对旧版来源":"检查原点更新"}</button>}
        {legacy ? <p>此位置尚未固定来源。请先核对原文，再追加内容或创建副本。</p> :
        <details key={selected.id+"-content"} open={buffers[node]!==undefined||undefined}><summary>{reference?"编辑本课补充":"编辑学习内容"}</summary><label>{reference?"本课补充":"学习内容"}<textarea value={notes} onChange={e=>{const value=e.target.value;if(value===savedNotes)dropBuffer(node);else buffer(prev=>({...prev,[node]:value}))}} rows={4}/></label>
        <button disabled={busy || notes===savedNotes} onClick={e=>{const form=e.currentTarget.closest("details");void commit(withNotes({[node]:notes})).then(ok=>{if(ok){dropBuffer(node);form?.removeAttribute("open")}})}}>保存学习内容</button></details>}
        {owned.data?.learningPoints && !preview && draft.addedKnowledgeCandidates.some(c=>c.id===node) && (
          <><label><input type="checkbox" checked={draft.requiredReadings?.includes(node)??false}
            disabled={busy || (!selected.content.trim() && !draft.requiredReadings?.includes(node))}
            onChange={event=>saveReading(event.target.checked ? 0 : null)}/>
            要求学生确认读完本点正文</label>
          {draft.requiredReadings?.includes(node) && <form key={node+"-"+(draft.readingSeconds?.[node]??0)}
            onSubmit={event=>{
              event.preventDefault();
              const seconds=Number(new FormData(event.currentTarget).get("seconds"));
              saveReading(seconds);
            }}>
            <label>最低阅读秒数（0 表示不限）
              <input name="seconds" type="number" min={0} max={86400} step={1} required
                defaultValue={draft.readingSeconds?.[node]??0} disabled={busy}/>
            </label>
            <button type="submit" disabled={busy}>保存阅读时长</button>
          </form>}</>
        )}
        {owned.data?.learningPoints && base.course.classScoped && !preview &&
          <details key={node+"-micro"}>
            <summary>本课微学习</summary>
            <fieldset disabled={busy}>
              <MicroAuthoringEditor issuedOnly courseId={base.course.id} knowledgeId={node}
                paths={pendingMicro??draft.microPaths??[]} onPathsChange={paths=>void saveMicro(paths)}/>
              {pendingMicro && !busy && <>
                <button onClick={()=>void saveMicro(pendingMicro)}>重试保存微学习</button>
                <button onClick={()=>setPendingMicro(undefined)}>放弃未保存的微学习修改</button>
              </>}
            </fieldset>
          </details>}
        <h3>关联材料</h3>
        {!selected.materials.length&&<p>暂无关联材料</p>}
        {selected.materials.map((m) => (
          <details key={m.id}>
            <summary>{m.title} · v{m.version??1}</summary>
            <p>{m.content}</p>
            {!preview && (
              <button
                onClick={() =>
                  void commit(
                    removeMaterialLink(draft, {
                      nodeId: node,
                      materialId: m.id,
                    }),
                  )
                }
              >
                解除材料关联
              </button>
            )}
          </details>
        ))}
        {!preview && (
          <>
            <details><summary>管理关联材料</summary><label>
              复用课程材料
              <select
                value=""
                onChange={(e) =>
                  void commit(
                    addMaterialLink(draft, {
                      materialId: e.target.value,
                      nodeId: node,
                    }),
                  )
                }
              >
                <option value="">选择材料</option>
                {runtime.materials
                  .filter((m) => !selected.materials.some((x) => x.id === m.id))
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
              </select>
            </label>
            <details>
              <summary>添加文章材料</summary>
              <ArticleDraftForm key={node} runtime={runtime} draft={draft} nodeId={node} busy={busy}
                commit={async next=>!!(await commit(next))}/>
            </details>
            </details><h3>{practiceLabel} · {selected.tasks.length}</h3>{taskActions}
          </>
        )}
        {selected.tasks.map(t => <button key={t.id} onClick={()=>inspect(selected.id,t.id)}>{t.title} ›</button>)}
      </>
    );
  if(panel==="node" && selected){
    if(preview){
      const publishedPaths=owned.data?.learningPoints ? applicationServices.microLearningRepository.listPathsForKnowledge(node,{mode:"learn"})
        .filter(path=>path.status==="published" && (path.scope==="global" || path.courseId===base.course.id)) : [];
      const paths=base.course.classScoped && !past
        ? [...publishedPaths.filter(p=>p.scope==="global"),...(draft.microPaths??[]).filter(p=>p.knowledgeId===node && p.mode==="learn" && p.status!=="archived")]
        : publishedPaths;
      const showMicro=past ? issued?.micro?.some(row=>row.pointId===node) : paths.length>0;
      detail=<CourseNodeReading map={map} node={selected} taskStates={issuedStates}
        openNode={id=>inspect(id)} openTask={id=>inspect(node,id)}
        activities={showMicro ? <DraftMicroPreview key={JSON.stringify([node,past,classId])} knowledgeId={node}
          issued={past ? issued?.micro : undefined} paths={paths}/> : undefined} simulateReading/>;
    }
    else detail=<>{detail}<section className="cw-relations"><h3>知识先修</h3>{map.relations?.filter(r=>r.source===node||r.target===node).map(r=><p key={r.id}>{nodes.find(n=>n.id===r.source)?.title} → {nodes.find(n=>n.id===r.target)?.title} {owned.data?.learningPoints && !draft.addedDependencies.some(edge=>edge.id===r.id)
        ? <small>原有先修关系 · 创建副本后可修改</small>
        : <button disabled={busy} onClick={()=>void commit(removeDraftDependency(draft,r.id))}>解除</button>}</p>)}
    <button onClick={()=>{connect(node);open("");}}>连接后续学习点</button>
    {owned.data?.learningPoints && (draft.addedKnowledgeNodeIds.some(item=>item.nodeId===node) ||
      draft.addedKnowledgeCandidates.some(item=>item.id===node)) &&
      <button disabled={busy || unsaved} onClick={()=>void removePoint(node)}>从课程移除学习点</button>}
    </section></>;
  }
  if(panel==="tasks"&&selected)detail=<><h2>{selected.title}的{practiceLabel}</h2>{selected.tasks.map(t=><button key={t.id} onClick={()=>inspect(node,t.id)}>{t.title} ›</button>)}{!selected.tasks.length&&<p>暂无对应{practiceLabel}</p>}{!preview&&taskActions}</>;
  if(preview && panel==="tasks" && selected)detail=<CourseNodeReading map={map} node={selected} tasksOnly taskStates={issuedStates} openNode={id=>inspect(id)} openTask={id=>inspect(node,id,true)}/>;
  if (panel === "task" && activeTask && !past) detail=<>
    <small>{practiceLabel}{!covered.length ? " · 草稿" : ""}</small><h2>{activeTask.title}</h2>
    <p>{activeTask.description}</p><h3>预期产出</h3><p>{activeTask.expectedOutput}</p>
    <h3>{activeTask.mode==="workflow"?"任务要求":"评价标准"}</h3><ul>{activeTask.acceptanceCriteria.map((x,i)=><li key={i}>{x}</li>)}</ul>
    <p>{activeTask.pointPlacement ? "所在学习点" : `关联${pointLabel}`} · {covered.map(n=>n.title).join("、") || "尚未关联"}</p>
    {!preview&&<button className="cw-primary" onClick={()=>setTaskForm({id:taskId})}>编辑任务</button>}
    {activeTask.mode !== "workflow" ? !owned.data?.learningPoints && <p className="cw-practice-notice">{draftPracticeNotice}</p> :
      !practice && <p>请先补全工作流实训设置，再布置给班级。</p>}
    {!preview && <>
      {(activeTask.mode === "workflow" || owned.data?.learningPoints) && <>
        {practice && <button onClick={previewTask}>预览学生任务</button>}
        {practice && <button disabled={busy} onClick={()=>setPublish(activeTask.id)}>布置给班级</button>}
        <Link className="cw-back" to={"/teaching/submissions?" + new URLSearchParams({course:base.course.id,task:taskId,node})}>查看班级提交</Link>
      </>}

      {covered.some(n=>n.id===node) && <button disabled={busy} onClick={async()=>{
        const plan=planAssignmentUnlink(runtime.assignments,runtime.assignmentCoverages,runtime.assignmentDependencies,taskId,node);
        if(!plan || !window.confirm(plan.message))return;
        if(await commit({...draft,assignments:plan.assignments,assignmentCoverages:plan.coverages}))inspect(node);
      }}>解除与本{pointLabel}的关联</button>}
      {!covered.length && <label>关联{pointLabel}<select value="" onChange={e=>linkDraft(taskId,e.target.value)}><option value="">选择{pointLabel}</option>{nodes.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></label>}
    </>}
  </>;
  const frozenTask=issued?.tasks.find(t=>t.id===taskId);
  if (preview && panel==="task" && selected && (past||practice)) {
    detail=<CourseTaskStop node={selected} map={map} taskId={taskId} taskStates={issuedStates} preview openNode={id=>inspect(id)} openTask={previewTask}/>;
  }
  if (params.has("preview") && practice && (!past || (selectedClass && frozenTask))) {
    return <TeacherTaskPreview draft={practice} initialRelease={past||undefined} initialClassId={selectedClass?.id}
      frozen={selectedClass && frozenTask ? {id:frozenTask.releaseId,className:selectedClass.name}:undefined}
      close={()=>{const next=new URLSearchParams(params);next.delete("preview");setParams(next,{replace:true})}}/>;
  }
  if(preview && !["node","task","tasks"].includes(panel))detail=undefined;
  return (
    <main className="cw-page cw-course">
      {error && <p role="alert">{error}</p>}
      <ClassCourseCanvas courseId={base.course.id} memory={preview?studentView:memory} back={()=>unsaved?leaving(true):!busy&&exit()} cancelConnection={connecting?()=>connect(""):undefined}
        backLabel="课程列表" backTo="/teaching"
        map={map} designStatus={preview ? "学生视角 · 只读预览" : busy?"正在保存…":unsaved?"本页暂存 · 有未保存修改":published ? (published===revision ? "已发布 · v"+published : "草稿 v"+revision+" · 班级 v"+published) : "课程草稿"}
        initialTaskLayer={params.get("view")!=="route" && (panel==="task" || panel==="tasks")}
        edit={
          preview
            ? undefined
            : {
                saving: busy, draftCount:orphan.length,
                options:<>
          <button onClick={()=>{name(runtime.course.title);open("info");}}><Info size={16}/>课程信息</button>
          {owned.data?.learningPoints && <button disabled={busy || unsaved || !liveMap.chapters.length}
            onClick={()=>chooseScope(liveMap.chapters.filter(c=>!draft.openChapterIds || draft.openChapterIds.includes(c.id)).map(c=>c.id))}>开放章节</button>}
          <button disabled={busy || !undo.length} onClick={()=>{ const prev=undo[undo.length-1]; if(prev) void commit(prev,true); }}><Undo2 size={16}/>撤销</button>
          <Link to={"/teaching/submissions?course=" + base.course.id}>
            <ClipboardCheck size={16}/>班级提交
          </Link>
                </>,
                naming: nameEdit?.id ?? null,
                nameValue: nameEdit?.value ?? "",
                changeName: value => setNameEdit(current => current && {...current, value}),
                editName: id => {
                  const target = map.chapters.find(c => c.id === id);
                  setNameEdit(target ? {id: target.id, value: target.title} : null);
                },
                draggedTask, renameChapter:async(id,title)=>{
                  if(await commit(updateDraftChapter(draft,id,{title})))setNameEdit(null);
                },
                addChapter: newChapter,
                addNode: picker,
                move, linkDraft, addConnection,
                reorderChapter:(id,before)=>{
                  if (id===before) return;
                  const chapterIds = map.chapters.map(c => c.id);
                  const target = chapterIds.indexOf(before);
                  if (target < 0 || !chapterIds.includes(id)) return;
                  const order = chapterIds.filter(chapterId => chapterId !== id);
                  order.splice(target, 0, id);
                  void commit({...draft,chapterOrder:order});
                },
                resources: () => open("resources"),
                drafts: () => open("drafts"),
              }
        }
        tools={<>{connecting&&<span role="status">选择后续{pointLabel} <button onClick={()=>connect("")}>取消连线</button></span>}{tools}</>}
        selected={node} selectedTask={taskId}
        taskStates={issuedStates}
        pending={!!past && !issued && <div className="cw-course-empty" role={history.error?"alert":"status"}>
          {history.error || "正在读取班级发布版本…"}
          {history.error && <button onClick={()=>switchEdition(0)}>返回当前草稿</button>}
        </div>}
        inspect={inspect}
        close={() => {
          const next=panelParams(params);
          if(node)next.set("anchor",node);
          if(next.toString()!==panelRoute)setParams(next,{replace:true});
          open("");
          select("");
          selectTask("");
        }}
        nodeDetail={detail}
      />
      {copySource===node && reference && <Modal title="创建独立副本" close={()=>{if(!busy)setCopySource(undefined);}}>
        <PointCopyEditor key={JSON.stringify([node,reference.revisionId])} source={base.course.classScoped ? node : undefined} course={base.course.id} reference={reference} supplement={notes} disabled={busy}
          cancel={()=>setCopySource(undefined)} save={forkPoint} saveError={error}/>
      </Modal>}
      {current && <Modal title="核对学习点修订" close={()=>{if(!busy)setReviewSource(undefined);}} footer={<>
        <button disabled={busy} onClick={()=>setReviewSource(undefined)}>取消</button>
        {current.revisionId!==reference?.revisionId && <button className="rf-primary" disabled={busy || unsaved} onClick={acceptSource}>
          {needsCopy?"创建独立副本":legacy?"确认引用":"升级本课引用"}</button>}
      </>}>
        <h3>本课当前正文</h3><p className="ct-read">{reference?.description??selected?.content}</p>
        <h3>来源最新修订 · {current.title}</h3><p className="ct-read">{current.description}</p>
        <p>{current.revisionId===reference?.revisionId?"已引用最新修订。":needsCopy
          ?"旧正文与当前来源不一致。保留旧正文并创建副本，学习进度不与原点互认。"
          :"保留本课补充内容和关联任务。已发布版本及学生历史记录不变。"}</p>
        {error && <p role="alert">{error}</p>}
      </Modal>}
      {leave&&<Modal title="保留未保存的修改？" close={()=>leaving(false)} footer={<>
       <button onClick={()=>leaving(false)}>继续编辑</button>
       <button onClick={exit} disabled={busy}>放弃修改</button>
       <button className="rf-primary" disabled={busy||!infoValue.title.trim()} onClick={async()=>{
        if(await commit({...withNotes(buffers),...(info?{courseInfo:info}:{})}))exit()
       }}>保存草稿并离开</button></>}><p>课程信息和学习内容暂存在本页，保存后才能用于发布。</p>{error&&<p role="alert">{error}</p>}</Modal>}
      {scopeChoice && <Modal title="开放章节" close={()=>chooseScope(undefined)}>
        <p>本版只发布勾选的章节。修改范围后需重新发布，不改变学生已获得的旧版本。</p>
        <fieldset><legend>学生可见的章节</legend>
          {liveMap.chapters.map(ch=><label key={ch.id} className="cw-class-choice">
            <input type="checkbox" disabled={busy} checked={scopeChoice.includes(ch.id)}
              onChange={e=>chooseScope(e.target.checked?[...scopeChoice,ch.id]:scopeChoice.filter(id=>id!==ch.id))}/>
            {ch.title}</label>)}
        </fieldset>
        {!chapterScope(liveMap,scopeChoice).valid && <p role="alert">至少开放一章，并保留必修前置学习点和同一任务关联的所有学习点。</p>}
        {error && <p role="alert">{error}</p>}
        <button className="rf-primary" disabled={busy || !chapterScope(liveMap,scopeChoice).valid} onClick={async()=>{
          if(await commit({...draft,openChapterIds:scopeChoice.length===liveMap.chapters.length?undefined:scopeChoice}))
            chooseScope(undefined);
        }}>保存开放范围</button>
      </Modal>}
      {newName&&<Modal title="新建章节" close={()=>setNewName(undefined)}><form onSubmit={e=>{e.preventDefault();if(newName.title.trim())void saveChapter(newName.after,newName.title.trim())}}>
      <label>章节名称<input autoFocus required maxLength={120} value={newName.title} onChange={e=>setNewName({...newName,title:e.target.value})}/></label>
      <button className="rf-primary" disabled={busy||!newName.title.trim()}>创建章节</button>{error&&<p role="alert">{error}</p>}</form></Modal>}
      {chooseKind&&<Modal title="新建任务" close={()=>askKind(false)}><p>{selected?.title} · 选择任务类型</p>
      <button className="rf-option" onClick={()=>{askKind(false);setTaskForm({kind:"workflow"})}}><Workflow/><strong>工作流实训</strong>配置测试案例和任务要求，可布置给班级。</button>
      <button className="rf-option" onClick={()=>{askKind(false);setTaskForm({kind:"instruction"})}}><FilePenLine/><strong>一般实践</strong>{owned.data?.learningPoints ? "学生提交文字或链接，教师批阅。" : "仅供教师备课，发布后班级学生看不到这项任务。"}</button></Modal>}
      {taskForm && <AssignmentAuthoringEditor key={taskForm.id ?? "new-task"} focus={runtime.assignments.find(a=>a.id===taskForm.id)}
        courseId={base.course.id} knowledgeId={node} assignments={runtime.assignments} coverages={runtime.assignmentCoverages}
        dialog={{allowCriterion:!!owned.data?.learningPoints,allowPracticeOnly:!!owned.data?.learningPoints,kind:taskForm.kind,close:()=>setTaskForm(undefined),field:taskForm.field,nodeTitle:selected?.title,error}}
        onChange={(assignments,assignmentCoverages)=>commit({...draft,assignments,assignmentCoverages})}/>}
      {publish && (
        <PublishPanel pendingDraft={unsaved} generalIds={owned.data?.learningPoints ? [] : runtime.assignments.filter(a => a.mode !== "workflow").map(a => a.id)}
          courseId={base.course.id} taskId={typeof publish === "string" ? publish : undefined} editTask={item=>{
            setPublish(false);inspect(item.node,item.id);
            if(item.field!=="knowledge")setTaskForm({id:item.id,field:item.field});
          }}
          close={() => setPublish(false)} onPublished={()=>setEdition(revision)}
        />
      )}
    </main>
  );
}
