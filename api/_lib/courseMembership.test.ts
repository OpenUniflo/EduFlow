import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { writeCourseMembership, requireCourseKnowledge, requirePublishedCourse } from "./courseMembership";

const server = vi.hoisted(() => vi.fn());
vi.mock("./supabase.js", () => ({ createServerSupabase: server }));

function client(input: { lifecycle?: string; classScoped?: boolean; covered?: boolean; active?: boolean } = {}) {
  let active = input.active;
  let recentLessonId: string | undefined;
  const command = vi.fn(async (args:Record<string, string>) => {
    const changed = active !== (args.p_operation !== "leave");
    active = args.p_operation !== "leave";
    if (args.p_lesson) recentLessonId = args.p_lesson;
    return { data: { activityVersion: "confirmed", userId:args.p_actor, courseId:args.p_course, revision:"r1", isActive:active, changed,
      recentLessonId, updatedAt:"2026-01-12T10:00:00.000Z", materialStates:{} }, error:null };
  });
  server.mockReturnValue({rpc:(name:string,args:Record<string,string>)=>{
    if(name==="platform_course_editions")return {data:[],error:null};
    expect(name).toBe("record_course_activity");
    return command(args);
  }});
  const fake = {
    from(table: string) {
      if (table !== "courses" && table !== "curriculum_coverages") throw Error("Unexpected direct table access");
      const row = table === "courses" ? (input.lifecycle ? { id: "course", revision:"r1", course_type:"standard",
        lifecycle: input.lifecycle, class_scoped: input.classScoped ?? false } : null) : (input.covered ? { id: "coverage" } : null);
      const chain = { eq: () => chain, limit: () => chain, maybeSingle: async () => ({ data: row, error: null }) };
      return { select: () => chain };
    }
  } as unknown as SupabaseClient;
  return { fake, command };
}

describe("Course membership server boundary", () => {
  it("accepts only published learner Courses", async () => {
    await expect(requirePublishedCourse(client({ lifecycle: "published" }).fake, "course")).resolves.toMatchObject({ id: "course" });
    await expect(requirePublishedCourse(client({ lifecycle: "draft" }).fake, "course")).rejects.toMatchObject({ status: 404 });
  });
  it("requires factual Course coverage before accepting a Knowledge context", async () => {
    await expect(requireCourseKnowledge(client({ lifecycle: "published", covered: true }).fake, "course", "knowledge")).resolves.toBeUndefined();
    await expect(requireCourseKnowledge(client({ lifecycle: "published", covered: false }).fake, "course", "knowledge")).rejects.toMatchObject({ status: 400 });
  });
  it("activates membership without deleting any progress row", async () => {
    const { fake, command } = client({ lifecycle: "published" });
    expect(await writeCourseMembership(fake, "user", "course", {operation:"join",activityVersion:"none"})).toMatchObject({isActive:true});
    expect(command).toHaveBeenCalledWith(expect.objectContaining({ p_actor:"user", p_course:"course", p_operation:"join", p_revision:"r1" }));
  });
  it("rejects all membership changes when the course is no longer published", async () => {
    for (const action of [{operation:"join"}, {operation:"leave"},
      {operation:"open", materialId:"m", nodeId:"n"}, {operation:"read", materialId:"m", segmentId:"s"}] as const) {
      for (const scope of [{lifecycle:"draft"},{lifecycle:"draft", classScoped:true},{lifecycle:"published", classScoped:true}]) {
        const {fake,command}=client(scope);
        await expect(writeCourseMembership(fake, "u", "course", action)).rejects.toMatchObject({status:404, code:"published_course_not_found"});
        expect(command).not.toHaveBeenCalled();
      }
    }
  });
  it("reports a change only for a new or resumed course selection", async () => {
    for(const previous of [undefined, false, true]) {
      const {fake,command}=client({lifecycle:"published",active:previous});
      const select=()=>writeCourseMembership(fake,"learner","course",{operation:"join",activityVersion:previous==null?"none":"initial"});
      expect((await select()).changed).toBe(previous!==true);
      expect(command).toHaveBeenCalledOnce();
      expect(command).toHaveBeenCalledWith({p_actor:"learner",p_course:"course",p_revision:"r1",p_operation:"join",
        p_activity_version:previous==null?"none":"initial",p_material:null,p_node:null,p_segment:null,p_lesson:null,p_viewed:null});
      expect((await select()).changed).toBe(false);
    }
  });
  it("scopes exit to one membership without clearing the last material lesson", async () => {
    const {fake,command}=client({lifecycle:"published"});
    const read={operation:"read",activityVersion:"none",materialId:"article",segmentId:"page",lessonId:"lesson"} as const;
    await expect(writeCourseMembership(fake,"learner","course",{...read,viewed:["page"],revision:"r0"}))
      .rejects.toMatchObject({status:409,code:"reading_edition_changed"});
    expect(command).not.toHaveBeenCalled();
    expect((await writeCourseMembership(fake,"learner","course",{...read,viewed:["page"],revision:"r1"})).updatedAt)
      .toBe("2026-01-12T10:00:00.000Z");
    expect(command).toHaveBeenCalledWith({p_actor:"learner",p_course:"course",p_revision:"r1",p_operation:"read",
      p_activity_version:"none",p_material:"article",p_node:null,p_segment:"page",p_lesson:"lesson",p_viewed:["page"]});
    expect(await writeCourseMembership(fake,"learner","course",{operation:"leave",activityVersion:"confirmed"}))
      .toMatchObject({isActive:false,recentLessonId:"lesson"});
    expect(command).toHaveBeenLastCalledWith({p_actor:"learner",p_course:"course",p_revision:"r1",p_operation:"leave",
      p_activity_version:"confirmed",p_material:null,p_node:null,p_segment:null,p_lesson:null,p_viewed:null});
  });
});
