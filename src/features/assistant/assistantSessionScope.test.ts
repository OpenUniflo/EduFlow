import { describe, expect, it } from "vitest";
import {
  allowAssistantHistory,
  assistantSessionScopeForPath,
  assistantSessionSourceLabel,
  normalizeAssistantSessionSource,
  optionalAssistantSessionSource
} from "./assistantSessionScope";

describe("assistant conversation scopes", () => {
  it("keeps Home as the mainline and gives each contextual entry a stable source", () => {
    expect(assistantSessionScopeForPath("/")).toBe("home");
    expect(assistantSessionScopeForPath("/archive?panel=search")).toBe("page:archive");
    expect(assistantSessionScopeForPath("/works/workflow-1")).toBe("page:works:workflow-1");
    expect(assistantSessionScopeForPath("/courses/course-a/assignments/task-1")).toBe("page:assignment:course-a:task-1");
    expect(assistantSessionScopeForPath("/courses/course-a/materials/material-1")).toBe("page:material:course-a:material-1");
    expect(assistantSessionScopeForPath("/records")).toBe("page:records");
  });

  it("sanitizes dynamic identities so a path cannot become arbitrary source text", () => {
    expect(assistantSessionScopeForPath("/works/a b/../../x")).toBe("page:works:a-b");
    expect(assistantSessionScopeForPath("/courses/%E2%9C%93")).toBe("page:course:-");
  });

  it("validates source shapes on the server side and rejects arbitrary payloads", () => {
    expect(normalizeAssistantSessionSource(undefined)).toBe("home");
    expect(normalizeAssistantSessionSource(" archive-assistant ")).toBe("archive-assistant");
    expect(normalizeAssistantSessionSource("page:course:course-a")).toBe("page:course:course-a");
    expect(() => normalizeAssistantSessionSource("home; drop table")).toThrowError(/invalid/);
    expect(() => normalizeAssistantSessionSource("x".repeat(161))).toThrowError(/invalid/);
    expect(optionalAssistantSessionSource(undefined)).toBeNull();
    expect(optionalAssistantSessionSource("page:works:one")).toBe("page:works:one");
  });

  it("labels contextual conversations without inventing identity for Home", () => {
    expect(assistantSessionSourceLabel(undefined)).toBeUndefined();
    expect(assistantSessionSourceLabel("home")).toBeUndefined();
    expect(assistantSessionSourceLabel("archive-assistant")).toBe("地图 · 小助手");
    expect(assistantSessionSourceLabel("page:works:wf")).toBe("工作流");
    expect(assistantSessionSourceLabel("page:course:c")).toBe("课程");
    expect(assistantSessionSourceLabel("page:records")).toBe("记录");
    expect(assistantSessionSourceLabel("page:other")).toBe("页面对话");
  });
});

it("separates class deliveries and specific feedback without copying arbitrary search text",()=>{
  const scope=(delivery:string,receipt:string)=>assistantSessionScopeForPath("/classwork/access-id/course?task="+delivery+"&receipt="+receipt+"&draft=private");
  expect(scope("a","r")).not.toBe(scope("b","r"));
  expect(scope("a","r")).not.toBe(scope("a","s"));
  expect(normalizeAssistantSessionSource(scope("a","r"))).toBe("page:classwork:access-id:a:r");
});

it("partitions issued points without losing suffixes or leaking arbitrary query values", () => {
  const entry = "/classwork/access-" + crypto.randomUUID() + "/course?";
  const point = "a".repeat(180) + ":private";
  const scope = assistantSessionScopeForPath(entry + "point=" + point + "&draft=hidden");
  expect(normalizeAssistantSessionSource(scope)).toBe(scope);
  expect(scope).toBe(assistantSessionScopeForPath(entry + "focus=" + point + "#section"));
  expect(scope).not.toMatch(/private|hidden/);
  expect(scope).not.toBe(assistantSessionScopeForPath(entry + "point=" + point + "-2"));
  expect(scope).not.toBe(assistantSessionScopeForPath(entry));
  expect(assistantSessionScopeForPath(entry + "point=x&task=a")).toBe(assistantSessionScopeForPath(entry + "task=a"));
});

it("excludes historical replies when an issued context was removed or fresh authority is unavailable", () => {
  const page = "page:classwork:access-id";
  const missing = { unavailable: true };
  expect(allowAssistantHistory(page, { mentions: [] })).toBe(false);
  expect(allowAssistantHistory(page, { classroom: missing, mentions: [] })).toBe(false);
  expect(allowAssistantHistory(page, { classroom: { point: {} }, mentions: [] })).toBe(true);
  expect(allowAssistantHistory("home", { mentions: [missing] })).toBe(false);
  expect(allowAssistantHistory("home", { mentions: [], platformPractice: missing })).toBe(false);
  expect(allowAssistantHistory("home", { mentions: [] })).toBe(true);
});
