import { practiceOutcomeStatus } from "../../src/shared/learning/assignmentCompletion.js";
import {selectedSubmission} from "../../src/shared/learning/submissionHistory.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {chapterNumbersByAssignment} from "../../src/shared/learning/records.js";
import type {PracticeSubmissionContent,PracticeSubmissionStatus,MyPracticeSubmission as PracticeSubmissionItem} from "../../src/shared/learning/practiceSubmission.js";
import {selectedPlatformEditions} from "./platformEdition.js";
import {effectivePracticeStates} from "./platformPractice.js";
import {issuedPositions} from "../../src/features/course/classroom/coursePlacements.js";
import {createServerSupabase} from "./supabase.js";
import {planCPreview} from "./planCPreview.js";
import {ownerAttemptLocations} from "./attemptLocations.js";
export {chapterNumbersByAssignment};
export type {PracticeSubmissionContent,PracticeSubmissionStatus,PracticeSubmissionItem};
import { allRows, dataOrThrow } from "./query.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
export function practiceSubmissionStatus(status: string): PracticeSubmissionStatus | null {
  if (status === "unverified" || status==="completed") return status;
  if (status === "started") return "draft";
  if (status === "submitted") return "submitted";
  if (status === "needs_revision") return "needs_revision";
  if (status === "accepted") return "accepted";
  return null;
}

export function latestAttemptNumbers(attempts: readonly Row[]) {
  return new Map([...latestAttempts(attempts).values()].map(a=>[`${a.course_id}:${a.assignment_id}`,Number(a.attempt_number)]));
}
function latestAttempts(attempts:readonly Row[]) {
  const groups=new Map<string,Row[]>();
  for(const row of attempts){
    if(!Number.isInteger(Number(row.attempt_number)) || Number(row.attempt_number)<1)continue;
    const key=JSON.stringify([row.course_id,row.assignment_id]);
    const group=groups.get(key)??[];
    group.push(row);groups.set(key,group);
  }
  const result=new Map<string,Row>();
  for(const [id,group] of groups){
    group.sort((a,b)=>Number(b.attempt_number)-Number(a.attempt_number));
    const current=selectedSubmission(group,row=>text(row,"id"),row=>row.withdrawn_at!=null);
    if(current)result.set(id,current);
  }
  return result;
}

function firstLineSummary(value: string): string | undefined {
  return value.split(/\r?\n/).map(line => line.trim()).find(Boolean)?.slice(0, 80);
}

const SUMMARY_FIELDS = ["title", "summary", "task", "answer", "text", "content"] as const;

/**
 * A submission's answer may itself be serialized JSON. When the whole text is a JSON object or
 * array, its first meaningful top-level string field is a better summary than the raw payload.
 */
function jsonSummary(value: string): { isJson: true; text?: string } | { isJson: false } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return { isJson: false };
  }
  if (!parsed || typeof parsed !== "object") return { isJson: false };
  if (Array.isArray(parsed)) return { isJson: true };
  const record = parsed as Row;
  for (const key of SUMMARY_FIELDS) {
    const field = record[key];
    if (typeof field !== "string") continue;
    const summary = firstLineSummary(field);
    if (summary) return { isJson: true, text: summary };
  }
  return { isJson: true };
}

function linkDomainIn(value: string): string | undefined {
  const match = value.match(/https?:\/\/[^\s<>"'）)]+/i);
  if (!match) return undefined;
  try {
    return new URL(match[0]).hostname.replace(/^www\./i, "") || undefined;
  } catch {
    return undefined;
  }
}

/** Real Attempt payload -> a compact summary; never invents content for an empty submission. */
export function practiceSubmissionContent(value: unknown): PracticeSubmissionContent | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const response = value as Row;
  const kind = typeof response.kind === "string" && response.kind.trim() ? response.kind.trim() : "unknown";
  const attachmentCount = Array.isArray(response.attachmentSourceIds)
    ? response.attachmentSourceIds.filter(id => typeof id === "string").length
    : 0;
  const fileName = typeof response.fileName === "string" && response.fileName.trim()
    ? response.fileName.trim().slice(0, 120)
    : undefined;
  const rawText = typeof response.text === "string" ? response.text.trim() : "";
  const extracted = rawText ? jsonSummary(rawText) : undefined;
  const firstLine = extracted?.isJson ? extracted.text : firstLineSummary(rawText);
  const linkDomain = linkDomainIn(rawText);
  const content: PracticeSubmissionContent = { kind, attachmentCount };
  if (fileName) content.fileName = fileName;
  if (linkDomain) content.linkDomain = linkDomain;
  if (firstLine) content.text = firstLine;
  return content;
}

/**
 * Read-only, RLS-scoped list of the signed-in learner's practice submissions.
 * Only the caller's Assignment states are read; Course and Assignment titles are
 * joined through the same user client so private Courses stay private.
 */
export async function readMyPracticeSubmissions(client: SupabaseClient, userId: string): Promise<{ items: PracticeSubmissionItem[] }> {
  const raw = await allRows(client
    .from("user_assignment_states")
    .select("course_id,assignment_id,status,submitted_at,accepted_at,updated_at")
    .eq("user_id", userId)
    .in("status", ["started", "submitted", "needs_revision", "accepted","completed"])
    .order("updated_at", { ascending: false }), "Practice submission states") as Row[];
  const states=await effectivePracticeStates(client,userId,raw);
  if (!states.length) return { items: [] };

  const courseIds = [...new Set(states.map(state => text(state, "course_id")))];
  const assignmentIds = [...new Set(states.map(state => text(state, "assignment_id")))];
  const [attempts, coverages, coursesResult, assignmentsResult] = await Promise.all([
    allRows(client.from("learning_attempts").select("id,course_id,assignment_id,attempt_number,response,submitted_at,withdrawn_at").eq("user_id", userId).in("course_id", courseIds).in("assignment_id", assignmentIds).is("action_run_id",null).order("attempt_number", { ascending: false }).order("id"), "Practice submission attempts"),
    client.from("assignment_coverages").select("course_id,assignment_id,node_id").in("course_id", courseIds).in("assignment_id", assignmentIds),
    client.from("courses").select("id,title,lifecycle,course_type,class_scoped").in("id", courseIds),
    client.from("course_assignments").select("course_id,id,title,point_placement").in("course_id", courseIds).in("id", assignmentIds),
  ]);
  const latestAttempt = latestAttempts(attempts);
  const withdrawn=new Map<string,Row>();
  for(const row of attempts){
    const key=JSON.stringify([row.course_id,row.assignment_id]);
    if(row.withdrawn_at!=null&&!latestAttempt.has(key)&&!withdrawn.has(key))withdrawn.set(key,row);
  }
  const latestAttemptIds = [...latestAttempt.values()].map(attempt => text(attempt, "id"));
  const scores = new Map<string, number>();
  const reviews = new Map<string,Row>();
  if (latestAttemptIds.length) {
    const results = await allRows(client.from("performance_results").select("attempt_id,course_id,assignment_id,score,version,outcome,evaluated_at").eq("user_id",userId).in("attempt_id", latestAttemptIds).order("version", { ascending: false }), "Practice submission scores");
    const seen = new Set<string>();
    for (const result of results) {
      const attemptId = text(result, "attempt_id");
      if (seen.has(attemptId)) continue;
      seen.add(attemptId);
      reviews.set(attemptId,result);
      if (result.score == null) continue;
      const score = Number(result.score);
      if (Number.isFinite(score)) scores.set(attemptId, score);
    }
  }
  const assignmentCoverages = dataOrThrow(coverages.data as Row[] | null, coverages.error, "Practice submission coverage");
  const courses = dataOrThrow(coursesResult.data as Row[] | null, coursesResult.error, "Practice submission courses");
  const assignments = dataOrThrow(assignmentsResult.data as Row[] | null, assignmentsResult.error, "Practice submission assignments");
  const personal=new Set(courses.filter(c=>c.course_type==="personal").map(c=>String(c.id)));
  const published=courses.filter(c=>c.lifecycle==="published" && c.course_type==="standard" && !c.class_scoped);
  const editions=published.length?await selectedPlatformEditions(createServerSupabase(),userId,published.map(c=>String(c.id))):undefined;
  const positions=new Map([...editions??[]].flatMap(([id,e])=>planCPreview() && e.course_map?
    [[id,issuedPositions(e.course_map).byTask] as const]:[]));
  const historical=await ownerAttemptLocations(userId,attempts.filter(row=>{
    const key=JSON.stringify([row.course_id,row.assignment_id]);
    return row.id===(latestAttempt.get(key)?.id??withdrawn.get(key)?.id);
  }),editions);
  const placed=assignments.flatMap(a=>{
    const id=(a.point_placement as {nodeId?:string}|null)?.nodeId;
    return id?[id]:[];
  });
  let chapterNumbers = new Map<string, number>();
  if (!planCPreview() && (assignmentCoverages.length || placed.length)) {
    const nodeIds = [...new Set([...placed,...assignmentCoverages.map(coverage => text(coverage, "node_id"))])];
    const [curriculumCoverages, lessons, chapters] = await Promise.all([
      allRows(client.from("curriculum_coverages").select("id,course_id,node_id,lesson_id,role,display_order").in("course_id", courseIds).in("node_id", nodeIds), "Practice submission curriculum coverage"),
      allRows(client.from("curriculum_lessons").select("course_id,id,chapter_id,display_order").in("course_id", courseIds), "Practice submission lessons"),
      allRows(client.from("curriculum_chapters").select("course_id,id,display_order").in("course_id", courseIds), "Practice submission chapters"),
    ]);
    chapterNumbers = chapterNumbersByAssignment(assignmentCoverages, curriculumCoverages, lessons, chapters, assignments);
  }
  const courseTitle = new Map(courses.map(course => [text(course, "id"), text(course, "title")]));
  const assignmentTitle = new Map(assignments.map(a => [JSON.stringify([a.course_id,a.id]),text(a,"title")]));

  return {
    items: states.flatMap(state => {
      const courseId = text(state, "course_id");
      const assignmentId = text(state, "assignment_id");
      const key=JSON.stringify([courseId,assignmentId]);
      const edition=editions?.get(courseId);
      const task=edition?.content.course_assignments?.find(row=>row.course_id===courseId&&row.id===assignmentId);
      const attempt = latestAttempt.get(key);
      const attemptId = attempt ? text(attempt, "id") : undefined;
      // A replacement can be unstarted while the owner still has the old
      // receipt. Display that receipt's own result and time, never the new status.
      const receipt=personal.has(courseId) && !!attemptId;
      const review=receipt ? reviews.get(attemptId) : undefined;
      const outcome=review?.course_id===courseId && review.assignment_id===assignmentId ? review.outcome : undefined;
      const status = practiceSubmissionStatus(receipt ? (practiceOutcomeStatus(outcome) ?? "unverified")
        : withdrawn.has(key) && state.status==="not_started"?"unverified":text(state,"status"));
      if (!status) return [];
      const acceptedAt=receipt ? outcome==="passed"?review?.evaluated_at:null : state.accepted_at;
      const content = attempt ? practiceSubmissionContent(attempt.response) : undefined;
      const score = attemptId ? scores.get(attemptId) : undefined;
      const withdrawnAttemptId=withdrawn.get(key)?.id as string|undefined;
      const receiptId=attemptId??withdrawnAttemptId;
      const snapshot=receiptId?historical.get(receiptId):undefined;
      const chapterNumber = receiptId ? snapshot?.chapterNumber : chapterNumbers.get(courseId+":"+assignmentId);
      const original=receiptId?snapshot:!edition||!task?undefined:{
        title:text(task,"title"),courseTitle:text(edition.content.courses,"title"),revision:edition.revision,
        positions:positions.get(courseId)?.get(assignmentId),
      };
      const submittedAt = attempt?.submitted_at == null ? state.submitted_at : attempt.submitted_at;
      return [{
        courseId,
        assignmentId,
        ...(attemptId ? {attemptId} : {}),
        ...(withdrawnAttemptId?{withdrawnAttemptId}:{}),
        ...(original?.revision ? {courseRevision:original.revision} : {}),
        ...(original?.positions ? {positions:original.positions} : {}),
        courseTitle: original?.courseTitle ?? (edition || receiptId?"原课程名称待核对":courseTitle.get(courseId) ?? "课程"),
        assignmentTitle: original?.title ?? (edition || receiptId?"原任务名称待核对":assignmentTitle.get(key) ?? "实践任务"),
        status,
        attemptNumber: attempt ? Number(attempt.attempt_number) : null,
        updatedAt: String(receipt ? review?.evaluated_at??attempt?.submitted_at : state.updated_at??withdrawn.get(key)?.withdrawn_at),
        ...(submittedAt == null ? {} : { submittedAt: String(submittedAt) }),
        ...(acceptedAt == null ? {} : { acceptedAt:String(acceptedAt) }),
        ...(chapterNumber === undefined ? {} : { chapterNumber }),
        ...(score === undefined ? {} : { score }),
        ...(content === undefined ? {} : { content }),
      }];
    }),
  };
}
