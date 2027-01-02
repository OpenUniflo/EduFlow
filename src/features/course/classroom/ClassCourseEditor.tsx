import {coursePositions,positionReadings} from "@/features/learning/state/pointProgress";
import {usePracticeConfirmation} from "../practice/PracticeConfirmDialog";
import {CourseMilestones,MilestoneButton,localMilestoneNotice} from "./CourseMilestones";
import {usePracticePreview} from "./practicePreviewContext";
import {IndependentPractice} from "./IndependentPractice";
import type {PracticeMove} from "../authoring/practiceLinks";
import { restoreDraft } from "../authoring/restoreDraft";
import {courseInputScope,discardCourseEditorInputs,restoreCourseEditorInputs,retainCourseEditorInputs} from "../authoring/courseEditorInputs";
import {editionRelations} from "../authoring/editionDraft";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {editCourseMicro} from "../authoring/microEdits";
import {editPlatformPoint} from "../learningPoints/platformReferences";
import { attachCopyPaths } from "../authoring/copyMicro";
import { setReadingRequirement } from "../authoring/readingRequirement";
import { PointCopyEditor } from "../authoring/PointCopyEditor";
import {LearningOrder,type Connection} from "./LearningOrder";
import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import {MicroAuthoringEditor} from "../authoring/MicroAuthoringEditor";
import {TeacherCoursePreview} from "./TeacherCoursePreview";
import type {TeachingEdition,TeachingPlan} from "./simulationActivities";
import {linkAssignment,planAssignmentUnlink} from "../authoring/assignmentEdit";
import {ArticleDraftForm} from "../authoring/ArticleDraftForm";
import {saveCourseDraft} from "../authoring/draftWriter";
import { chapterScope } from "./chapterScope";
import { pointLabel, practiceLabel, publicationLabel, taskChoiceTitles } from "./labels";
import {planCourseChapterRemoval,planCoursePointRemoval} from "../authoring/pointRemoval";
import { editPointBodies, upgradePinnedReference, copyReferencedPoint, updateReferencedPoint, referenceBody, type PointReference } from "../learningPoints/reference";
import { draftPracticeNotice } from "./practicePresentation";
import {PracticeActions} from "./PracticeActions";
import {Button} from "@/shared/ui/Button";
import {BookOpen,Copy,RefreshCw,Eye,Flag,Send,ArrowLeft,Info,Undo2,ClipboardCheck,ChevronRight,SquarePen,Unlink,Plus,Link2} from "lucide-react"
import {Modal} from "./RatingStudio"
import type {ChapterLocation} from "@/shared/learning/courseLocations";
import {type MilestoneLink,courseLocation,RelationSwitch,relationView,selectPlacement,TaskChain,useRelationLayer} from "./courseSurface";
import {courseViewState,changeSurface, panelParams,storedView,rememberView} from "./editorView"
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { CoursePageHeader } from "../pages/CoursePageHeader";
import { ClassReadState } from "./ClassReadState";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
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
  moveCourseKnowledge,
  removeMaterialLink,
  type CourseAuthoringDraftState,
} from "../authoring/courseAuthoringDraft";
import { AssignmentAuthoringEditor } from "../authoring/AssignmentAuthoringEditor";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import { courseMap,teachingOrder, type ClassCourseMap } from "./courseMap";
import { ClassCourseCanvas } from "./ClassCourseCanvas";
import {draftTask} from "./courseSimulation";
import {ClassTextEditor,type ClassTextScope} from "../authoring/ClassTextEditor";
import {AuthoringAccess,useAuthoringAccess} from "../authoring/AuthoringAccess";
import {classRequest,useClassData} from "./client";

import { PublishPanel } from "./PublishPanel";
import "./classroom.css";

export function ClassCourseEditor({owner}:{owner:string}) {
  const {courseId=""}=useParams();
  const [params]=useSearchParams();
  return <AuthoringAccess actor={owner} courseId={courseId} preview={params.has("student") || params.has("preview")}>
    <OpenCourse owner={owner} courseId={courseId}/>
  </AuthoringAccess>;
}

function CourseOpening({title,preview,onBack}:{title:string;preview?:boolean;onBack():void}){
  const [params]=useSearchParams();
  const view=params.get("view")==="route"?"route":"tree";
  const status=preview?"正在核对预览内容…":"正在打开课程…";
  return <main className="cw-page cw-course">
    <div className="cw-map ef-course-page ef-imm-page" data-role={preview?"preview":"design"} data-view={view}>
      <div className="ef-course-page-header-region">
        <CoursePageHeader courseTitle={title} authenticated designStatus={status}
          model={{chapterCount:0,total:0,learned:0,progress:0,currentChapter:null}}
          backLabel={preview?"编辑":"教学管理"} onBack={onBack} view={view} pending onViewChange={()=>{}}/>
      </div>
      <div className="cw-map-stage" aria-busy="true"><p className="cw-course-empty" role="status">{status}</p></div>
    </div>
  </main>;
}
function OpenCourse({owner,courseId}:{owner:string;courseId:string}){
  const navigate=useNavigate();
  const {state}=useLocation();
  const scope=useAuthoringAccess();
  const repo=useMemo(()=>scope.draftStore(applicationServices.courseAuthoringDraftRepository),[scope]);
  const [maintenance,showText]=useState<ClassTextScope>();
  const [data, load] = useState<{
      base: CourseRuntimeData;
      state: CourseAuthoringDraftState;
      revision: number;
      inputScope: ReturnType<typeof courseInputScope>;
    }>(),
    [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    void repo.getDraft(courseId)
      .then(async d=>{
        if(!live)return;
        if(d.authority?.maintenance){
          if(!d.localText?.points.length || !d.authority.draftRevision)throw Error("没有可维护的课内文字。");
          showText({grant:d.authority.maintenance,draft:d.localText,revision:d.authority.draftRevision,editable:d.authority.canEdit});
          return;
        }
        const params=new URLSearchParams({id:courseId,view:"authoring"});
        if(d.draft)params.set("resumeRevision",String(d.draft.revision));
        const x=await scope.run(()=>apiRequest<{course?:CourseRuntimeData;
          draftBase?:Pick<CourseRuntimeData,"course"|"revision"|"editionMap">}>("/api/courses?"+params));
        const runtime=x.course??(x.draftBase && d.draft ? {
          ...d.draft.previewRuntime,...x.draftBase,editionMap:x.draftBase.editionMap,
        } : undefined);
        if(!runtime || runtime.course.id!==courseId)throw Error("没有找到课程。");
        if(live){
          const restored=restoreDraft(runtime,d,coursePreviewEnabled);
          load({...restored,inputScope:courseInputScope(owner,restored.base,restored.revision,d.authority)});
        }
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [courseId,repo,scope]);
  if(maintenance)return <ClassTextEditor scope={maintenance} store={repo} courseId={courseId}/>;
  return data && data.base.course.id === courseId ? (
    <Editor owner={owner} repo={repo} {...data} />
  ) : error ? (
    <ClassReadState loading="正在打开课程…" error={error} backLabel="教学管理" onBack={()=>navigate("/teaching")}/>
  ) : (
    <CourseOpening title={state?.owner===owner && typeof state.courseTitle==="string"?state.courseTitle:"课程编排"} onBack={()=>navigate("/teaching")}/>
  );
}
function Editor({
  owner,base,repo,inputScope,
  state: initial,
  revision: initialRevision,
}: {
  owner:string; base: CourseRuntimeData; repo:typeof applicationServices.courseAuthoringDraftRepository;
  inputScope: ReturnType<typeof courseInputScope>;
  state: CourseAuthoringDraftState;
  revision: number;
}) {
  const [params, setParams] = useSearchParams();
  const {ask:confirmEdit,dialog:editDialog}=usePracticeConfirmation();
  const platform=coursePreviewEnabled && !base.course.classScoped;
  const backTo=params.get("creator")==="teacher"?"/teaching/create?courseId="+encodeURIComponent(base.course.id):"/teaching";
  const navigate=useNavigate();
  const viewKey="class-editor:"+owner+":"+base.course.id
  const [memory]=useState<ReturnType<typeof storedView>>(()=>params.has("resume")?storedView(viewKey):{})
  const [resume]=useState(()=>({...memory}))
  const [studentView, setStudentView]=useState<ReturnType<typeof storedView>>(()=>({...memory}))
  const saved=useRef({query:"",panel:"",node:"",task:"",scroll:0})
  const detailScroll=()=>document.querySelector<HTMLElement>(".cw-course .cw-map-panel .cw-panel-content,.cw-course .ef-road-panel");

  const [leave,leaving]=useState(false)
  const [scopeChoice,chooseScope]=useState<string[]>();
  const [newName,setNewName]=useState<{after:string;title:string}>()
  const unclaimed=platform && !base.course.authorUserId;
  const [revision,setRevision]=useState(initialRevision);
  const [draftAudience,chooseAudience]=useState<"public"|"class">(unclaimed?"public":"class");
  const preview=params.has("student") || params.has("preview");
  const platformPublished=platform && base.course.courseType==="standard" && base.course.lifecycle==="published";
  const canPreviewCatalog=platformPublished && !unclaimed && !!base.editionMap;
  const catalog=preview && canPreviewCatalog &&
    (params.has("catalog") || !revision && !params.has("revision") && !params.has("classId"));
  const version=preview && params.has("revision")?params.get("revision"):null;
  const past=version && /^[1-9]\d*$/.test(version) && Number.isSafeInteger(Number(version))?Number(version):0;
  const invalid=preview && ((params.has("catalog") && !catalog) ||
    (version!==null && (!past || catalog)) || (params.has("classId") && !past));
  const classId=past?params.get("classId")??"":"";
  const history=useClassData<TeachingEdition>("teaching-edition",
    {scope:"class",course:base.course.id,revision:String(past),classId},0,!!past && !invalid,owner);
  const issued=history.data;
  const selectedClass=issued?.classes.find(c=>c.id===issued.classId);
  // Explicit class changes are encoded in the query. The latest published
  // class is the server default until the teacher chooses another one.

  const [undo, remember] = useState<CourseAuthoringDraftState[]>([]);
  const [draft, setDraft] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const prepare=coursePreviewEnabled && preview && !past && !invalid;
  const prepared=useClassData<TeachingPlan|{source:"unverified";revision:number;title:string;goal?:string;
    chapters:string[];questions:{title:string;description:string}[]}>("teaching-edition",catalog?
    {scope:"catalog",course:base.course.id,revision:base.revision??""}:
    {scope:"draft",course:base.course.id,revision:String(revision),audience:draftAudience},
    0,prepare && (catalog || revision>0),owner);
  const [taskForm, setTaskForm] = useState<{id?:string; field?:string;kind?:"workflow"|"instruction"}>();
  const [linkPicker, setLinkPicker] = useState(false);
  const [publish, setPublish] = useState<string | boolean>(platform && params.has("publish")),
    [panel, open] = useState(params.get("task") ? "task" : params.get("node") ? (params.has("tasks")?"tasks":"node") : ""),
    [node, select] = useState(params.get("node") ?? ""),
    [taskId, selectTask] = useState(params.get("task") ?? ""),
    [chapter, chooseChapter] = useState("");
  // Returning from a historical edition can restore the URL before the
  // corresponding inspector mounts. Only consume the offset in that panel.
  useLayoutEffect(()=>{
    const prior=saved.current;
    if(preview || !prior.scroll || !panel)return;
    if(panel===prior.panel && node===prior.node && taskId===prior.task) {
      const el=detailScroll();
      if(!el)return;
      el.scrollTop=prior.scroll;
    }
    prior.scroll=0;
  },[preview,panel,node,taskId]);
  const [nameEdit, setNameEdit] = useState<{ id: string; value: string } | null>(null);
  const [draggedTask,dragTask]=useState("");
  const [beforePoint,placeBefore]=useState("");
  const [connecting,connect]=useState<Connection>();
  const [orderPoint,showOrder]=useState("");
  const [edition,setEdition]=useState<number>();
  const owned=useClassData<{learningPoints?:boolean;courses:{id:string;edition?:number}[]}>("owned-courses",{});
  const recover=params.get("recover")??"";
  const recovery=useClassData<{id:string;title:string;description:string;revisionId:string;
    copiedFrom?:{nodeId:string;revisionId:string}}>("recover-point",{course:base.course.id,id:recover},revision,
    !!recover && !preview && !!owned.data?.learningPoints,owner);
  const classEdition=edition??owned.data?.courses.find(c=>c.id===base.course.id)?.edition;
  const [materialId, setMaterialId] = useState("");
  const [query, type] = useState(""),
    [title, name] = useState("");
  const [offset,page]=useState(0);
  const library=useClassData<{points:{id:string;title:string;revisionId:string}[];next?:number}>(
    "reusable-points",{q:query.trim(),offset:String(offset)},revision,
    panel==="picker" && !preview && !!owned.data?.learningPoints,owner);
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
        new Map([...knowledge.nodes.map(n=>[n.id,n] as const),...Object.entries(draft.pointReferences??{})] as [string,{title:string;description:string}][]),
        {...draft.learningNotes,...Object.fromEntries(Object.entries(draft.pointReferences??{}).map(([id,ref])=>[id,referenceBody(ref)]))},
        draft.knowledgeOrder, editionRelations(base.editionMap,draft,knowledge.edges.filter(e=>e.relation==="prerequisite").filter(e=>!e.teachingExcludedCourseIds?.includes(base.course.id))), draft.materialVersions,draft.practiceLinks,
      );
      const required=new Set(draft.requiredReadings);
      for(const chapter of projection.chapters) for(const point of chapter.nodes) {
        const ref=draft.pointReferences?.[point.id];
        if(ref)point.revisionId=ref.revisionId;
        if(!required.has(point.id)) continue;
        point.readingRequired=true;
        point.minimumReadingSeconds=draft.readingSeconds?.[point.id];
      }
      return {...projection,teaching:teachingOrder(runtime)};
    },
    [runtime, knowledge, draft,base.course.id,base.editionMap],
  );
  // Project the draft requirements without using the teacher's learning record.
  const draftOptional=useMemo(()=>{
    const ids=[...new Set(liveMap.chapters.flatMap(ch=>ch.nodes.map(n=>n.id)))];
    const micro=new Map<string,{required:boolean}>();
    for(const path of draft.microPaths??[]){
      if(path.mode==="learn" && path.status!=="archived" && path.required)
        micro.set(path.knowledgeId,{required:true});
    }
    for(const ch of liveMap.chapters)for(const point of ch.nodes)
      if(point.requiredBaseMicro)micro.set(point.id,{required:true});
    const {positions}=coursePositions({ids,micro,editionMap:liveMap,readings:positionReadings(liveMap,runtime.revision),
      assignments:runtime.assignments,coverages:runtime.assignmentCoverages,
      knowledge:new Map(),statuses:new Map(),edges:[]});
    return new Set(ids.filter(id=>positions.get(id)?.optional));
  },[draft.microPaths,liveMap,runtime]);
  const studentMap=useMemo(()=>chapterScope(liveMap,draft.openChapterIds).map,[liveMap,draft.openChapterIds]);
  const [recovered]=useState(()=>restoreCourseEditorInputs(inputScope,initialRevision,runtime.course,liveMap));
  const [info,changeInfo]=useState(recovered.info);
  const [buffers,buffer]=useState(recovered.buffers);
  const unsaved=!!info||Object.keys(buffers).length>0;
  useLayoutEffect(()=>{
    retainCourseEditorInputs(inputScope,revision,runtime.course,{info,buffers});
  },[inputScope,revision,runtime.course,info,buffers]);
  const map:ClassCourseMap=catalog?base.editionMap! : past ? issued?.map??{title:base.course.title,chapters:[]} : preview ? studentMap : liveMap;
  const placement=node && params.get("node")===node ? courseLocation(map,params).selected : undefined;
  const nodes = map.chapters.flatMap((c) => c.nodes),
    selected = placement?.node ?? nodes.find((n) => n.id === node);
  const [reviewSource,setReviewSource]=useState<{point:string;source:PointReference}>();
  const [original,setOriginal]=useState<string>();
  const [copySource,setCopySource]=useState<string>();
  const reference=draft.pointReferences?.[node];
  // Issued positions retain their lesson and coverage IDs when forked.
  // Only a newly added class position exists entirely in the draft.
  const basePosition=platform || base.curriculumCoverages.some(p=>p.nodeId===node);
  const pendingSource=(id:string)=>!draft.pointReferences?.[id]?.revisionId &&
    !draft.addedKnowledgeCandidates.some(c=>c.id===id);
  const legacy=(platform || !!owned.data?.learningPoints) && pendingSource(node) &&
    runtime.curriculumCoverages.some(n=>n.nodeId===node);
  const missingSource=platform
    ?runtime.curriculumCoverages.find(n=>pendingSource(n.nodeId)):undefined;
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
      const notes={...draft.learningNotes};
      delete notes[node];
      const bound={...draft,learningNotes:notes,pointReferences:{...draft.pointReferences,[node]:current}};
      const next=!basePosition?updateReferencedPoint(draft,node,current,copyId)
        : reference ? upgradePinnedReference(draft,node,current)
        : copyId ? editPlatformPoint(bound,runtime,node,draft.learningNotes?.[node]??"",copyId) : bound;
      if(await commit(next)){
        setReviewSource(undefined);
        if(copyId) inspect(copyId);
      }
    }catch(error){fail((error as Error).message);}
  }
  const savedNotes=reference?.supplement??selected?.content??"";
  const notes=buffers[node]??savedNotes;
  function saveReading(seconds:number|null) {
    try {
      void commit(setReadingRequirement(draft,node,seconds));
    } catch (error) {
      fail((error as Error).message);
    }
  }
  async function forkPoint(text:string,id:string,seconds:number|null,paths:NonNullable<CourseAuthoringDraftState["microPaths"]>){
    if (!reference || busy || copySource!==node) return false;
    const next=setReadingRequirement(basePosition?editPlatformPoint(draft,runtime,node,text,id):copyReferencedPoint(draft,node,id,text),id,seconds);
    const copied=attachCopyPaths(next,id,paths);
    if(!await commit(platform && paths.length?editCourseMicro(next,id,copied.microPaths!):copied))return false;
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
  function exit(){discardCourseEditorInputs(inputScope);rememberView(viewKey,memory);navigate(backTo)}
  const writing=useRef(false);
  async function commit(next: CourseAuthoringDraftState, undoing = false, move?:PracticeMove) {
    if (busy || writing.current || preview) return;
    writing.current=true;
    setBusy(true);
    fail("");
    try {
      const saved = await saveCourseDraft(repo,base,next,revision,move);
      remember(stack => undoing ? stack.slice(0,-1) : [...stack.slice(-19), draft]);
      setRevision(saved.revision);
      setDraft(next);
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      writing.current=false;
      setBusy(false);
    }
  }
  async function saveMicro(paths:NonNullable<CourseAuthoringDraftState["microPaths"]>) {
    return !!(await commit(platform?editCourseMicro(draft,node,paths):{...draft,microPaths:paths,microPathsEdited:true}));
  }
  async function removePoint(id:string) {
    try {
      const plan=planCoursePointRemoval(draft,runtime,id,nodes.find(n=>n.id===id)?.title??id,map.relations??[]);
      if(!await confirmEdit(plan.details.join("\n"),{kicker:"课程编排",title:"移除学习点？",confirmLabel:"确认移除"}))return;
      if(await commit(plan.draft)) {
        dropBuffer(id);
        setParams(panelParams(params),{replace:true});
        open("");select("");selectTask("");
      }
    } catch(error) {fail((error as Error).message);}
  }
  async function removeChapter(id:string) {
    if (busy || unsaved || preview) return;
    try {
      const plan=planCourseChapterRemoval(draft,runtime,id,map.relations??[]);
      if(!await confirmEdit(plan.details.join("\n"),{kicker:"课程编排",title:"移除章节？",confirmLabel:"确认移除"}))return;
      if(await commit(plan.draft)) {
        const next=panelParams(params);
        for(const key of ["anchor","station","position","chapter","lesson"])next.delete(key);
        setParams(next,{replace:true});
        open("");select("");selectTask("");chooseChapter("");connect(undefined);setNameEdit(null);
      }
    } catch(error) {fail((error as Error).message);}
  }
  function addConnection(from:string,to:string,id?:string) {
    const current=map.relations?.find(r=>r.id===id);
    const owner=node===to?to:from;
    if(busy||preview)return;
    inspect(owner,"",false,undefined,true);
    showOrder(owner);
    connect(current && !draft.addedDependencies.some(e=>e.id===id)?undefined:{from,to,id,
      condition:current?.strength==="soft"?"soft":current?.condition?.kind==="accepted"?"task:"+current.condition.taskId:current?.condition?.kind});
  }
  const panelRoute = params.toString();
  const lastRoute = useRef<string | undefined>(undefined);
  useLayoutEffect(()=>{
    if(lastRoute.current===panelRoute)return;
    lastRoute.current=panelRoute;
    const route=new URLSearchParams(panelRoute)
    if(!route.has("student") && !route.has("preview") && route.has("recover")){
      const id=route.get("recover")!;
      if(nodes.some(n=>n.id===id)){select(id);open("node");return}
      chooseChapter("");open("recover");return;
    }
    if(!route.has("student")&&route.has("info")){open("info");return}
    if(!route.has("student")&&!platform&&route.has("resume")&&resume.node&&nodes.some(n=>n.id===resume.node)){
      setParams({view:resume.view==="route"?"route":"course",node:resume.node,...(resume.task?{task:resume.task}:resume.panel==="tasks"?{tasks:"1"}:{})},{replace:true});return
    }
    const next=new URLSearchParams(panelRoute), id=next.get("node") ?? "", task=next.get("task") ?? "";
    select(id);selectTask(task);
    open(task ? "task" : id ? (next.has("tasks") ? "tasks" : "node") : "");

  },[panelRoute,map,resume,setParams,nodes,platform]);
  function inspect(id: string, task = "", milestone?:boolean, place?:ChapterLocation,editing=false) {
    if(!editing && !preview && !milestone && connecting && id && (!connecting.from || !connecting.to)){
      connect({from:connecting.from||id,to:connecting.to||id});return;
    }
    connect(undefined);
    showOrder("");
    const next=panelParams(params);
    if(id) next.set("anchor",id);
    next.delete("layer");
    selectPlacement(next,map,id,place,milestone?task:undefined);
    if(milestone)task="";
    next.delete("point");
    if(id)next.set("node",id);
    if(task)next.set("task",task);
    if(next.toString()!==panelRoute)setParams(next);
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
    page(0);type("");
    open("picker");
  }
  function insertPoint(state:typeof draft,id:string){
    const ordered=nodes.map(n=>n.id).filter(key=>key!==id);
    const index=ordered.indexOf(beforePoint);
    if(index>=0)ordered.splice(index,0,id);else ordered.push(id);
    return commit({...state,knowledgeOrder:ordered}).then(ok=>{ if(ok){ select(id);selectTask("");open("node"); }return ok;});
  }
  async function move(id: string, ch: string, before?: string) {
    if(busy || id===before || !nodes.some(n=>n.id===id) ||
      !map.chapters.some(c=>c.id===ch && (!before||c.nodes.some(n=>n.id===before))))return;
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
  const taskTitles=taskChoiceTitles(runtime.assignments);
  const relationLayer=useRelationLayer(params);
  useLayoutEffect(()=>{
    if(relationLayer.progress || node!==orderPoint || panel!=="node"){connect(undefined);showOrder("");}
  },[relationLayer.progress,node,orderPoint,panel]);
  const sampleMarks=usePracticePreview()?.milestones;
  const [marks,setMarks]=useState(()=>new Map(sampleMarks?.read(base.course.id,"draft")));
  const [links,setLinks]=useState<readonly MilestoneLink[]>(()=>sampleMarks?.progress(base.course.id,"draft")??[]);
  const names=new Map(runtime.assignments.map(task=>[task.id,marks.get(task.id) || task.title]));
  function saveProgress(next:readonly MilestoneLink[]){
    sampleMarks?.saveProgress(base.course.id,next);
    setLinks(next);
  }
  function toggleMark(id:string){
    if(busy || unsaved || preview || !names.has(id))return;
    const next=new Map(marks);
    if(next.has(id)){
      next.delete(id);
      saveProgress(links.filter(edge=>edge.source!==id && edge.target!==id));
    }else next.set(id,names.get(id) ?? "");
    sampleMarks?.mark(base.course.id,id,next.has(id));
    setMarks(sampleMarks?new Map(sampleMarks.read(base.course.id,"draft")):next);
  }
  function taskList(value?:string,replace=false){
    const next=panelParams(params);
    if(value)next.set("milestones",value);else next.delete("milestones");
    setParams(next,{replace});
  }
  const orphan = runtime.assignments.filter(
    (a) => !a.pointPlacement && !runtime.assignmentCoverages.some((v) => v.assignmentId === a.id),
  );
  const activeTask = runtime.assignments.find(a=>a.id===taskId);
  const covered = nodes.filter(n=>n.tasks.some(t=>t.id===taskId));
  // A review URL may identify a task without its current placement.
  function taskPoint(id:string){
    const assignment=runtime.assignments.find(task=>task.id===id);
    const bindings=new Set(assignment?.pointPlacement ? [assignment.pointPlacement.nodeId] :
      runtime.assignmentCoverages.filter(c=>c.assignmentId===id).map(c=>c.nodeId));
    const choices=nodes.filter(n=>bindings.has(n.id));
    return choices.find(n=>n.id===node) ?? (new Set(choices.map(n=>n.id)).size===1 ? choices[0] : undefined);
  }
  const contextPoint=activeTask && taskPoint(activeTask.id);
  const editingPoint=taskForm?.id ? taskPoint(taskForm.id) : selected;
  const practice=activeTask && draftTask(runtime,map,activeTask.id);
  function linkDraft(id:string, target:string) {
    const task=orphan.find(a=>a.id===id);
    if (!task || !nodes.some(n=>n.id===target)) return;
    void commit({...draft,assignmentCoverages:linkAssignment(runtime.assignmentCoverages,task,target,crypto.randomUUID())});
  }
  function switchEdition(revision:number,group?:string,publicVersion=false){
    const next=panelParams(params);
    next.set("student","1");
    next.delete("chain");
    next.delete("anchor");
    if(publicVersion)next.set("catalog","1");else next.delete("catalog");
    if(revision)next.set("revision",String(revision));else next.delete("revision");
    if(group)next.set("classId",group);else next.delete("classId");
    setStudentView({view:studentView.view,practice:studentView.practice,route:studentView.route});
    open("");select("");selectTask("");
    setParams(next);
  }
  function previewTask(){
    const next=new URLSearchParams(params);
    saved.current={query:params.toString(),panel,node,task:taskId,scroll:detailScroll()?.scrollTop??0};
    next.set("student","1");next.set("task",taskId);
    if(node)next.set("node",node);
    setParams(next);
  }
  function backToEditor(){
    const prev=saved.current;
    const next=new URLSearchParams(prev.query||params);
    for(const key of ["student","catalog","classId","revision","preview"])next.delete(key);
    if(params.get("experience")==="design")next.set("experience","design");
    setParams(next,{replace:true});
    select(prev.node);selectTask(prev.task);open(prev.panel);
    lastRoute.current=prev.query;
  }
  const renderTools = (withBack=true) => (
    <>
      {preview ? (<>
        {(classEdition||past>0||canPreviewCatalog)&&<select aria-label="预览课程版本" value={catalog?"public":past}
          onChange={e=>switchEdition(Number(e.target.value)||0,undefined,e.target.value==="public")}>
          {canPreviewCatalog&&<option value="public">平台已发布版</option>}
          <option value={0} disabled={coursePreviewEnabled && !revision}>当前草稿</option>
          {[...new Set([classEdition,past,...(issued?.versions??[])])].filter((v): v is number => !!v)
            .sort((a,b)=>b-a).map(v=><option key={v} value={v}>已发布 v{v}</option>)}
        </select>}
        {unclaimed && prepare && <span>公开课草稿 · 课程未认领，暂不能模拟发给班级</span>}
        {platform && !unclaimed && prepare && !catalog && <label>草稿预览范围 <select value={draftAudience}
          onChange={e=>chooseAudience(e.target.value==="public"?"public":"class")}>
          <option value="class">发给班级</option><option value="public">平台发布</option>
        </select></label>}
        {issued&&<select aria-label="预览班级" value={issued.classId} onChange={e=>switchEdition(past,e.target.value)}>
          {issued.classes.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>}
        {withBack&&<button className="cw-primary" onClick={backToEditor}><ArrowLeft size={16}/>返回编辑</button>}
      </>) : (
        <>
          <button disabled={busy||unsaved} onClick={()=>{
            saved.current={query:params.toString(),panel,node,task:taskId,scroll:detailScroll()?.scrollTop??0}
            // The mounted tree keeps its live pose. Its cleanup captures the
            // editor camera after this click, so an earlier snapshot is stale.
            setStudentView({...memory,camera:memory.view === "route" ? memory.camera : undefined})
            const next=changeSurface(params,memory.view??"tree",false,node||params.get("anchor")||"",taskId);
            next.set("student","1");if(node)next.set("node",node);
            connect(undefined);open("");select("");selectTask("");
            setParams(next)
          }} aria-label="预览学生视角" title="预览学生视角"><Eye size={16} aria-hidden/>预览</button>
          <button
            className="cw-primary"
            disabled={busy || !!connecting}
            onClick={() => {
              if(!missingSource || unsaved){setPublish(true);return;}
              inspect(missingSource.nodeId);
              fail("发布前，请先确认这个学习点使用的原文。");
            }}
          >
            <Send size={16}/>{platformPublished || classEdition ? "发布更新" : "发布课程"}
          </button>
        </>
      )}
    </>
  );
  if(preview){
    if(invalid)return <main className="cw-page">{renderTools()}<p role="alert">无法确认所选预览范围，请重新选择课程版本。</p></main>;
    if(past && !issued && !history.error)return <CourseOpening title={map.title} preview onBack={backToEditor}/>;
    if(past && !issued)return <main className="cw-page">{renderTools()}<p role={history.error?"alert":"status"}>
      {history.error||"正在读取班级发布版本…"}</p></main>;
    const plan=prepare?prepared.data:undefined;
    if(prepare && !plan){
      const issue=prepared.error || (!catalog && !revision ? "请先保存本课草稿，再预览学习要求。" : "");
      if(!issue)return <CourseOpening title={map.title} preview onBack={backToEditor}/>;
      return <main className="cw-page">{renderTools()}<p role={issue?"alert":"status"}>{issue||"正在核对预览内容…"}</p></main>;
    }
    if(plan?.source==="unverified")return <main className="cw-page">
      <header>{renderTools()}</header>
      <article className="cw-card"><small>只读模拟 · 已保存草稿 v{plan.revision}</small>
        <h1>{plan.title}</h1><p>{plan.goal}</p>
        <p role="status">请由课程作者确认学习点原文后，再预览学习和练习。</p>
        <ol>{plan.chapters.map((title,i)=><li key={i}>{title}</li>)}</ol>
        {plan.questions.map((item,i)=><section key={i}><h2>{item.title}</h2><p>{item.description}</p></section>)}
      </article></main>;
    const snapshot=issued?.requirements??plan?.requirements??map;
    // Legacy editing has no released activity set. It may preview only
    // explicitly authored paths and must not read the teacher's own progress.
    const paths=issued?.paths??plan?.paths??(draft.microPaths??[]).filter(p=>p.mode==="learn" && p.status!=="archived");
    return <TeacherCoursePreview key={JSON.stringify([revision,past,issued?.classId,issued?.tasks.map(task=>task.releaseId),catalog,draftAudience,plan?.revision])}
      links={past ? sampleMarks?.progress(base.course.id,past,issued?.classId)
        : catalog ? sampleMarks?.progress(base.course.id,base.revision ?? "") : links}
      milestones={past ? sampleMarks?.read(base.course.id,past,issued?.classId)
        : catalog ? sampleMarks?.read(base.course.id,base.revision ?? "") : marks}
      runtime={catalog?base:runtime} snapshot={snapshot} memory={studentView} paths={paths}
      issued={issued} plan={plan} version={past||revision||1} className={selectedClass?.name}
      tools={renderTools(false)} back={backToEditor}/>;
  }
  if(params.has("milestones") && !unsaved && !busy)return <CourseMilestones map={liveMap}
    names={names} titles={taskTitles} marks={marks} links={links} toggle={toggleMark} sample={!!sampleMarks}
    only={params.get("milestones")==="marked"} filter={only=>taskList(only?"marked":"all",true)}
    back={()=>taskList(undefined,true)} preview={()=>{
      saved.current={query:params.toString(),panel:"",node:"",task:"",scroll:0};
      setStudentView({view:"tree"});
      const next=changeSurface(params,"tree",false,"");
      next.set("connections","milestones");
      next.set("student","1");
      setParams(next);
    }}/>;
  const showProgress=relationLayer.progress && courseViewState(params,params.has("resume") ? memory.view??"tree" : "tree")==="tree";
  const relations=relationView(map,marks,links,relationLayer);
  const pointTasks=selected?.tasks.filter(task=>!showProgress || relations.visible.has(task.id) &&
    (!relations.selected || task.id===relations.selected))??[];
  const taskRows=selected && pointTasks.map(t=><div className="cw-point-task" key={t.id}>
    <button onClick={()=>inspect(selected.id,t.id)}>{taskTitles.get(t.id)??t.title} ›</button>
    {names.has(t.id) && <MilestoneButton id={t.id} title={t.title} marks={marks} links={links}
      disabled={busy || unsaved} toggle={toggleMark}/>}
    {showProgress && <>
      {relations.cards.get(t.id)?.title!==t.title && <small>{relations.cards.get(t.id)?.title}</small>}
      <TaskChain id={t.id} relations={relations} trace={relationLayer.trace}/>
    </>}
  </div>);
  const taskActions = selected && <div className="cw-task-actions">
    <Button icon={<Link2 size={16} aria-hidden/>} onClick={()=>setLinkPicker(!linkPicker)} aria-expanded={linkPicker}>关联已有任务</Button>
    <Button icon={<Plus size={16} aria-hidden/>} onClick={()=>setTaskForm({})}>新建任务</Button>
    {linkPicker && <ul className="cw-list">{runtime.assignments.filter(a=>!a.pointPlacement && !selected.tasks.some(t=>t.id===a.id)).map(a=><li key={a.id}>
      <button disabled={busy} onClick={async()=>{
        if(await commit({...draft,assignmentCoverages:linkAssignment(runtime.assignmentCoverages,a,selected.id,crypto.randomUUID())}))setLinkPicker(false);
      }}>{taskTitles.get(a.id)??a.title}{orphan.some(t=>t.id===a.id)?" · 草稿":""}</button></li>)}
      {runtime.assignments.every(a=>a.pointPlacement || selected.tasks.some(t=>t.id===a.id)) && <li>暂无可关联的任务</li>}</ul>}
  </div>;
  let detail;
  if (panel === "info") detail=<form onSubmit={async e=>{e.preventDefault(); if(await commit({...draft,courseInfo:infoValue})){changeInfo(undefined);setParams(panelParams(params));open("")}}}>
    <h2>课程概览</h2>
    <p>{map.chapters.length} 章 · {new Set(nodes.map(n=>n.id)).size} 个学习点 · {new Set(nodes.flatMap(n=>n.tasks.map(t=>t.id))).size} 项实践</p>
    <label>课程名称<input required readOnly={busy} maxLength={180} value={infoValue.title} onChange={e=>changeInfo({...infoValue,title:e.target.value})}/></label>
    <label>课程目标<textarea required readOnly={busy} value={infoValue.targetOutcome} onChange={e=>changeInfo({...infoValue,targetOutcome:e.target.value})}/></label><button className="cw-primary" disabled={busy||!infoValue.title.trim()||!infoValue.targetOutcome.trim()}>保存</button></form>;
  if(panel==="recover" && !preview) {
    const candidate=recovery.data;
    detail=<><h2>找回学习点</h2>
      {candidate ? <>
        <h3>{candidate.title}</h3><p>{candidate.description}</p>
        <p>恢复原学习点和正文。课程里的任务、材料和输出需重新编排。</p>
        <label>放入章节<select value={chapter} onChange={e=>chooseChapter(e.target.value)}>
          <option value="">请选择章节</option>
          {map.chapters.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}
        </select></label>
        {!map.chapters.length && <p>请先在课程中添加章节。</p>}
        <button disabled={busy || !chapter} onClick={async()=>{
          const {id,title,description,copiedFrom}=candidate;
          const restored=addKnowledgeCandidate(draft,{id,title,description,chapterId:chapter,...(copiedFrom?{copiedFrom}:{})});
          if(await insertPoint({...restored,learningNotes:{...restored.learningNotes,[id]:description}},id))inspect(id);
        }}>恢复到本章</button>
      </>:<p role="status">{recovery.error?"该学习点已恢复或当前不可用，请刷新地图。":"正在核对学习点…"}</p>}</>;
  }
  if (panel === "picker") {
    const matches:{id:string;title:string;revisionId?:string}[] = owned.data?.learningPoints
      ? (library.data?.points??[]).filter(n=>!nodes.some(x=>x.id===n.id))
      : coursePreviewEnabled ? [] : knowledge.nodes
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
            onChange={(e) => {page(0);type(e.target.value)}}
          />
        </label>
        <ul className="cw-list">
          {library.error && <li role="alert">引用列表暂不可用，请重新查询。</li>}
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
                      if(result.title!==n.title || (n.revisionId && n.revisionId!==result.reference?.revisionId)){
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
        {offset>0 && <button onClick={()=>page(Math.max(0,offset-30))}>上一页</button>}
        {library.data?.next!==undefined && <button onClick={()=>page(offset+30)}>下一页</button>}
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
                <button onClick={()=>inspect("",a.id)}>{taskTitles.get(a.id)??a.title} ›</button>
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
  if (panel === "node" && selected && !showProgress)
    detail = (
      <>
        <div className="cw-reading-heading">
          <h3>正文</h3>
          {reference && <PracticeActions key={node} label="更多学习内容操作" disabled={busy}>
            <button onClick={()=>setOriginal(node)}><BookOpen size={16} aria-hidden/>查看原文</button>
            <button disabled={unsaved} onClick={checkSource}><RefreshCw size={16} aria-hidden/>检查内容更新</button>
            <button disabled={unsaved} onClick={()=>{fail("");setCopySource(node);}}><Copy size={16} aria-hidden/>创建副本并编辑</button>
          </PracticeActions>}
        </div>
        <p className="ct-read">{(reference?.description??selected.content) || "尚无学习内容。"}</p>
        {reference?.supplement && <div className="cw-supplement"><strong>本课补充</strong><p className="ct-read">{reference.supplement}</p></div>}
        {legacy ? <Button variant="ghost" icon={<SquarePen size={16} aria-hidden/>} disabled={busy || unsaved}
          onClick={checkSource}>确认原文后编辑</Button> :
          <details key={selected.id+"-content"} className="cw-point-writing" open={buffers[node]!==undefined||undefined}>
            <summary>{reference && !reference.supplement?<Plus size={16} aria-hidden/>:<SquarePen size={16} aria-hidden/>}
              {reference?(reference.supplement?"编辑本课补充":"添加本课补充"):"编辑学习内容"}</summary>
            <label>{reference?"本课补充":"学习内容"}<textarea readOnly={busy} value={notes}
              onChange={e=>{const value=e.target.value;if(value===savedNotes)dropBuffer(node);else buffer(prev=>({...prev,[node]:value}))}} rows={4}/></label>
            <Button disabled={busy || notes===savedNotes} onClick={e=>{
              const form=e.currentTarget.closest("details");
              void commit(editPointBodies(draft,{[node]:notes})).then(ok=>{if(ok){dropBuffer(node);form?.removeAttribute("open")}});
            }}>{reference?"保存补充":"保存学习内容"}</Button>
          </details>}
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
        {owned.data?.learningPoints && !preview &&
          <MicroAuthoringEditor key={node} pointTitle={selected.title} disabled={busy} error={error} versioned={platform}
            issuedOnly={!platform || !!draft.addedKnowledgeCandidates.find(c=>c.id===node)?.copiedFrom}
            courseId={base.course.id} knowledgeId={node} paths={draft.microPaths??[]} onPathsChange={saveMicro}/>}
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
        {taskRows}
      </>
    );
  if(panel==="node" && selected && !showProgress){
    detail=<><h2>{selected.title}</h2>
      <SegmentedControl label="学习点设置" className="lo-tabs" sliding value={orderPoint===node?"order":"content"}
        options={[{value:"content",label:"学习内容"},{value:"order",label:"学习顺序"}]}
        onChange={tab=>{if(tab!==(orderPoint===node?"order":"content")){showOrder(tab==="order"?node:"");connect(undefined);}}}/>
      {orderPoint===node?<LearningOrder key={node} map={map} node={node} labels={taskTitles}
        links={draft.addedDependencies} busy={busy} edit={connecting} change={connect}
        onSave={edge=>commit(addDraftDependency(draft,edge))}
        onRemove={async r=>{
          if(await confirmEdit(nodes.find(n=>n.id===r.source)?.title+" → "+nodes.find(n=>n.id===r.target)?.title,
            {kicker:"学习顺序",title:"解除这条前置关系？",confirmLabel:"确认解除"})){
            if(await commit(removeDraftDependency(draft,r.id)))connect(undefined);
          }
        }}/>:<>{detail}<section className="cw-relations">
    {owned.data?.learningPoints && (platform || draft.addedKnowledgeNodeIds.some(item=>item.nodeId===node) ||
      draft.addedKnowledgeCandidates.some(item=>item.id===node)) &&
      <div className="cw-remove-point"><Button variant="ghost" className="cw-destructive" disabled={busy || unsaved}
        onClick={()=>void removePoint(node)}>从课程移除学习点</Button></div>}
    </section></>}</>;
  }
  if(selected && (panel==="tasks" || (panel==="node" && showProgress)))detail=<>
    <h2>{showProgress && relations.selected ? relations.cards.get(relations.selected)?.title : selected.title}</h2>
    {!sampleMarks && !!pointTasks.length && <small>{localMilestoneNotice}</small>}
    {taskRows}
    {!pointTasks.length && <p>{showProgress?"这个学习点还没有里程碑。":"暂无实践任务"}</p>}
    {showProgress ? !pointTasks.length && <button onClick={()=>relationLayer.change(false)}>查看学习顺序</button> : taskActions}
  </>;
  let panelHeading, panelFooter;
  if(panel==="task" && activeTask && !past) {
    const canAssign=!preview && (activeTask.mode==="workflow" || owned.data?.learningPoints);
    const placements=[...new Map(covered.map(n=>[n.id,n])).values()];
    panelHeading=contextPoint ? <Button variant="ghost" className="cw-point-back" icon={<ArrowLeft size={16} aria-hidden/>}
      title={"返回「"+contextPoint.title+"」"} aria-label={"返回「"+contextPoint.title+"」"}
      onClick={()=>inspect(contextPoint.id)}><span>{contextPoint.title}</span></Button> : <span>{practiceLabel}</span>;
    panelFooter=(contextPoint || (canAssign && practice)) && <footer className="cw-task-footer">
      {canAssign && practice && <Button disabled={unsaved||busy||!covered.length} icon={<Eye size={16} aria-hidden/>}
        onClick={previewTask}>学生预览</Button>}
      {contextPoint && <Button variant="primary" disabled={busy} icon={<SquarePen size={16} aria-hidden/>}
        onClick={()=>setTaskForm({id:taskId})}>编辑任务</Button>}
    </footer>;
    detail=<section className="cw-task-detail">
      <div className="cw-task-meta">
        <small>{contextPoint && practiceLabel+" · "}{revision?"草稿 v"+revision:"当前课程"}</small>
        {!preview && placements.some(n=>n.id===node) && <PracticeActions label="更多任务操作" disabled={busy}>
          <Button variant="ghost" className="cw-destructive" icon={<Unlink size={16} aria-hidden/>}
            onClick={async()=>{
              const plan=planAssignmentUnlink(runtime.assignments,runtime.assignmentCoverages,runtime.assignmentDependencies,taskId,node);
              if(!plan || !await confirmEdit(plan.message,{kicker:"实践任务",title:"解除与学习点的关联？",confirmLabel:"确认解除"}))return;
              if(await commit({...draft,assignments:plan.assignments,assignmentCoverages:plan.coverages}))inspect(node);
            }}>解除与本{pointLabel}的关联</Button>
        </PracticeActions>}
      </div>
      <h2>{activeTask.title}</h2>
      {!contextPoint && <p role="status">{covered.length?"请先选择本次编辑的学习点。":"请先关联学习点，再编辑任务。"}</p>}
      {placements.length>1 && <>
        <label>当前学习点<select value={contextPoint?.id??""} disabled={busy} onChange={e=>inspect(e.target.value,taskId)}>
          {!contextPoint && <option value="" disabled>选择学习点</option>}
          {placements.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}
        </select></label>
        <small>题面由所有关联位置共用。必修与学习关系只更改当前学习点。</small>
      </>}
      {!preview && !covered.length && <label>关联{pointLabel}<select value="" disabled={busy} onChange={e=>linkDraft(taskId,e.target.value)}><option value="">选择{pointLabel}</option>{nodes.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></label>}
      <p>{activeTask.description}</p>
      {placements.length>0 && names.has(taskId) && <>
        <MilestoneButton setting id={taskId} title={activeTask.title} marks={marks} links={links}
          disabled={busy||unsaved} toggle={toggleMark}/>
        {!sampleMarks && <small>{localMilestoneNotice}</small>}
      </>}
      <h3>预期产出</h3><p>{activeTask.expectedOutput}</p>
      <h3>{activeTask.mode==="workflow"?"任务要求":"评价标准"}</h3>
      <ul>{activeTask.acceptanceCriteria.map((x,i)=><li key={i}>{x}</li>)}</ul>
    {!preview && owned.data?.learningPoints && <IndependentPractice key={taskId} taskId={taskId}
      map={liveMap} runtime={runtime} draft={draft} saved={revision>0} disabled={busy||unsaved}
      commit={async(next,move)=>{
        if(await commit(next,false,move)){
          if(move)inspect(move.pointId,taskId);
          return true;
        }
        return false;
      }}/>}
    {activeTask.mode !== "workflow" ? !owned.data?.learningPoints && <p className="cw-practice-notice">{draftPracticeNotice}</p> :
      !practice && <p>请先补全工作流实践设置，再布置给班级。</p>}

      {canAssign && <section className="cw-class-actions">
        <h3>班级教学</h3>
        {practice && <button className="cw-action-row" type="button" disabled={busy} onClick={()=>setPublish(activeTask.id)}>
          <Send size={16} aria-hidden/><span>布置给班级</span><ChevronRight size={16} aria-hidden/>
        </button>}
        <Link className="cw-action-row" to={"/teaching/submissions?"+new URLSearchParams({course:base.course.id,task:taskId,node})}>
          <ClipboardCheck size={16} aria-hidden/><span>查看班级提交</span><ChevronRight size={16} aria-hidden/>
        </Link>
      </section>}

    </section>;
  }
  return (
    <main className="cw-page cw-course">
      {editDialog}
      {error && <p role="alert">{error}</p>}
      <ClassCourseCanvas courseId={base.course.id} memory={memory} back={()=>unsaved?leaving(true):!busy&&exit()} cancelConnection={connecting?()=>connect(undefined):undefined}
        backLabel={backTo==="/teaching"?"课程列表":"课程创建"} backTo={backTo}
        map={map} optional={draftOptional} exercises={{paths:draft.microPaths??[]}} designStatus={busy?"正在保存…":showProgress && !sampleMarks?"本次预览 · 退出编辑后清除，不随课程发布":unsaved?"本页暂存 · 有未保存修改":
          recovered.conflict && revision===initialRevision?"版本已更新，未套用暂存修改":publicationLabel(platformPublished,classEdition,revision)}
        placement={placement} milestones={relations} progress={showProgress}
        relationControl={<RelationSwitch layer={relationLayer} relations={relations}/>}
        edit={
          {
                linkTools:showProgress && !busy && !unsaved && !relations.chain && relations.cards.size>1 ? {
                  labels:new Map([...relations.cards].map(([id,card])=>[id,card.title])),
                  connect(source,target){
                    const check=validateDependencyAddition([...relations.cards.keys()], [...links],source,target);
                    if(!check.valid)return check.reason==="cycle"?"不能形成循环":check.reason==="duplicate"?"这两个里程碑已连接":"请选择另一个里程碑";
                    saveProgress([...links,{source,target}]);
                  },
                  remove(source,target){
                    saveProgress(links.filter(edge=>edge.source!==source || edge.target!==target));
                  },
                }:undefined,
                panel,saving: busy, draftCount:orphan.length,
                openChapterIds:owned.data?.learningPoints && !platform ? draft.openChapterIds??map.chapters.map(c=>c.id) : undefined,
                options:<>
          <button disabled={busy||unsaved||!!connecting} onClick={()=>taskList("all")}>
            <Flag size={16} aria-hidden/>{practiceLabel}
          </button>
          <button onClick={()=>{name(runtime.course.title);open("info");}}><Info size={16}/>课程概览</button>
          {owned.data?.learningPoints && !platform && <button disabled={busy || unsaved || !liveMap.chapters.length}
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
                removeChapter: coursePreviewEnabled && owned.data?.learningPoints
                  ? {disabled:busy || unsaved || !!nameEdit,apply:removeChapter} : undefined,
                addNode: picker,
                move, linkDraft, addConnection, connection:connecting,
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
        tools={renderTools()}
        selected={node} selectedTask={taskId}
        inspect={inspect}
        close={() => {
          const next=panelParams(relationLayer.params);
          selectPlacement(next,map);
          if(node)next.set("anchor",node);
          if(next.toString()!==panelRoute)setParams(next,{replace:true});
          open("");
          select("");
          selectTask("");
        }}
        nodeDetail={detail} panelHeading={panelHeading} panelFooter={panelFooter}
      />
      {original===node && reference && <Modal title={"学习点原文 · "+reference.title} close={()=>setOriginal(undefined)}>
        <p className="ct-read">{reference.description}</p>
      </Modal>}
      {copySource===node && reference && <Modal title="创建独立副本" close={()=>{if(!busy)setCopySource(undefined);}}>
        <PointCopyEditor key={JSON.stringify([node,reference.revisionId])} source={node} course={base.course.id} reference={reference} supplement={notes} disabled={busy}
          cancel={()=>setCopySource(undefined)} save={forkPoint} saveError={error}/>
      </Modal>}
      {current && <Modal title={legacy?"确认学习点原文":"检查内容更新"} close={()=>{if(!busy)setReviewSource(undefined);}} footer={<>
        <button disabled={busy} onClick={()=>setReviewSource(undefined)}>取消</button>
        {current.revisionId!==reference?.revisionId && <button className="rf-primary" disabled={busy || unsaved} onClick={acceptSource}>
          {needsCopy?"创建独立副本":legacy?"确认使用原文":"更新到本课草稿"}</button>}
      </>}>
        {current.revisionId===reference?.revisionId ? <p>本课已使用最新原文。</p> : <>
          <h3>当前原文</h3><p className="ct-read">{reference?.description??selected?.content}</p>
          <h3>最新原文 · {current.title}</h3><p className="ct-read">{current.description}</p>
          <p>{needsCopy
            ?"当前内容与原文不同。创建独立副本可保留当前内容，学习进度与原学习点分开记录。"
            :"确认后，草稿将使用这版原文和基础小练习。本课补充、关联任务和已发布的课程不变。"}</p>
        </>}
        {error && <p role="alert">{error}</p>}
      </Modal>}
      {leave&&<Modal title="保留未保存的修改？" close={()=>leaving(false)} footer={<>
       <button onClick={()=>leaving(false)}>继续编辑</button>
       <button onClick={exit} disabled={busy}>放弃修改</button>
       <button className="rf-primary" disabled={busy||!infoValue.title.trim()} onClick={async()=>{
        if(await commit({...editPointBodies(draft,buffers),...(info?{courseInfo:info}:{})}))exit()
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
      {taskForm && editingPoint && <AssignmentAuthoringEditor key={taskForm.id ?? "new-task"} focus={runtime.assignments.find(a=>a.id===taskForm.id)}
        courseId={base.course.id} knowledgeId={editingPoint.id} dependencies={runtime.assignmentDependencies} assignments={runtime.assignments} coverages={runtime.assignmentCoverages}
        dialog={{allowCriterion:!!owned.data?.learningPoints,allowPracticeOnly:!!owned.data?.learningPoints,kind:taskForm.kind,close:()=>setTaskForm(undefined),field:taskForm.field,nodeTitle:editingPoint.title,error}}
        onChange={(assignments,assignmentCoverages)=>commit({...draft,assignments,assignmentCoverages})}/>}
      {publish && (
        <PublishPanel catalog={platform && typeof publish!=="string" ? {
            copies:draft.addedKnowledgeCandidates.filter(c=>c.copiedFrom).map(c=>({id:c.id,title:c.title,body:draft.learningNotes?.[c.id]??c.description})),
            revision, publish:(digest,copies)=>repo.publish(base.course.id,revision,digest,copies),
          } : undefined} pendingDraft={unsaved} generalIds={owned.data?.learningPoints ? [] : runtime.assignments.filter(a => a.mode !== "workflow").map(a => a.id)}
          courseId={base.course.id} taskId={typeof publish === "string" ? publish : undefined} editTask={item=>{
            setPublish(false);inspect(item.node,item.id);
            if(item.field!=="knowledge")setTaskForm({id:item.id,field:item.field});
          }}
          close={() => setPublish(false)} onPublished={target=>{if(target==="platform")window.location.assign("/courses/"+encodeURIComponent(base.course.id)+"?experience=design&published=1");else setEdition(revision);}}
        />
      )}
    </main>
  );
}
