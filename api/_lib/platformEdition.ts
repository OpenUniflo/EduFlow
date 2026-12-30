import type {SupabaseClient} from "@supabase/supabase-js";
import {orderedCourseMap,type ClassCourseMap} from "../../src/features/course/classroom/courseMap.js";
import {dataOrThrow} from "./query.js";
import {planCPreview} from "./planCPreview.js";
import {ApiError} from "./http.js";

type Row=Record<string,unknown>;
export type PlatformEdition = {
  course_id:string; revision:string; course_map:ClassCourseMap|null;
  content:Record<string,Row[]> & {courses:Row};
};

/** Only pass IDs from the reader-authorized catalog. Never send raw edition
 * content (including Micro interactions) to a browser or static catalog. */
export async function platformEditions(server:SupabaseClient,actor:string | undefined,ids:string[]) {
  if(!planCPreview()) return new Map<string,PlatformEdition>();
  return selectedPlatformEditions(server,actor,ids);
}

/** Review original terms for an authorized learner even when course
 * authoring is off. This server-only read never supplies a browser catalog. */
export async function selectedPlatformEditions(server:SupabaseClient,actor:string|undefined,ids:string[]){
  const editions=new Map<string,PlatformEdition>();
  for(let start=0;start<ids.length;start+=40) {
    const page=await server.rpc("platform_course_editions",{p_actor:actor??null,p_courses:ids.slice(start,start+40)});
    const rows=dataOrThrow(page.data as PlatformEdition[]|null,page.error,"Read platform editions");
    for(const row of rows??[]) {
      if(row.content.courses.id!==row.course_id || row.content.courses.revision!==row.revision)
        throw new ApiError(409,"edition_changed","课程版本不完整，请重新打开。");
      editions.set(row.course_id,row);
    }
  }
  return editions;
}

const text = (row: Row, key: string) => String(row[key]);
const optionalText = (row: Row, key: string) => row[key] == null ? undefined : String(row[key]);
const number = (row: Row, key: string) => Number(row[key]);
export const releaseTables=['course_curricula', 'curriculum_chapters', 'curriculum_lessons', 'curriculum_coverages', 'curriculum_sequences', 'course_assignments', 'assignment_coverages', 'assignment_dependencies', 'chapter_outcomes', 'assignment_outcome_compositions', 'final_projects', 'final_project_outcome_compositions', 'materials', 'material_segments', 'material_knowledge_coverages', 'course_target_knowledge'];
/** A remap and a published edition must carry exactly the same legacy identities. */
export function projectRetainedOutcomes(id:string, chapterOutcomeRows:Row[], finalProjectRows:Row[], finalProjectOutcomeRows:Row[]) {
  return {
    chapterOutcomes: chapterOutcomeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, chapterId: text(row, "chapter_id"), title: text(row, "title") })),
    finalProjects: finalProjectRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, title: text(row, "title"), description: text(row, "description") })),
    finalProjectOutcomeCompositions: finalProjectOutcomeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), finalProjectId: text(row, "final_project_id"), outcomeId: text(row, "outcome_id") })),
  };
}

export function projectCourseIdentity(courseRow:Row){
  const id=text(courseRow,"id");
  return { id, classScoped: courseRow.class_scoped === true, authorUserId: optionalText(courseRow,"author_user_id"), title: text(courseRow, "title"), subtitle: optionalText(courseRow, "subtitle"), description: text(courseRow, "description"), targetOutcome: optionalText(courseRow, "target_outcome"), accentColor: optionalText(courseRow, "accent_color"), generationStatus: text(courseRow, "generation_status"), lifecycle: text(courseRow, "lifecycle"), courseType: (optionalText(courseRow, "course_type") ?? "standard"), ownerUserId: optionalText(courseRow, "owner_user_id"), sourceCourseId: optionalText(courseRow, "source_course_id"), creationBriefMessageId: optionalText(courseRow, "creation_brief_message_id"), creatorMetadata: courseRow.creator_metadata ?? undefined, createdAt: optionalText(courseRow, "created_at"), updatedAt: optionalText(courseRow, "updated_at") };
}

export function projectPlatformCourse(courseRow:Row,queries:Row[][],editionMap?:ClassCourseMap|null,includeSettings=planCPreview()) {
  const [curriculumRows, chapterRows, lessonRows, coverageRows, sequenceRows, assignmentRows, assignmentCoverageRows, assignmentDependencyRows, chapterOutcomeRows, assignmentOutcomeRows, finalProjectRows, finalProjectOutcomeRows, materialRows, segmentRows, materialCoverageRows, targetKnowledgeRows] = queries;
    const id = text(courseRow, "id");
    const curriculumRow = curriculumRows.find((row) => text(row, "course_id") === id);
    if(!curriculumRow)return null;
    const materials = materialRows.filter((row) => text(row, "course_id") === id).map((row) => {
      const materialId = text(row, "id");
      const path = optionalText(row, "storage_path");
      const pageCount = row.page_count == null ? undefined : number(row, "page_count");
      return {
        id: materialId, courseId: id, order: number(row, "display_order"),
        title: text(row, "title"), description: optionalText(row, "description"), type: ["pptx", "docx"].includes(text(row, "material_type")) ? "document" : text(row, "material_type"),
        source: path && pageCount ? { kind: "pdf", pageCount } : undefined,
        duration: optionalText(row, "duration"),
        segments: segmentRows.filter((segment) => text(segment, "course_id") === id && text(segment, "material_id") === materialId).map((segment) => ({
          id: text(segment, "id"), order: number(segment, "display_order"), page: segment.page == null ? undefined : number(segment, "page"),
          title: optionalText(segment, "title"), section: optionalText(segment, "section"), content: segment.content ?? undefined
        }))
      };
    });
    return {
      course: projectCourseIdentity(courseRow),
      curriculum: { id: text(curriculumRow, "id"), courseId: id, generationMode: text(curriculumRow, "generation_mode"), requestedChapterCount: curriculumRow.requested_chapter_count == null ? undefined : number(curriculumRow, "requested_chapter_count"), sourceStructureId: optionalText(curriculumRow, "source_structure_id") },
      chapters: chapterRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, title: text(row, "title"), description: text(row, "description"), order: number(row, "display_order"), color: text(row, "color"), outcome: text(row, "outcome") })),
      lessons: lessonRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, chapterId: text(row, "chapter_id"), title: text(row, "title"), order: number(row, "display_order") })),
      curriculumCoverages: coverageRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, lessonId: text(row, "lesson_id"), nodeId: text(row, "node_id"), role: text(row, "role"), order: number(row, "display_order") })),
      curriculumSequences: sequenceRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, sourceLessonId: text(row, "source_lesson_id"), targetLessonId: text(row, "target_lesson_id") })),
      assignments: assignmentRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, order: number(row, "display_order"), title: text(row, "title"), description: text(row, "description"), requirements: row.requirements, expectedOutput: text(row, "expected_output"), acceptanceCriteria: row.acceptance_criteria, mode: text(row, "mode"),
        ...(includeSettings ? {completionCriterion:row.completion_criterion ?? undefined,pointPlacement:row.point_placement ?? undefined,
          outputContract:row.output_contract ?? undefined,classPractice:row.practice_settings ?? undefined} : {}),
        workflowTemplateId: optionalText(row, "workflow_template_id"), workflowInput: row.workflow_input ?? undefined, estimatedMinutes: row.estimated_minutes == null ? undefined : number(row, "estimated_minutes"), projectContribution: optionalText(row, "project_contribution"), experience: row.experience ?? undefined, routePresentation: row.route_presentation ?? undefined, inheritedOutputs: row.inherited_outputs ?? [], dependencyRationale: optionalText(row, "dependency_rationale") })),
      assignmentCoverages: assignmentCoverageRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), assignmentId: text(row, "assignment_id"), nodeId: text(row, "node_id"), role: text(row, "role"), required: Boolean(row.required) })),
      assignmentDependencies: assignmentDependencyRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), courseId: id, sourceAssignmentId: text(row, "source_assignment_id"), targetAssignmentId: text(row, "target_assignment_id"), strength: text(row, "strength") })),
      ...projectRetainedOutcomes(id,chapterOutcomeRows,finalProjectRows,finalProjectOutcomeRows),
      assignmentOutcomeCompositions: assignmentOutcomeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), assignmentId: text(row, "assignment_id"), outcomeId: text(row, "outcome_id") })),
      materials,
      materialKnowledgeCoverages: materialCoverageRows.filter((row) => text(row, "course_id") === id).map((row) => ({ id: text(row, "id"), materialId: text(row, "material_id"), segmentId: text(row, "segment_id"), nodeId: text(row, "node_id"), role: text(row, "role") })),
      targetKnowledge: targetKnowledgeRows.filter((row) => text(row, "course_id") === id).map((row) => ({ courseId: id, nodeId: text(row, "knowledge_id"), required: Boolean(row.required) })),
      ...(editionMap ? {editionMap:orderedCourseMap(editionMap)} : {}),
      revision: text(courseRow, "revision")
    };
}

/** Only pin after checking the live audience with this request's RLS client.
 * Service-only callers must already have verified the learner and publication. */
export async function learnerEdition(client:SupabaseClient,userId:string,courseId:string) {
  if(!planCPreview()) return;
  const result=await client.from("courses").select("id,lifecycle,course_type,class_scoped").eq("id",courseId).maybeSingle();
  const course=dataOrThrow(result.data,result.error,"Course edition audience");
  if(!course||course.lifecycle!=="published"||course.class_scoped||course.course_type!=="standard")return;
  const {createServerSupabase}=await import("./supabase.js");
  return (await platformEditions(createServerSupabase(),userId,[courseId])).get(courseId);
}
