import {AuthoringAccess,useAuthoringAccess} from "../authoring/AuthoringAccess";
import { restoreDraft } from "../authoring/restoreDraft";
import { attachCopyPaths } from "../authoring/copyMicro";
import { readingRequirement, setReadingRequirement } from "../authoring/readingRequirement";
import {editCourseMicro} from "../authoring/microEdits";
import {planCourseChapterRemoval,planCoursePointRemoval} from "../authoring/pointRemoval";
import { ArticleDraftForm } from "../authoring/ArticleDraftForm";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { upgradePinnedReference, type PointReference } from "../learningPoints/reference";
import { PlatformPointBody } from "../authoring/PlatformPointBody";
import { editPlatformPoint, acceptPlatformReferences, platformReferences, prunePlatformReferences } from "../learningPoints/platformReferences";
import { PlatformReferenceReview } from "../authoring/PlatformReferenceReview";
import {createDraftWriter} from "../authoring/draftWriter";
import { PublishPanel } from "../classroom/PublishPanel";
import "../classroom/classroom.css";
import { browserFirstRelease } from "@/shared/browser/release";
import { CourseReadinessPanel } from "../authoring/CourseReadinessPanel";
import { PlanningNavigationGuard } from '../capability/PlanningNavigationGuard';
import { coursePresentationContext } from '@/features/assistant/presentationContext';
import { KnowledgeNodeDetail, knowledgeStateLabel } from '../components/KnowledgeNodeDetail';
import { useRoutePlanning } from '../capability/useRoutePlanning';
import { useEdgeActions } from '@/features/actions/EdgeActionPanel';
import { executionRelations } from '@/shared/learning/routeExecution';
import type { CapabilityRelation } from '@/shared/learning/routePlanning';
import { courseAssignmentEligibility } from '../assignmentExperience';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookOpen, Check, Clock3, Crosshair, FileText, Layers3, Maximize2, Minus, Network, Plus, Redo2, Search, Settings2, Sparkles, Target, Trash2, Undo2, WandSparkles, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type { MockSession } from "@/features/auth/types";
import { authGateState } from "@/features/auth/authRedirect";
import { assignmentProjectionForNode, buildChapterAssignmentProjection, detailFacetForMode, flowIdForAnchor, type SelectedAnchor } from "@/features/course/courseSelection";
import { CourseGraph, type CourseGraphHandle } from "@/features/course/graph/CourseGraph";
import { CourseDesignAssistant } from "@/features/course/components/CourseDesignAssistant";
import { buildCourseDesignAssistantContext, type CourseDesignAssistantProvider, type CourseDesignAssistantResponse } from "@/features/course/courseDesignAssistant";
import type { CourseGraphView } from "@/features/course/graph/courseGraphProjection";
import { buildCourseGraphData, type CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import { auditCourseAssetCoverage, courseAssetCoverageLabel } from "@/features/course/runtime/courseAssetCoverage";
import { useOptionalUserCourseState } from "@/features/learning/progress/progressService";
import type { AssignmentContext, CourseAssignment, CourseChapterProjection, CourseSkillTreeNode } from "@/features/course/types";
import { applicationServices, refreshLearnerState } from "@/app/services/applicationServices";
import { globalKnowledgeAccess, userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { readingFailure } from "@/features/material/pages/readingPersistence";
import { buildMaterialDeepLink } from "@/features/material/materialNavigation";
import { sortMaterials } from "@/features/material/materialOrdering";
import { canDesignCourse, canUseCourseDesignFeatures } from "@/features/auth/capabilities";
import { ExperienceModeToggle } from "@/shared/components/ExperienceModeToggle";
import { addDraftChapter, addDraftDependency, addExistingKnowledge, addGeneratedMaterial, addKnowledgeCandidate, addMaterialLink, applyCourseAuthoringDraft, clearManualNodePositions, createEditableKnowledgeGraph, createGeneratedArticleDraft, moveCourseKnowledge, removeCourseKnowledge, removeDraftChapter, removeDraftDependency, removeMaterialLink, reorderDraftChapter, setManualNodePosition, updateDraftChapter, validateDependencyAddition, type CourseAuthoringDraftState } from "@/features/course/authoring/courseAuthoringDraft";
import { isDraftCompletenessIssue, validateCourseAuthoring } from "@/features/course/authoring/courseAuthoringValidation";
import { validateCourseAuthoringProposal } from "@/features/course/authoring/courseAuthoringProposal";
import { shouldReserveCourseDrawer } from "@/features/course/graph/courseGraphInteraction";
import { createMicroLearningNavigation, type MicroLearningProvider } from "@/features/learning/micro/microLearning";
import { MicroAuthoringEditor } from "@/features/course/authoring/MicroAuthoringEditor";
import { AssignmentAuthoringEditor } from "@/features/course/authoring/AssignmentAuthoringEditor";
import { DraftMicroPreview } from "@/features/course/authoring/DraftMicroPreview";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import { isCourseVisibleToViewer } from "@/features/course/runtime/courseVisibility";

const { courseRepository, knowledgeRepository, userKnowledgeRepository } = applicationServices;


const knowledgeStatusLabel = { completed: "已掌握", learning: "学习中", available: "已解锁", locked: "前置未满足" } as const;
const assignmentStatusLabel = { unverified:"待核对", accepted: "已验收", submitted: "已提交", started: "进行中", needs_revision: "需修改", not_started: "未开始", completed: "已完成", "in-progress": "进行中", "not-started": "未开始" } as const;

function lessonsForChapter(runtime: NonNullable<ReturnType<typeof courseRepository.getCourse>>, chapterId: string) {
  return runtime.lessons.filter((lesson) => lesson.chapterId === chapterId).sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
}

export type CourseGraphPageProps = { session: MockSession | null; onLogout: () => void; courseDesignAssistantProvider?:CourseDesignAssistantProvider; microLearningProvider?:MicroLearningProvider };
export function CourseStudioPage(props: CourseGraphPageProps) {
  const { courseId = '' } = useParams();
  const location=useLocation();
  const workspace=<CourseGraphWorkspace key={JSON.stringify([courseId,props.session?.userId])} {...props}/>;
  return props.session && canDesignCourse(props.session) && new URLSearchParams(location.search).get("experience")==="design"
    ? <AuthoringAccess actor={props.session.userId} courseId={courseId}>{workspace}</AuthoringAccess> : workspace;
}
function CourseGraphWorkspace({ session, onLogout, courseDesignAssistantProvider, microLearningProvider }: CourseGraphPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { courseId = "", chapterId: routeChapterId } = useParams();
  const authority=useAuthoringAccess();
  const courseAuthoringDraftRepository=useMemo(()=>authority.draftStore(applicationServices.courseAuthoringDraftRepository),[authority]);
  const storedRuntime = courseRepository.getCourse(courseId);
  const canEdit=canDesignCourse(session) && (!coursePreviewEnabled || !storedRuntime?.course.authorUserId || storedRuntime.course.authorUserId===session?.userId);
  const baseRuntime = storedRuntime && isCourseVisibleToViewer(storedRuntime.course, session?.userId, canEdit) ? storedRuntime : null;
  const authoringRoute = new URLSearchParams(window.location.search).get("experience") === "design" && canEdit;
  const [draftState, setDraftState] = useState<CourseAuthoringDraftState | null>(null);
  const [authoringBaseRuntime, setAuthoringBaseRuntime] = useState<CourseRuntimeData | null>(null);
  const [draftRevision, setDraftRevision] = useState(0);
  const [draftLoading, setDraftLoading] = useState(authoringRoute);
  const [history, setHistory] = useState<{ past: CourseAuthoringDraftState[]; future: CourseAuthoringDraftState[] }>({ past: [], future: [] });
  const draftRef = useRef<CourseAuthoringDraftState | null>(null);
  const writer = useRef<ReturnType<typeof createDraftWriter> | null>(null);
  const [saveStatus,setSaveStatus]=useState<"saved"|"saving"|"failed">("saved");
  const saveSequence=useRef(0);
  const pendingSave=saveStatus!=="saved";
  useEffect(()=>{
    if(!pendingSave) return;
    const protect=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener("beforeunload",protect);
    return ()=>window.removeEventListener("beforeunload",protect);
  },[pendingSave]);
  const baseKnowledgeGraph = useMemo(() => knowledgeRepository.getVisibleGraph(session ? userKnowledgeAccess(session.userId) : globalKnowledgeAccess), [session]);
  const editableKnowledgeGraph = useMemo(() => draftState ? createEditableKnowledgeGraph(baseKnowledgeGraph, draftState) : baseKnowledgeGraph, [baseKnowledgeGraph, draftState]);
  const effectiveBaseRuntime = authoringRoute ? authoringBaseRuntime ?? baseRuntime : baseRuntime;
  const runtime = useMemo(() => effectiveBaseRuntime ? (draftState ? applyCourseAuthoringDraft(effectiveBaseRuntime, draftState) : effectiveBaseRuntime) : undefined, [draftState, effectiveBaseRuntime]);
  const lessonDisplayNumberById = useMemo(() => new Map((runtime ? [...runtime.lessons] : [])
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
    .map((lesson, index) => [lesson.id, index + 1])), [runtime]);
  const personalDraftPreview = runtime?.course.courseType === "personal" && runtime.course.lifecycle === "draft";
  const assetAudit = useMemo(() => {
    if (!runtime) return null;
    const microProvider = microLearningProvider ?? applicationServices.microLearningRepository;
    const knowledgeIds = [...new Set(runtime.curriculumCoverages.map((coverage) => coverage.nodeId))];
    const microKnowledgeIds = knowledgeIds.filter((nodeId) => Boolean(microProvider.getLesson(nodeId, { courseId: runtime.course.id })));
    return auditCourseAssetCoverage(runtime, {
      microKnowledgeIds,
      practiceEmphasis: Boolean(runtime.course.creatorMetadata?.desiredAssignmentKnowledgeIds.length)
    });
  }, [microLearningProvider, runtime]);
  const validation = useMemo(() => effectiveBaseRuntime && draftState ? validateCourseAuthoring(effectiveBaseRuntime, baseKnowledgeGraph, draftState) : null, [baseKnowledgeGraph, draftState, effectiveBaseRuntime]);
  const structuralFatal = validation?.fatal.filter((issue) => !isDraftCompletenessIssue(issue)) ?? [];
  const graphRuntime = structuralFatal.length ? effectiveBaseRuntime : runtime;
  const orderedMaterials = useMemo(() => runtime ? sortMaterials(runtime.materials) : [], [runtime]);
  const [knowledgeRevision, setKnowledgeRevision] = useState(0);
  useEffect(() => userKnowledgeRepository.subscribe(() => setKnowledgeRevision(value => value + 1)), []);
  const learnerKnowledge = useMemo(() => session ? userKnowledgeRepository.getUserKnowledge(session.userId) : [], [session, knowledgeRevision]);
  const [capabilitySelectedId, setCapabilitySelectedId] = useState<string | null>(null);
  const userCourseState = useOptionalUserCourseState(session?.userId, courseId);
  const graphData = useMemo(() => graphRuntime ? buildCourseGraphData(graphRuntime, userCourseState, structuralFatal.length ? baseKnowledgeGraph : editableKnowledgeGraph, learnerKnowledge) : null, [baseKnowledgeGraph, editableKnowledgeGraph, graphRuntime, learnerKnowledge, structuralFatal.length, userCourseState]);
  const courseChapters = graphData?.chapters ?? [];
  const courseSkillTreeNodes = graphData?.knowledgeNodes ?? [];
  const courseSkillTreeEdges = graphData?.knowledgeEdges ?? [];
  const graphRef = useRef<CourseGraphHandle>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const knowledgeTriggerRef = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<CourseGraphView>("overview");
  const [presentation] = useState<"path" | "graph" | "capability">("graph");
  const [mode, setMode] = useState<"knowledge" | "assignment">("knowledge");
  const [experience, setExperience] = useState<"learn" | "design">(() => new URLSearchParams(window.location.search).get("experience") === "design" && canEdit ? "design" : "learn");
  const detailFacet = detailFacetForMode(mode);
  const [selectedAnchor, setSelectedAnchor] = useState<SelectedAnchor | null>(null);
  const [detailActionId,setDetailActionId]=useState<string|null>(null);
  const [detailEdgeId, setDetailEdgeId] = useState<string | null>(null);
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);
  const [focusedChapterId, setFocusedChapterId] = useState<string | null>(null);
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [searchMatch, setSearchMatch] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<"detail" | "materials">("detail");
  const [legendCollapsed, setLegendCollapsed] = useState(false);
  const [toast, setToast] = useState(() => new URLSearchParams(window.location.search).has("created"));
  const [designActionNotice, setDesignActionNotice] = useState<string | null>(null);
  const [materialPickerOpen, setMaterialPickerOpen] = useState(false);
  const [articleEdit, editArticle] = useState<{ node: string; id?: string }>();
  const closeMaterials = () => { editArticle(undefined); setMaterialPickerOpen(false); };
  const [generatingMaterial, setGeneratingMaterial] = useState(false);
  const [knowledgePickerOpen, setKnowledgePickerOpen] = useState(false);
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const publicCopies=coursePreviewEnabled ? draftState?.addedKnowledgeCandidates.filter(c=>c.copiedFrom)??[] : [];
  const [confirmedCopyDigest,confirmCopies]=useState("");
  const [readinessDigest,setReadinessDigest]=useState("");
  const copiesConfirmed=!!readinessDigest && confirmedCopyDigest===readinessDigest;
  const [referenceReview,setReferenceReview]=useState<ReturnType<typeof platformReferences>>();
  function prepareClassPublish(){
    if(coursePreviewEnabled && runtime && draftState){
      try{
        const proposal=platformReferences(draftState,runtime.curriculumCoverages.map(c=>c.nodeId),baseKnowledgeGraph,runtime);
        if(proposal.pending.length){setReferenceReview(proposal);return;}
        if(!draftRevision || Object.keys(proposal.next.pointReferences).length!==Object.keys(draftState.pointReferences??{}).length){
          draftRef.current=proposal.next;
          setDraftState(proposal.next);
          void persistDraft(proposal.next);
          return;
        }
      }catch(err){setDesignActionNotice((err as Error).message);return;}
    }
    setClassPublish(true);
  }
  const [taskDialog, setTaskDialog]=useState<{courseId:string;node:string;id?:string;field?:string}>();
  const [classPublish, setClassPublish] = useState(false);
  const [publishCheckOpen, setPublishCheckOpen] = useState(() => new URLSearchParams(window.location.search).has("publish"));
  const [selectedDependencyId, setSelectedDependencyId] = useState<string | null>(null);
  const designEnabled = canEdit && canUseCourseDesignFeatures(session,experience);
  const selectedChapter = selectedAnchor?.kind === "chapter" ? courseChapters.find((item) => item.id === selectedAnchor.id) ?? null : null;
  const selectedNode = selectedAnchor?.kind === "knowledge" ? courseSkillTreeNodes.find((item) => item.id === selectedAnchor.id) ?? null : null;
  const selectedKnowledge = selectedAnchor?.kind === 'knowledge' ? editableKnowledgeGraph.nodes.find(node => node.id === selectedAnchor.id) ?? null : null;
  const knowledgeKey = `${session?.userId ?? "anonymous"}:` + JSON.stringify(learnerKnowledge.map(record => [record.nodeId, record.status, record.updatedAt]).sort());
  const executionEnabled = Boolean(session && runtime && !personalDraftPreview && !designEnabled);
  const routeControl = useRoutePlanning(courseId, executionEnabled, knowledgeKey);
  const actionControl = useEdgeActions(courseId, executionEnabled, `${routeControl.view?.activeVersion?.id ?? ''}:${knowledgeKey}`, runtime?.revision, session?.userId);
  const selectedRoute = routeControl.view?.plan.valid ? routeControl.view.plan.route : null;
  const visibleSupportEdges = useMemo(() => baseKnowledgeGraph.edges.flatMap((edge): CapabilityRelation[] => edge.relation === 'prerequisite' ? [{ ...edge, relation: 'prerequisite' }] : edge.relation === 'enables' ? [{ ...edge, relation: 'enables' }] : []), [baseKnowledgeGraph]);
  const detailRelations: CapabilityRelation[] = presentation === 'path'
    ? selectedRoute ? executionRelations({...selectedRoute,executionSteps:routeControl.view?.activeVersion?.snapshot.executionSteps}, visibleSupportEdges) : []
    : courseSkillTreeEdges.flatMap((edge): CapabilityRelation[] => edge.relation === 'prerequisite' ? [{ ...edge, relation: 'prerequisite' }] : edge.relation === 'enables' ? [{ ...edge, relation: 'enables' }] : []);
  const selectedFlowId = flowIdForAnchor(selectedAnchor);
  const assignmentProjection = selectedNode && detailFacet === "assignment" ? assignmentProjectionForNode(selectedNode, activeAssignmentId) : null;
  const assignmentEligibility = runtime && assignmentProjection?.kind === "detail" ? courseAssignmentEligibility(runtime, assignmentProjection.context.assignment.id, session ? userKnowledgeRepository.getUserKnowledge(session.userId) : [], userCourseState) : null;
  const chapterAssignment = selectedChapter && detailFacet === "assignment" ? buildChapterAssignmentProjection(selectedChapter, courseSkillTreeNodes) : null;
  const drawerOpen = shouldReserveCourseDrawer({ drawerVisible, selectedAnchor, materialsOpen });
  const displayedPractice = drawerVisible && assignmentProjection?.kind==="detail"
    ? {assignmentId:assignmentProjection.context.assignment.id, revision:runtime?.revision} : {};
  const assistantDetailNode = presentation !== "capability" && drawerVisible && selectedAnchor && !selectedChapter && detailFacet === "knowledge" && drawerTab === "detail" && !designEnabled ? selectedKnowledge : null;
  const historyStatus = { canUndo: history.past.length > 0, canRedo: history.future.length > 0 };
  const availableKnowledge = useMemo(() => {
    const covered=new Set(courseSkillTreeNodes.map((node)=>node.id)); const needle=knowledgeQuery.trim().toLowerCase();
    return baseKnowledgeGraph.nodes.filter((node)=>!covered.has(node.id)&&(!needle||`${node.id} ${node.title} ${node.description}`.toLowerCase().includes(needle))).slice(0,24);
  },[baseKnowledgeGraph.nodes,courseSkillTreeNodes,knowledgeQuery]);
  const drawerMaterialItems = useMemo(() => {
    if (!runtime) return [];
    if (selectedNode) return selectedNode.materialContexts.flatMap((context) => {
      const material = runtime.materials.find((item) => item.id === context.materialId);
      return material ? [{material,context}] : [];
    });
    if (selectedKnowledge && !selectedNode) return [];
    if (selectedChapter) {
      const lessonIds = new Set(lessonsForChapter(runtime, selectedChapter.id).map((lesson) => lesson.id));
      const nodeIds = new Set(runtime.curriculumCoverages.filter((coverage) => lessonIds.has(coverage.lessonId)).map((coverage) => coverage.nodeId));
      const materialIds = new Set(runtime.materialKnowledgeCoverages.filter((coverage) => nodeIds.has(coverage.nodeId)).map((coverage) => coverage.materialId));
      return orderedMaterials.filter((material) => materialIds.has(material.id)).map((material) => ({material,context:undefined}));
    }
    return orderedMaterials.map((material) => ({material,context:undefined}));
  }, [orderedMaterials, runtime, selectedChapter, selectedNode, selectedKnowledge]);
  const assistantContext = useMemo(() => runtime && graphData ? buildCourseDesignAssistantContext(runtime,graphData,selectedAnchor,detailFacet,activeAssignmentId) : null,[activeAssignmentId,detailFacet,graphData,runtime,selectedAnchor]);
  const routeChapter = routeChapterId ? courseChapters.find((chapter) => chapter.id === routeChapterId) : null;
  const invalidChapter = Boolean(runtime && routeChapterId && !routeChapter);

  useEffect(() => {
    if (!baseRuntime || !authoringRoute) { setAuthoringBaseRuntime(null); setDraftState(null); draftRef.current = null; setDraftLoading(false); return; }
    let active = true; setDraftLoading(true); setHistory({ past: [], future: [] });
    void courseAuthoringDraftRepository.getDraft(baseRuntime.course.id).then((result) => {
      if (!active) return;
      const {base,state,revision} = restoreDraft(baseRuntime,result,coursePreviewEnabled);
      setAuthoringBaseRuntime(base);
      draftRef.current = state;
      writer.current=createDraftWriter(courseAuthoringDraftRepository,base,revision);
      setSaveStatus("saved");
      setDraftState(state); setDraftRevision(revision); setDraftLoading(false);
    }).catch(() => { if (active) { setAuthoringBaseRuntime(baseRuntime); setDraftLoading(false); setDesignActionNotice("无法读取服务端课程草稿，请检查权限或网络。"); } });
    return () => { active = false; writer.current?.close(); writer.current=null; };
  }, [authoringRoute, baseRuntime,courseAuthoringDraftRepository]);

  useEffect(() => {
    if (!routeChapterId || !routeChapter) return;
    setView("focused");
    setFocusedChapterId(routeChapter.id);
    setSelectedAnchor({ kind: "chapter", id: routeChapter.id });
    setDrawerVisible(true);
  }, [routeChapter, routeChapterId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(false), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!designActionNotice) return;
    const timer = window.setTimeout(() => setDesignActionNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [designActionNotice]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (knowledgePickerOpen) { event.preventDefault(); setKnowledgePickerOpen(false); return; }
        if (drawerOpen) { setDrawerVisible(false); setMaterialsOpen(false); }
        else if (view === "focused") changeView("overview");
        else if (searchExpanded) { setSearchExpanded(false); setQuery(""); setSearchMatch(null); }
        return;
      }
      const target = event.target as HTMLElement | null;
      if (!designEnabled || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z" || target?.matches("input, textarea, [contenteditable=true]")) return;
      event.preventDefault();
      if (event.shiftKey) redoDraft(); else undoDraft();
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [courseId, designEnabled, drawerOpen, knowledgePickerOpen, searchExpanded, view]);

  // Closing the picker (button, Escape or backdrop) returns focus to the
  // toolbar control that opened it; selecting one closes it after updating
  // the draft and also resumes keyboard navigation from a stable place.
  useEffect(() => {
    if (!knowledgePickerOpen) return;
    return () => { knowledgeTriggerRef.current?.focus(); };
  }, [knowledgePickerOpen]);

  const searchResult = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return null;
    const chapter = courseChapters.find((item) => [item.id, item.title, item.outcome, item.description].some((value) => value.toLowerCase().includes(needle)));
    if (chapter) return { kind: "chapter" as const, id: chapter.id };
    const knowledge = courseSkillTreeNodes.find((item) => [item.id, item.title, `第 ${item.lesson} 课`, item.description, ...item.assignmentContexts.map((context) => context.assignment.title)].some((value) => value.toLowerCase().includes(needle)));
    return knowledge ? { kind: "knowledge" as const, id: knowledge.id } : null;
  }, [courseChapters, courseSkillTreeNodes, query]);

  useEffect(() => setSearchMatch(flowIdForAnchor(searchResult)), [searchResult]);

  function changeView(next: CourseGraphView, chapterId: string | null = null) {
    setView(next);
    setFocusedChapterId(next === "focused" ? chapterId : null);
    setSelectedAnchor(null);
    setDrawerVisible(false);
    setActiveAssignmentId(null);
    setMaterialsOpen(false);
    setDrawerTab("detail");
    if (next !== "focused" && routeChapterId) navigate(`/courses/${courseId}`, { replace: true });
  }

  function focusChapter(chapter: CourseChapterProjection) { changeView("focused", chapter.id); navigate(`/courses/${courseId}/chapters/${chapter.id}`); setToast(true); }
  function selectAnchor(anchor: SelectedAnchor) { setDetailEdgeId(null); setDetailActionId(null); setMaterialsOpen(false); setDrawerVisible(true); setDrawerTab("detail"); setActiveAssignmentId(null); setSelectedAnchor(anchor); }
  function selectChapter(chapter: CourseChapterProjection) { selectAnchor({ kind: "chapter", id: chapter.id }); }
  function selectKnowledge(node: CourseSkillTreeNode) { selectAnchor({ kind: "knowledge", id: node.id }); }
  const selectedMicroLesson = selectedNode ? microLearningProvider?.getLesson(selectedNode.id, { courseId: runtime?.course.id }) : null;
  async function launchMicroLearning(nodeId:string){if(!runtime||personalDraftPreview||courseSkillTreeNodes.find(node=>node.id===nodeId)?.status === "locked"||!microLearningProvider?.getLesson(nodeId,{courseId:runtime.course.id}))return;const target=createMicroLearningNavigation(nodeId,{courseId:runtime.course.id,returnTo:`${location.pathname}${location.search}`});navigate(target.to,{state:target.state});}
  async function launchMaterialLearning(nodeId:string,materialId:string) {
    if(!runtime || personalDraftPreview)return;
    if(executionEnabled && session && courseSkillTreeNodes.find(node=>node.id===nodeId)?.status !== "locked") {
      try {
        await applicationServices.learnerStateService.startMaterial(runtime.course.id,materialId,nodeId,runtime.revision,session.userId,
          selectedNode?.materialContexts.find(context => context.materialId === materialId)?.primarySegmentId);
        if (!browserFirstRelease) await refreshLearnerState(session.userId);
      } catch (error) {
        setDesignActionNotice(readingFailure(error, "open").message);
        return;
      }
    }
    navigate(materialLink(materialId));
  }
  function switchMode() { setMode((current) => current === "knowledge" ? "assignment" : "knowledge"); setActiveAssignmentId(null); setDrawerTab("detail"); }

  function updateAuthoringDraft(update: (state: CourseAuthoringDraftState) => CourseAuthoringDraftState) {
    if (!effectiveBaseRuntime || !draftRef.current) return false;
    const current = draftRef.current;
    const edited=update(current);
    const next=coursePreviewEnabled && edited.pointReferences
      ? prunePlatformReferences(edited,applyCourseAuthoringDraft(effectiveBaseRuntime,edited).curriculumCoverages.map(c=>c.nodeId))
      : edited;
    const nextValidation = validateCourseAuthoring(effectiveBaseRuntime, baseKnowledgeGraph, next);
    const blockingIssue = nextValidation.fatal.find((issue) => !isDraftCompletenessIssue(issue));
    if (blockingIssue) {
      setDesignActionNotice(`无法应用变更：${blockingIssue.message}`);
      return false;
    }
    if (JSON.stringify(current) === JSON.stringify(next)) return false;
    draftRef.current = next; setDraftState(next); setHistory((value) => ({ past: [...value.past, current].slice(-50), future: [] }));
    void persistDraft(next);
    return true;
  }

  function undoDraft() {
    const previous = history.past[history.past.length - 1]; if (!previous || !draftRef.current) return;
    const current = draftRef.current; draftRef.current = previous; setDraftState(previous);
    setHistory((value) => ({ past: value.past.slice(0, -1), future: [current, ...value.future] }));
    void persistDraft(previous);
  }
  function redoDraft() {
    const next = history.future[0]; if (!next || !draftRef.current) return;
    const current = draftRef.current; draftRef.current = next; setDraftState(next);
    setHistory((value) => ({ past: [...value.past, current].slice(-50), future: value.future.slice(1) }));
    void persistDraft(next);
  }
  async function persistDraft(state: CourseAuthoringDraftState, staged = false) {
    const current=writer.current;
    if(!current) return;
    const sequence=++saveSequence.current;
    setSaveStatus("saving");
    setReadinessDigest("");
    try {
      const revision=await current.write(state);
      if(writer.current!==current || revision===undefined) return;
      setDraftRevision(revision);
      if(sequence===saveSequence.current) setSaveStatus("saved");
      return sequence===saveSequence.current;
    } catch {
      if(writer.current!==current || sequence!==saveSequence.current) return;
      if (staged) { setSaveStatus("saved"); return false; }
      setSaveStatus("failed");
      setDesignActionNotice("草稿未保存。可重试保存，若修订冲突请核对其他窗口的修改。");
    }
  }

  async function saveTask(assignments: CourseRuntimeData["assignments"], assignmentCoverages: CourseRuntimeData["assignmentCoverages"]) {
    const current=draftRef.current;
    if(!current || current!==draftState || !effectiveBaseRuntime || saveStatus==="saving") return false;
    return commitStaged(current,{...current,assignments,assignmentCoverages});
  }

  // Keep the last acknowledged draft and undo history until a create succeeds.
  async function commitStaged(current: CourseAuthoringDraftState, next: CourseAuthoringDraftState, localRetry = false) {
    if (!effectiveBaseRuntime || draftRef.current !== current) return false;
    const issue=validateCourseAuthoring(effectiveBaseRuntime,baseKnowledgeGraph,next).fatal.find(i=>!isDraftCompletenessIssue(i));
    if(issue) throw Error(issue.message);
    if(!await persistDraft(next, localRetry) || draftRef.current!==current) return false;
    draftRef.current=next;
    setDraftState(next);
    setHistory(value=>({past:[...value.past,current].slice(-50),future:[]}));
    return true;
  }

  async function savePointBody(node: string, text: string, copyId?: string, upgrade?: PointReference, seconds?: number | null, paths?: CourseAuthoringDraftState["microPaths"]) {
    const current = draftRef.current;
    if (!current || current !== draftState || !effectiveBaseRuntime || !runtime || pendingSave) return false;
    const edited = upgrade ? upgradePinnedReference(current,node,upgrade)
      : editPlatformPoint(current, runtime, node, text, copyId);
    const reading = seconds === undefined ? edited : setReadingRequirement(edited,copyId ?? node,seconds);
    const next = copyId && paths?.length
      ? editCourseMicro(reading,copyId,attachCopyPaths(reading,copyId,paths).microPaths!)
      : reading;
    if (!await commitStaged(current,next,true)) return false;
    if (copyId) selectAnchor({kind:"knowledge",id:copyId});
    return true;
  }

  function createChapter() {
    if (!runtime) return;
    const title = window.prompt("新篇章名称", "Chapter 7");
    if (!title?.trim()) return;
    const id = `draft-chapter-${crypto.randomUUID()}`;
    updateAuthoringDraft((state) => addDraftChapter(state, { id, courseId:runtime.course.id, title:title.trim(), description:"课程设计中的草稿篇章。", outcome:"待定义篇章成果", color:"#8b75df", order:runtime.chapters.length + 1 }));
    setSelectedAnchor({kind:"chapter",id}); setDrawerVisible(true); setDesignActionNotice("已创建章节草稿，可在侧栏继续编辑。");
  }

  function renameSelectedChapter() {
    if (!selectedChapter) return;
    const title = window.prompt("篇章名称", selectedChapter.title);
    if (!title?.trim() || title.trim() === selectedChapter.title) return;
    updateAuthoringDraft((state) => updateDraftChapter(state, selectedChapter.id, {title:title.trim()}));
  }

  function moveSelectedChapter(offset:number) {
    if (!selectedChapter || !runtime) return;
    const ids=runtime.chapters.map((chapter)=>chapter.id); const index=ids.indexOf(selectedChapter.id); const target=index+offset;
    if(index<0||target<0||target>=ids.length)return;
    [ids[index],ids[target]]=[ids[target],ids[index]];
    updateAuthoringDraft((state)=>reorderDraftChapter(state,ids));
  }

  function deleteSelectedChapter() {
    if (!selectedChapter || !runtime || !effectiveBaseRuntime) return;
    if(coursePreviewEnabled){
      if(!draftState || draftState!==draftRef.current)return;
      try {
        const plan=planCourseChapterRemoval(draftState,runtime,selectedChapter.id,courseSkillTreeEdges);
        if(window.confirm(plan.details.join("\n")) && updateAuthoringDraft(()=>plan.draft)){
          setDrawerVisible(false);
          setDesignActionNotice("已从课程草稿移除本章的安排，保留其他章节和历史提交。");
        }
      } catch(error){setDesignActionNotice((error as Error).message);}
      return;
    }
    const outcomeIds=effectiveBaseRuntime.chapterOutcomes.filter((outcome)=>outcome.chapterId===selectedChapter.id).map((outcome)=>outcome.id);
    if(effectiveBaseRuntime.finalProjectOutcomeCompositions.some((composition)=>outcomeIds.includes(composition.outcomeId))){setDesignActionNotice("旧版项目仍在使用本章成果，暂时无法删除。");return;}
    const nodeIds=courseSkillTreeNodes.filter((node)=>node.chapterId===selectedChapter.id).map((node)=>node.id);
    if(!window.confirm(`删除“${selectedChapter.title}”？其中 ${nodeIds.length} 个学习点将移到“未分组”。原学习点会保留。`))return;
    updateAuthoringDraft((state)=>removeDraftChapter(state,selectedChapter.id,nodeIds));
    setDrawerVisible(false); setDesignActionNotice("篇章已从课程草稿移除，原学习点已移到未分组。");
  }

  function addExistingNode(nodeId:string) {
    if(!runtime)return;
    const chapterId=selectedChapter?.id ?? selectedNode?.chapterId ?? runtime.chapters[0]?.id;
    if(!chapterId)return;
    updateAuthoringDraft((state)=>addExistingKnowledge(state,nodeId,chapterId));
    setKnowledgePickerOpen(false); setKnowledgeQuery(""); setSelectedAnchor({kind:"knowledge",id:nodeId}); setDrawerVisible(true);
  }

  function createCandidate() {
    if(!runtime)return;
    const title=window.prompt("课程草稿学习点名称"); if(!title?.trim())return;
    const chapterId=selectedChapter?.id ?? selectedNode?.chapterId ?? runtime.chapters[0]?.id; if(!chapterId)return;
    const id=`draft-knowledge-${crypto.randomUUID()}`;
    updateAuthoringDraft((state)=>addKnowledgeCandidate(state,{id,title:title.trim(),description:`${title.trim()} 的课程局部教学目标。`,chapterId}));
    setSelectedAnchor({kind:"knowledge",id}); setDrawerVisible(true); setDesignActionNotice("已创建课程草稿学习点；未写入全局学习地图。");
  }


  function removeSelectedKnowledge() {
    if(!selectedNode||!runtime)return;
    if(coursePreviewEnabled) {
      if(!draftState || draftState!==draftRef.current) return;
      try {
        const plan=planCoursePointRemoval(draftState,runtime,selectedNode.id,selectedNode.title,courseSkillTreeEdges);
        if(window.confirm(plan.details.join("\n")) && updateAuthoringDraft(()=>plan.draft)) {
          setDrawerVisible(false);
          setDesignActionNotice("已从课程草稿移除学习点，保留任务和历史提交。");
        }
      } catch(error) { setDesignActionNotice((error as Error).message); }
      return;
    }
    const dependencyCount=courseSkillTreeEdges.filter((edge)=>edge.source===selectedNode.id||edge.target===selectedNode.id).length;
    const message=`从课程移除“${selectedNode.title}”？\n${dependencyCount} 条依赖 · ${selectedNode.assignmentContexts.length} 条实践任务覆盖 · ${selectedNode.materialContexts.length} 份课件。\n不会删除全局学习点。`;
    if(!window.confirm(message))return;
    updateAuthoringDraft((state)=>removeCourseKnowledge(state,selectedNode.id)); setDrawerVisible(false); setDesignActionNotice("已移除课程覆盖及相关草稿依赖；全局学习点保持不变。");
  }

  function createDependency(sourceId:string,targetId:string) {
    if(!draftState)return;
    const ids=courseSkillTreeNodes.map((node)=>node.id); const edges=courseSkillTreeEdges.map((edge)=>({source:edge.source,target:edge.target}));
    const result=validateDependencyAddition(ids,edges,sourceId,targetId);
    if(!result.valid){setDesignActionNotice(result.reason==="cycle"?"无法创建依赖：该操作会形成循环依赖。":result.reason==="self"?"无法创建依赖：不能连接自身。":result.reason==="duplicate"?"无法创建依赖：该关系已存在。":"无法创建依赖：节点不在当前课程。 ");return;}
    const committed = updateAuthoringDraft((state)=>addDraftDependency(state,{id:`draft-edge:${sourceId}:${targetId}`,source:sourceId,target:targetId,relation:"prerequisite",strength:"hard",reason:"Teacher-authored Course dependency"}));
    if (committed) setDesignActionNotice("已创建课程草稿依赖。");
  }

  function deleteSelectedDependency() {
    if(!selectedDependencyId)return;
    updateAuthoringDraft((state)=>removeDraftDependency(state,selectedDependencyId)); setSelectedDependencyId(null); setDesignActionNotice("依赖已从课程草稿移除。");
  }

  function applyAssistantProposal(response:CourseDesignAssistantResponse) {
    if(!response.proposal||!effectiveBaseRuntime||!draftState)return;
    const result=validateCourseAuthoringProposal(effectiveBaseRuntime,baseKnowledgeGraph,draftState,response.proposal);
    if(!result.valid){setDesignActionNotice(`助手提议未应用：${result.validation.fatal[0]?.message ?? "校验失败"}`);return;}
    if (updateAuthoringDraft(() => result.state)) setDesignActionNotice("助手提议已验证并应用，可撤销。");
  }

  async function publishCourse() {
    if(pendingSave||!runtime||!validation||validation.fatal.length||!draftRevision||!readinessDigest)return;
    try { await courseAuthoringDraftRepository.publish(runtime.course.id, draftRevision,readinessDigest,publicCopies.length>0 && copiesConfirmed); setPublishCheckOpen(false); window.location.assign(`/courses/${runtime.course.id}?experience=design&published=1`); }
    catch { setDesignActionNotice("发布失败，请检查权限或网络后重试。"); }
  }

  function linkMaterialToSelected(materialId: string) {
    if (!selectedNode || !runtime) return;
    updateAuthoringDraft((state) => addMaterialLink(state, { nodeId: selectedNode.id, materialId }));
    setDesignActionNotice("材料已关联到当前学习点。");
  }

  function unlinkMaterialFromSelected(materialId: string) {
    if (!selectedNode || !runtime) return;
    updateAuthoringDraft((state) => removeMaterialLink(state, { nodeId: selectedNode.id, materialId }));
    setDesignActionNotice("已解除当前学习点的关联，材料保留在课程中。");
  }

  async function generateMaterialForSelected() {
    if (!selectedNode || !runtime || generatingMaterial) return null;
    setGeneratingMaterial(true);
    setDrawerTab("materials");
    await new Promise((resolve) => window.setTimeout(resolve, 700));
    const material = createGeneratedArticleDraft({ runtime, nodeId: selectedNode.id, nodeTitle: selectedNode.title });
    updateAuthoringDraft((state) => addGeneratedMaterial(state, material, selectedNode.id));
    setGeneratingMaterial(false);
    setDesignActionNotice("AI 文章 草稿已生成并自动关联当前学习点。");
    return { message: `已生成“${material.title}”，并自动关联到当前学习点。` };
  }

  async function handleAssistantAction(actionId: string) {
    if (assistantContext?.kind !== "knowledge") return null;
    if (actionId === "link-material") {
      setDrawerTab("materials");
      setMaterialPickerOpen(true);
      return { message: "已打开课程课件选择器；已关联项会被禁用。" };
    }
    if (actionId === "generate-material") return generateMaterialForSelected();
    return null;
  }

  function executeSearch() {
    if (!searchResult) return;
    if (searchResult.kind === "knowledge") {
      const node = courseSkillTreeNodes.find((item) => item.id === searchResult.id);
      if (!node) return;
      if (view === "overview" || (view === "focused" && focusedChapterId !== node.chapterId)) changeView("focused", node.chapterId);
      setSelectedAnchor(searchResult);
      setActiveAssignmentId(null);
      window.setTimeout(() => graphRef.current?.focus(`knowledge:${node.id}`), 650);
    } else {
      setSelectedAnchor(searchResult);
      setActiveAssignmentId(null);
      window.setTimeout(() => graphRef.current?.focus(`chapter:${searchResult.id}`), 80);
    }
  }

  function selectPrerequisite(id: string) {
    const target = courseSkillTreeNodes.find((item) => item.id === id);
    if (!target) return;
    if (view !== "full" && focusedChapterId !== target.chapterId) changeView("focused", target.chapterId);
    setSelectedAnchor({ kind: "knowledge", id: target.id });
    setActiveAssignmentId(null);
    window.setTimeout(() => graphRef.current?.focus(`knowledge:${id}`), 620);
  }

  function assignmentDetail(assignment: CourseAssignment, context: AssignmentContext, node: CourseSkillTreeNode, canReturnToGroup: boolean) {
    const incomingDependencies = runtime!.assignmentDependencies.filter((dependency) => dependency.targetAssignmentId === assignment.id).flatMap((dependency) => {
      const source = runtime!.assignments.find((item) => item.id === dependency.sourceAssignmentId);
      return source ? [source] : [];
    });
    return <>
      {canReturnToGroup ? <button className="atlas-assignment-back" onClick={() => setActiveAssignmentId(null)}><ArrowLeft size={14} />返回该节点全部实践任务</button> : null}
      {experience === "design" ? <>
        <section className="atlas-drawer-section"><h3>实践任务关联</h3><div className="atlas-drawer-info-card"><Settings2 size={15} /><span>{assignment.experience?.type ?? assignment.mode} renderer · {context.role} coverage</span></div></section>
        <section className="atlas-drawer-section"><h3>AssignmentDependency</h3>{incomingDependencies.length ? <div className="atlas-requirement-list">{incomingDependencies.map((item) => <div className="atlas-requirement" key={item.id}><span className="atlas-requirement-icon ready">→</span><span>{item.title}</span></div>)}</div> : <p>无直接前置实践任务。</p>}</section>
        <section className="atlas-drawer-section"><h3>AI 教学建议</h3><p>{assignment.experience?.type === "trace" ? "建议让学生先定位错误步骤，再解释恢复和终止顺序。" : "当前实践任务覆盖、预期输出和验收标准完整，可继续优化任务措辞。"}</p><button className="atlas-secondary" onClick={() => setDesignActionNotice("示例建议：强化验收标准中对可复核输出的要求。")}>AI 优化任务说明</button></section>
      </> : null}
      <section className="atlas-drawer-section"><h3>任务说明</h3><p>{assignment.description}</p></section>
      {assignment.inheritedOutputs?.length ? <section className="atlas-drawer-section"><h3>已加载前置实践任务成果</h3><div className="atlas-assignment-criteria">{assignment.inheritedOutputs.map((item) => <span key={item}><Check size={14} />{item}</span>)}</div>{assignment.dependencyRationale ? <p>{assignment.dependencyRationale}</p> : null}</section> : null}
      <section className="atlas-drawer-section"><h3>任务要求</h3><ol className="atlas-assignment-list">{assignment.requirements.map((requirement) => <li key={requirement}>{requirement}</li>)}</ol></section>
      <section className="atlas-drawer-section"><h3>预期成果</h3><div className="atlas-drawer-info-card"><FileText size={15} /><span>{assignment.expectedOutput}</span></div></section>
      <section className="atlas-drawer-section"><h3>验收标准</h3><div className="atlas-assignment-criteria">{assignment.acceptanceCriteria.map((criterion) => <span key={criterion}><Check size={14} />{criterion}</span>)}</div></section>
      {assignment.estimatedMinutes ? <section className="atlas-drawer-section"><h3>预计时间</h3><div className="atlas-drawer-info-card"><Clock3 size={15} /><span>{assignment.estimatedMinutes} 分钟</span></div></section> : null}
      {assignment.projectContribution ? <section className="atlas-drawer-section"><h3>课程中的作用</h3><p>{assignment.projectContribution}</p></section> : null}
      {assignment.mode === "workflow" && assignment.workflowTemplateId ? <section className="atlas-drawer-section"><h3>执行环境</h3><div className="atlas-drawer-info-card"><Settings2 size={15} /><span>画布</span></div></section> : null}
      <section className="atlas-drawer-section"><h3>关联学习点</h3><div className="atlas-requirement-list"><div className="atlas-requirement"><span className="atlas-requirement-icon ready">◆</span><span>{node.title} · {context.role}</span></div></div></section>
    </>;
  }

  function materialLink(materialId: string, node = selectedNode) {
    const segmentId = node?.materialContexts.find((context) => context.materialId === materialId)?.primarySegmentId
      ?? userCourseState?.materialStates[materialId]?.recentSegmentId;
    const link = buildMaterialDeepLink({ courseId: runtime!.course.id, materialId, segmentId,
      edition: coursePreviewEnabled && !designEnabled ? runtime!.revision : undefined });
    if (!designEnabled) return link;
    return `${link}${link.includes("?") ? "&" : "?"}experience=design`;
  }

  function relatedMaterialsPanel() {
    if (!drawerMaterialItems.length) return <div className="atlas-related-material-empty"><FileText size={22}/><strong>{designEnabled ? "暂未关联课件" : "暂未关联学习材料"}</strong>{designEnabled ? <span>可在下方选择课程课件。</span> : null}</div>;
    return <div className={`atlas-related-material-list ${designEnabled ? "design" : "learn"}`}>{drawerMaterialItems.map(({material,context}) => {
      const mappings = selectedNode ? runtime!.materialKnowledgeCoverages.filter((coverage) => coverage.nodeId === selectedNode.id && coverage.materialId === material.id).map((coverage) => ({...coverage,segment:material.segments.find((segment) => segment.id === coverage.segmentId)})) : [];
      return <article className="atlas-related-material-card" key={material.id}>
        <FileText size={19}/><div className="atlas-related-material-copy"><strong>{material.title}</strong>{material.description ? <p>{material.description}</p> : null}<small>{material.duration ?? "自定进度"}</small>
          {designEnabled ? <div className="atlas-related-material-mapping"><span>材料 · {material.type}</span>{selectedNode ? <><span>关联段落 · {context?.segmentIds.length ?? mappings.length}</span>{mappings.map((mapping) => <code key={mapping.id}>{mapping.segment?.title ?? mapping.segmentId} · {mapping.role}</code>)}</> : <span>内容段落 · {material.segments.length}</span>}</div> : null}
        </div><div className="atlas-related-material-actions">{material.id.startsWith("draft-material-") ? <span className="atlas-material-draft-badge">草稿</span> : null}<button onClick={() => selectedNode ? void launchMaterialLearning(selectedNode.id,material.id) : navigate(materialLink(material.id))}>查看 <ArrowRight size={13}/></button>{designEnabled && selectedNode ? <button onClick={() => unlinkMaterialFromSelected(material.id)}>取消关联</button> : null}</div>
      </article>;
    })}</div>;
  }

  function assignmentGroup(node: CourseSkillTreeNode) {
    return <><section className="atlas-drawer-section atlas-assignment-group"><h3>{node.title} · 实践任务</h3><div className="atlas-drawer-progress-meta"><span>{node.assignmentCount} 项实践任务</span><strong>{node.assignmentStateSummary.progress}%</strong></div><div className="atlas-drawer-progress"><i style={{ width: `${node.assignmentStateSummary.progress}%` }} /></div><div className="atlas-assignment-switcher">{node.assignmentContexts.map((context, index) => <button key={context.assignmentId} onClick={() => setActiveAssignmentId(context.assignmentId)}><span>{String(index + 1).padStart(2, "0")}</span><strong>{context.assignment.title}</strong><small>{assignmentStatusLabel[context.state?.status ?? "not-started"]}</small><ArrowRight size={13} /></button>)}</div></section></>;
  }

  function emptyAssignmentFacet(node: CourseSkillTreeNode) {
    return <section className="atlas-drawer-section atlas-assignment-group"><h3>{node.title} · 实践任务</h3><div className="atlas-related-material-empty"><FileText size={22}/><strong>暂未配置实践任务</strong><span>学生可以先按这条路线学习，实践任务可以稍后添加。</span></div></section>;
  }

  function chapterKnowledgeFacet(chapter: CourseChapterProjection) {
    const nodes = courseSkillTreeNodes.filter((node) => node.chapterId === chapter.id);
    const lessons = lessonsForChapter(runtime!, chapter.id);
    const lessonIds = new Set(lessons.map((lesson) => lesson.id));
    const nodeIds = new Set(nodes.map((node) => node.id));
    const chapterMaterialIds = new Set(runtime!.materialKnowledgeCoverages.filter((coverage) => nodeIds.has(coverage.nodeId)).map((coverage) => coverage.materialId));
    if (experience === "design") return <>
      <section className="atlas-drawer-section"><h3>篇章设计</h3><p>{chapter.description}</p><div className="course-authoring-inline-actions"><button onClick={renameSelectedChapter}>重命名</button><button disabled={chapter.order<=1} onClick={()=>moveSelectedChapter(-1)}><ArrowUp size={13}/>上移</button><button disabled={chapter.order>=runtime!.chapters.length} onClick={()=>moveSelectedChapter(1)}><ArrowDown size={13}/>下移</button><button className="danger" onClick={deleteSelectedChapter}><Trash2 size={13}/>删除篇章</button></div></section>
      <section className="atlas-drawer-section"><h3>结构与学习资产</h3><div className="atlas-drawer-info-card"><Check size={15} /><span>课程路线结构有效</span></div>{assetAudit ? <div className="atlas-drawer-progress-meta"><span>{assetAudit.materials.coveredKnowledgeCount}/{assetAudit.knowledgeCount} 学习点有材料 · {assetAudit.assignments.coveredKnowledgeCount}/{assetAudit.knowledgeCount} 学习点有实践任务</span><strong>{courseAssetCoverageLabel(assetAudit)}</strong></div> : null}</section>
      <section className="atlas-drawer-section"><h3>Stage Outcome</h3><p>{chapter.outcome}</p></section>
      <section className="atlas-drawer-section"><h3>CurriculumCoverage</h3><div className="atlas-tag-list">{nodes.map((node) => <span key={node.id}>{node.id} · {node.curriculumContexts[0]?.role}</span>)}</div></section>
      <section className="atlas-drawer-section"><h3>AI 教学建议</h3><p>{assetAudit && courseAssetCoverageLabel(assetAudit) === "学习资产待补充" ? "课程结构有效，但仍有学习资产待补充。" : "当前已配置的学习资产可继续复核其阶段成果衔接。"} 建议在综合实践中明确本篇章成果如何被后续篇章继承。</p><button className="atlas-secondary" onClick={() => setDesignActionNotice("示例建议：在篇章目标中明确阶段成果的后续复用接口。")}>优化篇章教学设计</button></section>
    </>;
    return <>
      <section className="atlas-drawer-section"><h3>篇章简介</h3><p>{chapter.description}</p></section>
      <section className="atlas-drawer-section"><h3>学习进度</h3><div className="atlas-drawer-progress-meta"><span>{lessons.length} 课 · {chapter.knowledgeEvidenceCount}/{nodes.length} 个学习点有学习记录</span><strong>{chapter.knowledgeProgress}%</strong></div><div className="atlas-drawer-progress"><i style={{ width: `${chapter.knowledgeProgress}%` }} /></div></section>
      <section className="atlas-drawer-section"><h3>课程覆盖</h3><div className="atlas-requirement-list">{lessons.map((lesson) => { const displayNumber = lessonDisplayNumberById.get(lesson.id) ?? 1; return <div className="atlas-requirement" key={lesson.id}><span className="atlas-requirement-icon ready">{displayNumber}</span><span><strong>第 {displayNumber} 课</strong><small>{nodes.filter((node) => node.lessonId === lesson.id).length} 个学习点</small></span></div>; })}</div></section>
      <section className="atlas-drawer-section"><h3>主要学习点</h3><div className="atlas-tag-list">{nodes.slice(0, 12).map((node) => <span key={node.id}>{node.title}</span>)}</div></section>
      <section className="atlas-drawer-section"><h3>关联课件</h3><p>{chapterMaterialIds.size} 份课程级课件通过学习点覆盖关联到本篇章。</p></section>
      <section className="atlas-drawer-section"><h3>对应实践任务</h3><p>{chapter.assignmentSummary.assignmentCount} 项对应实践任务，可在实践任务视图查看聚合详情。</p></section>
    </>;
  }

  function chapterAssignmentFacet(chapter: CourseChapterProjection) {
    const projection = chapterAssignment!;
    const summary = chapter.assignmentSummary;
    const chapterNodes = courseSkillTreeNodes.filter((node) => node.chapterId === chapter.id);
    const assignmentCoveredKnowledgeCount = chapterNodes.filter((node) => node.assignmentContexts.length > 0).length;
    if (experience === "design") return <>
      <section className="atlas-drawer-section"><h3>章节实践设计</h3><div className="atlas-chapter-assignment-stats"><span><strong>{summary.assignmentCount}</strong>Assignments</span><span><strong>{projection.projectContributions.length}</strong>成果映射</span></div></section>
      <section className="atlas-drawer-section"><h3>覆盖与依赖</h3><p>{projection.assignments.length} 个实践任务覆盖本篇章学习点；可按任务查看直接依赖。</p><div className="atlas-assignment-switcher">{projection.assignments.map(({assignment}) => <div className="atlas-assignment-row" key={assignment.id}><strong>{assignment.title}</strong><small>{assignment.experience?.type ?? assignment.mode}</small></div>)}</div></section>
      <section className="atlas-drawer-section"><h3>Stage Outcome</h3><p>{summary.outcome}</p></section>
      <section className="atlas-drawer-section"><h3>实践任务覆盖范围</h3><p>已配置 {projection.assignments.length} 个实践任务，覆盖 {assignmentCoveredKnowledgeCount}/{chapterNodes.length} 个学习点。建议复核引用的输出是否足以支持下一篇章，无需创建展示用依赖。</p><button className="atlas-secondary" onClick={() => setDesignActionNotice("示例建议：补充引用输出的验收边界和复用说明。")}>AI 优化篇章实践任务</button></section>
    </>;
    return <>
      <section className="atlas-drawer-section"><h3>{chapter.title} · 实践任务</h3><div className="atlas-chapter-assignment-stats"><span><strong>{summary.assignmentCount}</strong>项实践任务</span><span><strong>{summary.completedCount}</strong>已完成</span><span><strong>{summary.inProgressCount}</strong>进行中</span><span><strong>{summary.notStartedCount}</strong>未开始</span></div><div className="atlas-drawer-progress-meta"><span>完成度</span><strong>{summary.progress}%</strong></div><div className="atlas-drawer-progress"><i style={{ width: `${summary.progress}%` }} /></div></section>
      <section className="atlas-drawer-section"><h3>篇章成果</h3><p>{summary.outcome}</p></section>
      <section className="atlas-drawer-section"><h3>本篇章实践任务</h3><div className="atlas-assignment-switcher">{projection.assignments.map(({ assignment, context }, index) => <div className="atlas-assignment-row" key={assignment.id}><span>{String(index + 1).padStart(2, "0")}</span><strong>{assignment.title}</strong><small>{assignmentStatusLabel[context.state?.status ?? "not-started"]}</small></div>)}</div></section>
      <section className="atlas-drawer-section"><h3>综合项目贡献</h3>{projection.projectContributions.length ? <div className="atlas-requirement-list">{projection.projectContributions.map((item) => <div className="atlas-requirement" key={item}><span className="atlas-requirement-icon ready"><Check size={13} /></span><span>{item}</span></div>)}</div> : <p>本篇章实践任务输出将汇入篇章成果。</p>}</section>
    </>;
  }

  function atomicKnowledgeFacet(node: CourseSkillTreeNode) {
    const hasMaterialCoverage = assetAudit?.materials.coveredKnowledgeNodeIds.includes(node.id) ?? false;
    const hasAssignmentCoverage = assetAudit?.assignments.coveredKnowledgeNodeIds.includes(node.id) ?? false;
    const reference = draftState?.pointReferences?.[node.id];
    const copy = draftState?.addedKnowledgeCandidates.find(c => c.id === node.id && c.copiedFrom);
    if (experience === "design") return <>
      {coursePreviewEnabled && designEnabled && draftState && (reference || copy)
        ? <PlatformPointBody node={node.id} course={draftState.courseId} key={JSON.stringify([node.id,reference,copy?.description,readingRequirement(draftState,node.id)])}
            reference={reference} body={copy?.description ?? ""} disabled={pendingSave}
            reading={copy ? readingRequirement(draftState,node.id) : null}
            save={(text,id,upgrade,seconds,paths) => savePointBody(node.id,text,id,upgrade,seconds,paths)}/>
        : <section className="atlas-drawer-section"><h3>学习点信息</h3><p><strong>{node.id}</strong> · {node.knowledge.type} · {node.knowledge.scope}</p><p>{node.description}</p></section>}
      <section className="atlas-drawer-section"><h3>所属 章节</h3><label className="course-authoring-field"><span>移动到篇章</span><select value={node.chapterId} onChange={(event)=>updateAuthoringDraft((state)=>moveCourseKnowledge(state,node.id,event.target.value))}>{runtime!.chapters.map((chapter)=><option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}</select></label><div className="atlas-requirement-list">{node.curriculumContexts.map((context) => <div className="atlas-requirement" key={context.id}><span className="atlas-requirement-icon ready">{context.lessonOrder}</span><span>{courseChapters.find((chapter) => chapter.id === context.chapterId)?.title}<small>{context.role} · order {context.order}</small></span></div>)}</div></section>
      <section className="atlas-drawer-section"><h3>前置 / 后继</h3><p>{courseSkillTreeEdges.filter((edge) => edge.target === node.id).length} 前置 · {courseSkillTreeEdges.filter((edge) => edge.source === node.id).length} 后继</p></section>
      <section className="atlas-drawer-section"><h3>材料与实践任务关联</h3><p>{node.materialContexts.length} 材料映射 · {node.assignmentContexts.length} 实践任务映射</p></section>
      <MicroAuthoringEditor issuedOnly={!!copy} versioned={coursePreviewEnabled} paths={draftState?.microPaths ?? []} courseId={runtime!.course.id} knowledgeId={node.id} onPathsChange={(paths) => updateAuthoringDraft((state) => coursePreviewEnabled ? editCourseMicro(state,node.id,paths) : ({ ...state, microPaths: paths, microPathsEdited: true }))} />
      <DraftMicroPreview paths={draftState?.microPaths ?? []} knowledgeId={node.id} />
      <AssignmentAuthoringEditor key={node.id} dependencies={runtime!.assignmentDependencies} openTask={coursePreviewEnabled ? id=>setTaskDialog({courseId,node:node.id,id}) : undefined} assignments={draftState?.assignments ?? runtime!.assignments} coverages={draftState?.assignmentCoverages ?? runtime!.assignmentCoverages} courseId={runtime!.course.id} knowledgeId={node.id} onChange={(assignments, assignmentCoverages) => updateAuthoringDraft((state) => ({ ...state, assignments, assignmentCoverages }))} />
      <section className="atlas-drawer-section"><h3>结构与学习资产</h3><div className="atlas-drawer-info-card"><Check size={15} /><span>课程路线结构有效</span></div><p>材料 {hasMaterialCoverage ? "已映射" : "待补充"} · 实践任务 {hasAssignmentCoverage ? "已映射" : "待补充"}</p></section>
      <section className="atlas-drawer-section"><h3>课程覆盖操作</h3><p>移除只影响本课程覆盖，不会删除全局学习点。</p><button className="atlas-secondary danger" onClick={removeSelectedKnowledge}><Trash2 size={14}/>从课程移除</button></section>
    </>;
    return null;
  }

  const drawerTitle = selectedChapter ? `${selectedChapter.title}${detailFacet === "assignment" ? " · 实践任务" : ""}` : selectedNode ? `${selectedNode.title}${detailFacet === "assignment" && assignmentProjection?.kind === "group" ? " · 实践任务" : assignmentProjection?.kind === "detail" ? assignmentProjection.context.assignment.title : ""}` : selectedKnowledge?.title ?? "";
  const drawerStatus = selectedKnowledge && detailFacet === "knowledge" && !designEnabled ? knowledgeStateLabel[learnerKnowledge.find(record => record.nodeId === selectedKnowledge.id)?.status ?? "explore"] : selectedChapter ? detailFacet === "assignment" ? `${selectedChapter.assignmentSummary.progress}%` : selectedChapter.assignmentSummary.progress >= 100 ? "阶段已完成" : selectedChapter.assignmentSummary.progress ? "当前学习" : "已包含" : selectedNode ? detailFacet === "knowledge" ? knowledgeStatusLabel[selectedNode.status] : assignmentProjection?.kind === "detail" ? assignmentStatusLabel[assignmentProjection.context.state?.status ?? "not-started"] : `${selectedNode.assignmentCount} 项` : "";
  const selectedLearningPath = selectedKnowledge ? applicationServices.microLearningRepository.getPath(selectedKnowledge.id, { courseId, mode: 'learn' }) : null;
  const teacherCreatorPreview=authoringRoute&&new URLSearchParams(window.location.search).get("creator")==="teacher";
  const overviewReturnTarget = teacherCreatorPreview?`/teaching/create?courseId=${encodeURIComponent(courseId)}`:authoringRoute ? "/teaching" : "/courses";

  if (!runtime || !graphData || invalidChapter) {
    return <main className="atlas-graph-page"><PlanningNavigationGuard control={routeControl}/><section className="atlas-empty-state"><h1>{invalidChapter ? "篇章不存在" : "课程不存在"}</h1><p>{invalidChapter ? `课程 “${courseId}” 中没有篇章 “${routeChapterId}”。` : `没有找到课程 “${courseId}”。`}</p><button className="atlas-primary" onClick={() => navigate(invalidChapter ? `/courses/${courseId}` : "/courses")}>返回课程</button></section></main>;
  }

  return (
    <main className="atlas-graph-page" data-experience={experience} data-presentation={presentation}>
      <PlanningNavigationGuard control={routeControl}/>
      <header className="atlas-skill-course-island">
        <div className="atlas-skill-header-left"><button onClick={() => view === "overview" ? navigate(overviewReturnTarget) : changeView("overview")} aria-label={teacherCreatorPreview?"返回课程创建":authoringRoute ? "返回教学管理" : "返回课程中心"}><ArrowLeft size={18} /></button><span className="atlas-skill-divider" /><div className="atlas-skill-title"><span>{runtime.course.title}</span><strong>{view === "overview" ? "课程篇章总览" : view === "focused" ? "聚焦篇章" : `完整课程 · ${mode === "knowledge" ? "学习点" : "实践任务"}`}</strong>{view === "focused" && presentation === "graph" ? <small>/ {courseChapters.find((item) => item.id === focusedChapterId)?.title}</small> : null}</div>{personalDraftPreview && runtime.course.creationBriefMessageId ? <button className="atlas-skill-focus" onClick={() => window.location.assign(`/courses/create?briefId=${encodeURIComponent(runtime.course.creationBriefMessageId!)}`)}>返回课程创建</button> : teacherCreatorPreview?<button className="atlas-skill-focus" onClick={()=>window.location.assign(overviewReturnTarget)}>返回课程创建</button>:null}</div>
        <div className="atlas-skill-header-center">{canEdit && presentation === "graph" ? <ExperienceModeToggle value={experience} onChange={setExperience} /> : null}</div>
        <div className="atlas-skill-header-actions">{view !== "full" ? <button className="atlas-skill-focus" onClick={() => changeView("full")}>展开全部篇章 <ArrowRight size={12} /></button> : <button className="atlas-skill-focus" onClick={() => changeView("overview")}>折叠为篇章总览 <X size={12} /></button>}</div>
      </header>

      {personalDraftPreview ? <section className="creator-warning"><strong>课程草稿预览</strong><p>可以浏览课程结构和内容预览；完成创建前不会记录学习进度、开始小练习或提交实践任务。请使用顶部“返回课程创建”继续编辑。</p></section> : null}
      {runtime.course.courseType === "personal" && assetAudit?.actionability.noExecutableActivities ? <section className="creator-warning"><strong>课程结构已经创建，但当前没有可执行学习活动</strong><p>课程包含 {assetAudit.knowledgeCount} 个学习内容；小练习、学习资料和实践任务目前均为 0。浏览课程不会自动改变学习状态。</p>{assetAudit.practice.assignmentCoverageGap ? <p><strong>实践覆盖不足：</strong>你的创建计划强调实践，但目前没有覆盖这些学习内容的实践任务。</p> : null}</section> : runtime.course.courseType === "personal" && assetAudit?.practice.assignmentCoverageGap ? <section className="creator-warning"><strong>实践覆盖仍有缺口</strong><p>{assetAudit.assignments.missingKnowledgeCount} 个学习内容尚无实践任务；课程结构有效，但实践目标尚未完全可执行。</p></section> : null}

      {referenceReview && referenceReview.next.courseId===courseId && <PlatformReferenceReview proposal={referenceReview}
        close={()=>setReferenceReview(undefined)}
        accept={()=>{
          try{const next=acceptPlatformReferences(referenceReview,runtime);updateAuthoringDraft(()=>next);}
          catch(error){setDesignActionNotice((error as Error).message);}
          setReferenceReview(undefined);
        }}/>}
      {designEnabled && taskDialog && taskDialog.courseId===courseId && draftState && <AssignmentAuthoringEditor
        key={taskDialog.id ?? "new-task"} courseId={courseId} knowledgeId={taskDialog.node}
        focus={runtime.assignments.find(a=>a.id===taskDialog.id)}
        assignments={runtime.assignments} coverages={runtime.assignmentCoverages} onChange={saveTask}
        dialog={{allowCriterion:true,field:taskDialog.field,close:()=>setTaskDialog(undefined),
          nodeTitle:courseSkillTreeNodes.find(n=>n.id===taskDialog.node)?.title,
          allowPracticeOnly:coursePreviewEnabled}} />}
      {classPublish && <PublishPanel editTask={coursePreviewEnabled ? item=>{
        setClassPublish(false);
        const point=courseSkillTreeNodes.find(n=>n.id===item.node);
        if(point)selectKnowledge(point);
        if(!point || item.field==="knowledge") {
          setDesignActionNotice("请在目标学习点的实践中关联已有任务。");
          return;
        }
        setTaskDialog({courseId,node:item.node,id:item.id,field:item.field});
      } : undefined} pendingDraft={pendingSave} courseId={courseId} close={()=>setClassPublish(false)}/>}
      {designEnabled && presentation === "graph" ? <div className={`course-authoring-toolbar glass-v2 ${drawerOpen ? "drawer-open" : ""}`}>{saveStatus==="failed" && <button onClick={()=>draftRef.current && void persistDraft(draftRef.current)}>重试保存</button>}<button disabled={draftLoading || pendingSave} onClick={prepareClassPublish}>发布到班级</button><button disabled={draftLoading} onClick={createChapter} title="新建篇章" aria-label="新建篇章"><Plus size={14}/>新建篇章</button><button ref={knowledgeTriggerRef} disabled={draftLoading} onClick={()=>setKnowledgePickerOpen(true)} title="添加学习点" aria-label="添加学习点"><Plus size={14}/>添加学习点</button><button disabled={draftLoading} onClick={createCandidate} title="草稿学习点"><Sparkles size={14}/>草稿学习点</button><span/><button disabled={!historyStatus.canUndo || draftLoading} onClick={undoDraft} title="Undo · Cmd/Ctrl + Z"><Undo2 size={14}/>Undo</button><button disabled={!historyStatus.canRedo || draftLoading} onClick={redoDraft} title="Redo · Cmd/Ctrl + Shift + Z"><Redo2 size={14}/>Redo</button><button disabled={draftLoading} onClick={()=>{if(Object.keys(draftState?.manualNodePositions??{}).length&&!window.confirm("自动整理会覆盖手动布局，继续吗？"))return;updateAuthoringDraft(clearManualNodePositions);window.setTimeout(()=>graphRef.current?.fit(),80);}} title="自动整理"><WandSparkles size={14}/>自动整理</button><button className="publish" disabled={draftLoading || pendingSave || !draftRevision} onClick={()=>setPublishCheckOpen(true)}>{draftLoading ? "读取草稿…" : saveStatus==="saving" ? "保存中…" : "发布检查"}</button></div>:null}
      <div className={`atlas-graph-stage ${drawerOpen ? "drawer-open" : ""}`}><CourseGraph ref={graphRef} graphData={graphData} view={view} focusedChapterId={focusedChapterId} mode={mode} selectedId={selectedFlowId} searchMatchId={searchMatch} designEnabled={designEnabled} manualPositions={draftState?.manualNodePositions} onKnowledgeDrop={(nodeId,chapterId,position)=>updateAuthoringDraft((state)=>setManualNodePosition(moveCourseKnowledge(state,nodeId,chapterId),nodeId,position))} onDependencyCreate={createDependency} onDependencySelect={setSelectedDependencyId} onChapterClick={selectChapter} onChapterDoubleClick={focusChapter} onKnowledgeClick={selectKnowledge} onAssignmentClick={selectKnowledge} /></div>
      {presentation === "graph" ? <><div className={`atlas-graph-meta ${drawerOpen ? "drawer-open" : ""}`}><div className={`atlas-graph-search glass-v2 ${searchExpanded ? "expanded" : ""}`}><button onClick={() => { setSearchExpanded((value) => !value); window.setTimeout(() => searchRef.current?.focus(), 0); }} aria-label="搜索课程树"><Search size={20} /></button><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") executeSearch(); }} placeholder="搜索篇章、学习点或实践任务…" /></div></div><div className={`atlas-graph-toolbar glass-v2 ${drawerOpen ? "drawer-open" : ""}`}><button onClick={() => graphRef.current?.zoomIn()} data-tip="放大" aria-label="放大"><Plus size={17} /></button><button onClick={() => graphRef.current?.zoomOut()} data-tip="缩小" aria-label="缩小"><Minus size={17} /></button><button onClick={() => graphRef.current?.fit()} data-tip="适配全图" aria-label="适配全图"><Maximize2 size={17} /></button><span /><button className={mode === "assignment" ? "active" : ""} onClick={switchMode} data-tip="切换学习点 / 实践任务" aria-label="切换学习点与实践任务"><Layers3 size={17} /></button><button onClick={() => setMaterialsOpen(true)} data-tip="查看全部关联课件" aria-label="查看关联课件"><BookOpen size={17} /></button><button disabled={!selectedAnchor} onClick={() => selectedFlowId && graphRef.current?.focus(selectedFlowId)} data-tip="定位当前节点" aria-label="定位当前节点"><Crosshair size={17} /></button><button onClick={() => changeView("overview")} data-tip="返回篇章总览" aria-label="返回篇章总览"><Network size={17} /></button></div><button className={`atlas-graph-legend glass-v2 ${legendCollapsed ? "collapsed" : ""}`} onClick={() => setLegendCollapsed((value) => !value)}><strong>学习状态 <span>{legendCollapsed ? "＋" : "－"}</span></strong><div><span><i className="done" /> 已掌握</span><span><i className="learning" /> 学习中</span><span><i className="available" /> 可学习</span><span><i className="locked" /> 未解锁</span><span><i className="sequence" /> 教学顺序补充</span></div></button><div className="atlas-graph-help glass-v2">拖动画布 · 滚轮缩放 · 单击卡片查看 · 双击篇章原位展开</div></> : null}

      {presentation !== "capability" && drawerVisible && selectedAnchor && (selectedChapter || selectedKnowledge) ? <aside className="atlas-detail-drawer open">
        <button className="atlas-panel-close" onClick={() => setDrawerVisible(false)} aria-label="关闭详情"><X size={17} /></button>
        <div className="atlas-drawer-head"><span>{experience === "design" ? selectedChapter ? `课程设计 · ${detailFacet === "knowledge" ? "知识结构" : "实践任务汇总"}` : `课程设计 · ${detailFacet === "knowledge" ? "学习点" : "实践任务"}` : selectedChapter ? `课程篇章 · ${detailFacet === "knowledge" ? "学习内容" : "实践任务汇总"}` : `学习点 · ${detailFacet === "knowledge" ? "学习详情" : "实践任务详情"}`}</span><h2>{drawerTitle}</h2><div><i className="atlas-pill">{selectedChapter ? `${selectedChapter.lessonCount} 课` : selectedNode ? `第 ${selectedNode.lesson} 课` : "补充能力"}</i><i className="atlas-pill success">{drawerStatus}</i></div></div>
        {detailFacet === "knowledge" ? <div className="atlas-drawer-tabs"><button className={drawerTab === "detail" ? "active" : ""} onClick={() => setDrawerTab("detail")}>节点详情</button><button className={drawerTab === "materials" ? "active" : ""} onClick={() => setDrawerTab("materials")}>关联课件</button></div> : null}
        <div className="atlas-drawer-body">{detailFacet === "knowledge" && drawerTab === "materials" ? relatedMaterialsPanel() : selectedChapter ? detailFacet === "knowledge" ? chapterKnowledgeFacet(selectedChapter) : chapterAssignmentFacet(selectedChapter) : assistantDetailNode ? <KnowledgeNodeDetail routeSteps={routeControl.view?.activeVersion?.snapshot.executionSteps} assistantIdentity={session ? {userRole:session.role,capabilities:session.capabilities} : undefined} routeVersionId={routeControl.view?.activeVersion?.id} key={`${assistantDetailNode.id}:${detailEdgeId ?? ""}:${detailActionId??""}`} initialActionId={detailActionId} initialEdgeId={detailEdgeId} node={assistantDetailNode} courseNode={selectedNode} runtime={runtime} graph={baseKnowledgeGraph} knowledge={learnerKnowledge} relations={detailRelations} context="skill-tree" actions={actionControl} learningPath={selectedLearningPath ? { id: selectedLearningPath.id, title: selectedLearningPath.title } : undefined} onSelect={id => selectAnchor({kind:"knowledge",id})}/> : selectedNode ? detailFacet === "knowledge" ? atomicKnowledgeFacet(selectedNode) : assignmentProjection?.kind === "empty" ? emptyAssignmentFacet(selectedNode) : assignmentProjection?.kind === "group" ? assignmentGroup(selectedNode) : assignmentProjection?.kind === "detail" ? assignmentDetail(assignmentProjection.context.assignment, assignmentProjection.context, selectedNode, assignmentProjection.canReturnToGroup) : null : null}</div>
        {(selectedChapter || designEnabled || detailFacet === "assignment") ? <div className="atlas-drawer-actions"><button className="atlas-secondary" onClick={() => selectedFlowId && graphRef.current?.focus(selectedFlowId)}><Target size={15} />定位节点</button>{selectedNode && detailFacet === "knowledge" && !designEnabled && !personalDraftPreview && selectedMicroLesson ? <button className="atlas-secondary" disabled={selectedNode.status === "locked"} onClick={() => launchMicroLearning(selectedNode.id)}><Sparkles size={14}/>小练习</button> : null}{detailFacet === "knowledge" && drawerTab === "materials" ? designEnabled && selectedNode ? <><button className="atlas-secondary" disabled={generatingMaterial} onClick={() => void generateMaterialForSelected()}><Sparkles size={14}/>{generatingMaterial ? "正在生成课件…" : "AI 生成课件"}</button><button className="atlas-primary" onClick={() => setMaterialPickerOpen(true)}>＋ 选择关联课件</button></> : null : selectedChapter ? <button className="atlas-primary" onClick={() => focusChapter(selectedChapter)}>原位展开篇章</button> : selectedNode && detailFacet === "knowledge" && drawerMaterialItems.length === 1 ? personalDraftPreview ? <span>资料仅供预览</span> : <button className="atlas-primary" onClick={() => void launchMaterialLearning(selectedNode.id,drawerMaterialItems[0].material.id)}><FileText size={15} />查看课件详情</button> : selectedNode && detailFacet === "knowledge" && drawerMaterialItems.length > 1 ? <button className="atlas-primary" onClick={() => setDrawerTab("materials")}><FileText size={15} />{designEnabled ? "管理关联课件" : "查看关联课件"}</button> : selectedNode && detailFacet === "knowledge" && !drawerMaterialItems.length && designEnabled ? <button className="atlas-primary" onClick={() => {setDrawerTab("materials");setMaterialPickerOpen(true);}}>＋ 选择关联课件</button> : assignmentProjection?.kind === "detail" && !personalDraftPreview ? <button title={assignmentEligibility?.reason ?? undefined} disabled={session ? !assignmentEligibility?.canStart && !assignmentEligibility?.viewOnly : selectedNode?.status === "locked"} className="atlas-primary" onClick={() => navigate(`/courses/${runtime.course.id}/assignments/${assignmentProjection.context.assignment.id}`, { state: { returnTo: `${location.pathname}${location.search}` } })}><Settings2 size={15} />{experience === "design" ? "预览实践任务" : assignmentEligibility?.cta ?? "查看实践任务"}</button> : null}</div>: null}
      </aside> : null}

      {materialPickerOpen && selectedNode && designEnabled ? (
        <div
          className="atlas-material-picker-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeMaterials();
          }}
        >
          <section
            className="atlas-material-picker glass-v2"
            role="dialog"
            aria-modal="true"
            aria-label="选择关联课件"
          >
            <header>
              <div>
                <span className="atlas-kicker">MATERIAL AUTHORING</span>
                <h2>选择关联课件</h2>
                <p>为 {selectedNode.title} 关联当前课程中的课件。</p>
              </div>
              <button onClick={() => closeMaterials()} aria-label="关闭课件选择器">
                <X size={17} />
              </button>
            </header>
            {draftState && articleEdit?.node === selectedNode.id ? (
              <ArticleDraftForm
                key={articleEdit.id ?? selectedNode.id}
                runtime={runtime}
                draft={draftState}
                nodeId={selectedNode.id}
                materialId={articleEdit.id}
                cancel={() => editArticle(undefined)}
                commit={(next) => {
                  const ok = updateAuthoringDraft(() => next);
                  if (ok) editArticle(undefined);
                  return ok;
                }}
              />
            ) : (
              <>
                <div className="atlas-material-picker-list">
                  {orderedMaterials.length ? (
                    orderedMaterials.map((material) => {
                      const linked = runtime.materialKnowledgeCoverages.some(
                        (coverage) => coverage.nodeId === selectedNode.id && coverage.materialId === material.id,
                      );
                      return (
                        <Fragment key={material.id}>
                          <button disabled={linked} onClick={() => linkMaterialToSelected(material.id)}>
                            <FileText size={18} />
                            <span>
                              <strong>{material.title}</strong>
                              <small>
                                {material.type.toUpperCase()} · 课程材料 · {material.duration ?? "自定进度"}
                              </small>
                            </span>
                            <i>{linked ? "已关联" : "关联"}</i>
                          </button>
                          {material.type === "article" &&
                            draftState?.generatedMaterials.some((m) => m.id === material.id) &&
                            !effectiveBaseRuntime?.materials.some((m) => m.id === material.id) && (
                              <button
                                type="button"
                                onClick={() => editArticle({ node: selectedNode.id, id: material.id })}
                              >
                                替换版本 · v{draftState.materialVersions?.[material.id] ?? 1}
                              </button>
                            )}
                        </Fragment>
                      );
                    })
                  ) : (
                    <div className="atlas-related-material-empty">
                      <FileText size={22} />
                      <strong>暂无课程材料</strong>
                      <span>可以新建文章并关联当前学习点。</span>
                    </div>
                  )}
                </div>
                <footer>
                  <button className="atlas-secondary" onClick={() => editArticle({ node: selectedNode.id })}>
                    <FileText size={14} />
                    添加文章材料
                  </button>
                  <button
                    className="atlas-secondary"
                    disabled={generatingMaterial}
                    onClick={() => void generateMaterialForSelected()}
                  >
                    <Sparkles size={14} />
                    {generatingMaterial ? "正在分析学习点…" : "AI 生成课件"}
                  </button>
                  <button className="atlas-primary" onClick={() => closeMaterials()}>
                    完成
                  </button>
                </footer>
              </>
            )}
          </section>
        </div>
      ) : null}{" "}

      {knowledgePickerOpen&&designEnabled?<div className="atlas-material-picker-backdrop" onMouseDown={(event)=>{if(event.target===event.currentTarget)setKnowledgePickerOpen(false);}}><section className="atlas-material-picker glass-v2" role="dialog" aria-modal="true" aria-label="添加已有学习点" onKeyDown={(event)=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();setKnowledgePickerOpen(false);}}}><header><div><span className="atlas-kicker">GLOBAL KNOWLEDGE</span><h2>添加已有学习点</h2><p>创建课程覆盖，不修改全局学习点。</p></div><button onClick={()=>setKnowledgePickerOpen(false)} aria-label="关闭学习点选择器"><X size={17}/></button></header><label className="course-authoring-search"><Search size={15}/><input autoFocus value={knowledgeQuery} onChange={(event)=>setKnowledgeQuery(event.target.value)} placeholder="搜索标题、描述或 ID…"/></label><div className="atlas-material-picker-list">{availableKnowledge.length?availableKnowledge.map((node)=><button key={node.id} onClick={()=>addExistingNode(node.id)}><Plus size={18}/><span><strong>{node.title}</strong><small>{node.id} · {node.scope} · {node.description}</small></span><i>加入课程</i></button>):<div className="atlas-related-material-empty"><Search size={22}/><strong>没有可添加的学习点</strong><span>已覆盖节点不会重复出现。</span></div>}</div><footer><button className="atlas-primary" onClick={createCandidate}><Sparkles size={14}/>新建课程草稿学习点</button></footer></section></div>:null}

      {publishCheckOpen&&validation?<div className="atlas-material-picker-backdrop"><section className="atlas-material-picker course-publish-check glass-v2" role="dialog" aria-modal="true" aria-label="发布检查"><header><div><span className="atlas-kicker">PUBLICATION CHECK</span><h2>发布检查</h2><p>按当前课程及已编辑的草稿检查发布条件。</p></div><button onClick={()=>{confirmCopies("");setPublishCheckOpen(false);}} aria-label="关闭发布检查"><X size={17}/></button></header><div className="course-publish-summary"><span><Check size={14}/>{validation.summary.chapterCount} 个篇章</span><span><Check size={14}/>{validation.summary.knowledgeCount} 个学习点</span><span><Check size={14}/>{validation.summary.assignmentCoveredCount} 个学习点有实践任务</span><span><Check size={14}/>{validation.summary.materialCoveredCount} 个学习点有课件</span><span><Check size={14}/>依赖图{validation.summary.dagValid?"无循环":"存在循环"}</span></div>{validation.fatal.length?<section className="course-publish-issues fatal"><strong>必须修复</strong>{validation.fatal.map((issue)=><p key={`${issue.code}:${issue.message}`}>× {issue.message}</p>)}</section>:<section className="course-publish-issues success"><strong>结构校验通过</strong><p>未发现阻止发布的无效引用或循环依赖。</p></section>}{validation.warnings.length?<section className="course-publish-issues warning"><strong>发布警告</strong>{validation.warnings.map((issue)=><p key={`${issue.code}:${issue.message}`}>⚠ {issue.message}</p>)}</section>:null}<CourseReadinessPanel key={draftRevision} courseId={runtime.course.id} draft onReview={setReadinessDigest}/>
        {publicCopies.length>0 && <section className="course-publish-issues warning">
          <strong>以下副本将创建新的公开学习点</strong>
          {publicCopies.map(c=><details key={c.id}><summary>{c.title}</summary><p>{draftState?.learningNotes?.[c.id]??c.description}</p></details>)}
          <label><input type="checkbox" disabled={!readinessDigest} checked={copiesConfirmed}
            onChange={event=>confirmCopies(event.target.checked?readinessDigest:"")}/>确认公开以上内容。历史版本与原有学习记录仍保留在原范围内。</label>
        </section>}
        <footer><button className="atlas-secondary" onClick={()=>{confirmCopies("");setPublishCheckOpen(false);}}>返回修改</button><button className="atlas-primary" disabled={pendingSave || validation.fatal.length>0 || !readinessDigest || (publicCopies.length>0 && !copiesConfirmed)} onClick={publishCourse}>{validation.warnings.length?"仍然发布":"发布课程"}</button></footer></section></div>:null}

      {materialsOpen ? <aside className="atlas-detail-drawer atlas-materials-drawer open"><button className="atlas-panel-close" onClick={() => setMaterialsOpen(false)} aria-label="关闭课件列表"><X size={17} /></button><div className="atlas-drawer-head"><span>课程资料</span><h2>全部关联课件</h2><div><i className="atlas-pill">{orderedMaterials.length} 份课件</i><i className="atlas-pill">课程级</i></div></div><div className="atlas-drawer-body"><p>课件、学习点与实践任务通过覆盖数据动态关联。</p>{orderedMaterials.map((material) => <button className="atlas-material-card" key={material.id} onClick={() => navigate(materialLink(material.id, null))}><div><span>{material.type.toUpperCase()} · {material.segments.length} 个内容段</span><strong>{material.title}</strong><p>{material.description}</p></div><div className="atlas-course-meta"><span>{material.duration ?? "自定进度"}</span></div></button>)}</div>{orderedMaterials.length ? <div className="atlas-drawer-actions"><button className="atlas-primary" onClick={() => { const recent = Object.values(userCourseState?.materialStates ?? {}).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.materialId; const material = orderedMaterials.find((item) => item.id === recent) ?? orderedMaterials[0]; navigate(materialLink(material.id, null)); }}>{session?"打开最近课件":"打开课件"} <ArrowRight size={15} /></button></div> : null}</aside> : null}
      {selectedDependencyId && designEnabled && presentation === "graph" ? <div className="course-authoring-edge-action glass-v2"><span>已选择依赖</span><code>{selectedDependencyId}</code><button onClick={deleteSelectedDependency}><Trash2 size={13}/>删除依赖</button><button onClick={()=>setSelectedDependencyId(null)} aria-label="取消选择依赖"><X size={13}/></button></div>:null}
      {presentation !== "capability" && !assistantDetailNode && assistantContext ? session ? designEnabled && presentation === "graph" ? <CourseDesignAssistant context={assistantContext} shellContext={{workspace:"courses",experienceMode:"design",presentation:"skill-tree",userRole:session.role,capabilities:session.capabilities,courseId:runtime.course.id,chapterId:selectedChapter?.id,knowledgeId:selectedNode?.id,...displayedPractice,selectedObject:selectedAnchor?.kind}} designEnabled provider={courseDesignAssistantProvider} drawerOpen={drawerOpen} onAction={handleAssistantAction} onApplyProposal={applyAssistantProposal}/> : <EduFlowAssistant context={{...coursePresentationContext({courseId:runtime.course.id,presentation,design:false,routeVersionId:routeControl.view?.activeVersion?.id,graph:drawerOpen?{chapterId:selectedChapter?.id,knowledgeId:selectedNode?.id,...displayedPractice,selectedObject:selectedAnchor?.kind}:{},path:drawerOpen?{knowledgeId:selectedKnowledge?.id,edgeId:detailRelations.find(edge=>edge.id===detailEdgeId)?.id}:{},capability:{}}),userRole:session.role,capabilities:session.capabilities}} contextLabel={drawerOpen ? assistantContext.label : runtime.course.title} drawerOpen={drawerOpen}/> : <EduFlowAssistant locked contextLabel={assistantContext.label} drawerOpen={drawerOpen}/> : null}
      {toast ? <div className="atlas-toast"><Sparkles size={16} />{view === "focused" ? "篇章已在宏观位置展开，其他篇章保持折叠" : "课程图已更新"}</div> : null}
      {designActionNotice ? <div className="atlas-toast" role="status"><Sparkles size={16} />{designActionNotice}</div> : null}
    </main>
  );
}
