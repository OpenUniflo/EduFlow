import { describe, expect, it } from "vitest";
import { assistantPlugins, assistantWriteTools, createAssistantTools } from "../api/_lib/assistantTools";
import type { AssistantContextSnapshot } from "../src/features/assistant/assistantContract";

const client = { from: () => { throw new Error("not executed"); } } as never;
const user = { id: "user-1" } as never;
const context: AssistantContextSnapshot = { workspace: "learning", experienceMode: "learn" };

describe("assistant plugin registration", () => {
  it("registers one module per feature with tools and card ownership", () => {
    expect(assistantPlugins.map((plugin) => plugin.id)).toEqual([
      "planning", "knowledge", "micro", "courses", "materials", "progress", "navigation", "assignment", "workspace"
    ]);
    expect(assistantPlugins.find((plugin) => plugin.id === "knowledge")?.cards.map((card) => card.cardType)).toEqual(["knowledge", "mini_map"]);
    expect(assistantPlugins.find((plugin) => plugin.id === "micro")?.cards.map((card) => card.cardType)).toEqual(["micro"]);
    expect(assistantPlugins.find((plugin) => plugin.id === "courses")?.cards.map((card) => card.cardType)).toContain("route");
    expect(assistantPlugins.find((plugin) => plugin.id === "materials")?.cards.map((card) => card.cardType)).toEqual(["material"]);
    expect(assistantPlugins.find((plugin) => plugin.id === "progress")?.cards.map((card) => card.cardType)).toEqual(["progress"]);
    expect(assistantPlugins.find((plugin) => plugin.id === "assignment")?.cards.map((card) => card.cardType)).toEqual(["practice", "submission", "evaluation"]);
  });

  it("registers write tools once in the same plugin registry", async () => {
    expect(Object.keys(assistantWriteTools).sort()).toEqual(["submitAssignment", "withdrawAssignmentSubmission"]);
    const selected = { ...context, courseId:"c", assignmentId:"a", attemptId:"receipt", resultId:"review" };
    const history = createAssistantTools(client,user,selected);
    const readonly = {error:{code:"history_only"}};
    await expect(history.submitAssignment.execute({note:"answer"},{})).resolves.toMatchObject(readonly);
    await expect(history.submitAssignment.execute({courseId:"c",assignmentId:"a",note:"answer"},{})).resolves.toMatchObject(readonly);
    await expect(history.withdrawAssignmentSubmission.execute({attemptId:"receipt"},{})).resolves.toMatchObject(readonly);
    await expect(history.getAssignmentContext.execute({courseId:"c",assignmentId:"other"},{})).resolves.toMatchObject(readonly);
    await expect(history.openWorkspacePanel.execute({panel:"assignment"},{})).resolves.toEqual({status:"unavailable"});
    const action = createAssistantTools(client,user,{ ...context, courseId:"c", assignmentId:"a", actionRunId:"run" });
    await expect(action.submitAssignment.execute({note:"answer"},{})).resolves.toMatchObject({error:{code:"action_required"}});
  });

  it("merges every plugin tool without duplicate names", () => {
    const tools = createAssistantTools(client, user, context);
    const names = Object.keys(tools);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining([
      "getNavigationDecision", "searchKnowledge", "getKnowledgeNeighbors", "getCourseContext",
      "getMaterialContext", "getLearnerState", "getAssignmentContext", "submitAssignment",
      "withdrawAssignmentSubmission", "openWorkspacePanel", "getCurrentContext"
    ]));
  });
});
