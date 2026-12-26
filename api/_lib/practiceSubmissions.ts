import {selectedSubmission} from "../../src/shared/learning/submissionHistory.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {chapterNumbersByAssignment} from "../../src/shared/learning/records.js";
import type {PracticeSubmissionContent,PracticeSubmissionStatus,MyPracticeSubmission as PracticeSubmissionItem} from "../../src/shared/learning/practiceSubmission.js";
import {platformEditions} from "./platformEdition.js";
import {createServerSupabase} from "./supabase.js";
import {planCPreview} from "./planCPreview.js";
import {ownerAttemptLocations} from "./attemptLocations.js";
export {chapterNumbersByAssignment};
export type {PracticeSubmissionContent,PracticeSubmissionStatus,PracticeSubmissionItem};
import { allRows, dataOrThrow } from "./query.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
export function practiceSubmissionStatus(status: string): PracticeSubmissionStatus | null {
  if (status === "started") return "draft";
  if (status === "submitted") return "submitted";
  if (status === "needs_revision") return "needs_revision";
  if (status === "accepted") return "accepted";
  return null;
}

export function latestAttemptNumbers(attempts: readonly Row[]) {
  return new Map([...latestAttempts(attempts)].map(([id,attempt])=>[id,Number(attempt.attempt_number)]));
}
function latestAttempts(attempts:readonly Row[]) {
  const groups=new Map<string,Row[]>();
  for(const row of attempts){
    if(!Number.isInteger(Number(row.attempt_number)) || Number(row.attempt_number)<1)continue;
    const key=text(row,"course_id")+":"+text(row,"assignment_id");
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
  const states = await allRows(client
    .from("user_assignment_states")
    .select("course_id,assignment_id,status,submitted_at,accepted_at,updated_at")
    .eq("user_id", userId)
    .in("status", ["started", "submitted", "needs_revision", "accepted"])
    .order("updated_at", { ascending: false }), "Practice submission states") as Row[];
  if (!states.length) return { items: [] };

  const courseIds = [...new Set(states.map(state => text(state, "course_id")))];
  const assignmentIds = [...new Set(states.map(state => text(state, "assignment_id")))];
  const [attempts, coverages, coursesResult, assignmentsResult] = await Promise.all([
    allRows(client.from("learning_attempts").select("id,course_id,assignment_id,attempt_number,response,submitted_at").eq("user_id", userId).in("course_id", courseIds).in("assignment_id", assignmentIds).is("withdrawn_at", null).order("attempt_number", { ascending: false }), "Practice submission attempts"),
    client.from("assignment_coverages").select("course_id,assignment_id,node_id").in("course_id", courseIds).in("assignment_id", assignmentIds),
    client.from("courses").select("id,title,lifecycle,course_type,class_scoped").in("id", courseIds),
    client.from("course_assignments").select("course_id,id,title,point_placement").in("course_id", courseIds).in("id", assignmentIds),
  ]);
  const latestAttempt = latestAttempts(attempts);
  const latestAttemptIds = [...latestAttempt.values()].map(attempt => text(attempt, "id"));
  const scores = new Map<string, number>();
  if (latestAttemptIds.length) {
    const results = await allRows(client.from("performance_results").select("attempt_id,score,version").in("attempt_id", latestAttemptIds).order("version", { ascending: false }), "Practice submission scores");
    const seen = new Set<string>();
    for (const result of results) {
      const attemptId = text(result, "attempt_id");
      if (seen.has(attemptId)) continue;
      seen.add(attemptId);
      if (result.score == null) continue;
      const score = Number(result.score);
      if (Number.isFinite(score)) scores.set(attemptId, score);
    }
  }
  const assignmentCoverages = dataOrThrow(coverages.data as Row[] | null, coverages.error, "Practice submission coverage");
  const courses = dataOrThrow(coursesResult.data as Row[] | null, coursesResult.error, "Practice submission courses");
  const assignments = dataOrThrow(assignmentsResult.data as Row[] | null, assignmentsResult.error, "Practice submission assignments");
  const published=courses.filter(c=>c.lifecycle==="published" && c.course_type==="standard" && !c.class_scoped);
  const editions=planCPreview() && published.length?await platformEditions(createServerSupabase(),userId,published.map(c=>String(c.id))):undefined;
  const historical=await ownerAttemptLocations(userId,[...latestAttempt.values()],editions);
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
  const assignmentTitle = new Map(assignments.map(assignment => [`${text(assignment, "course_id")}:${text(assignment, "id")}`, text(assignment, "title")]));

  return {
    items: states.flatMap(state => {
      const courseId = text(state, "course_id");
      const assignmentId = text(state, "assignment_id");
      const status = practiceSubmissionStatus(text(state, "status"));
      if (!status) return [];
      const key = `${courseId}:${assignmentId}`;
      const attempt = latestAttempt.get(key);
      const attemptId = attempt ? text(attempt, "id") : undefined;
      const content = attempt ? practiceSubmissionContent(attempt.response) : undefined;
      const score = attemptId ? scores.get(attemptId) : undefined;
      const snapshot=attemptId?historical.get(attemptId):undefined;
      const chapterNumber = snapshot ? snapshot.chapterNumber : chapterNumbers.get(key);
      const submittedAt = attempt?.submitted_at == null ? state.submitted_at : attempt.submitted_at;
      return [{
        courseId,
        assignmentId,
        ...(attemptId ? {attemptId} : {}),
        ...(snapshot?.revision ? {courseRevision:snapshot.revision} : {}),
        ...(snapshot?.positions ? {positions:snapshot.positions} : {}),
        courseTitle: snapshot?.courseTitle ?? courseTitle.get(courseId) ?? courseId,
        assignmentTitle: snapshot?.title ?? assignmentTitle.get(key) ?? assignmentId,
        status,
        // A submitted/needs-revision/accepted state proves at least one submission even when legacy
        // rows predate learning_attempts; drafts keep null so no attempt is invented.
        attemptNumber: attempt ? Number(attempt.attempt_number) : status === "draft" ? null : 1,
        updatedAt: text(state, "updated_at"),
        ...(submittedAt == null ? {} : { submittedAt: String(submittedAt) }),
        ...(state.accepted_at == null ? {} : { acceptedAt: text(state, "accepted_at") }),
        ...(chapterNumber === undefined ? {} : { chapterNumber }),
        ...(score === undefined ? {} : { score }),
        ...(content === undefined ? {} : { content }),
      }];
    }),
  };
}
