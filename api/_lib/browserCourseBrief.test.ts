import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseBrowserCourseDraft, saveConfirmedBrowserBrief } from "./browserCourseBrief.js";

const browserBriefId = "dab4c98b-0a62-4a9b-8cce-232d1a943db2";
const targetKnowledge = [{ id: "public-node", title: "示例知识", description: "示例说明" }];

function recordingClient() {
  const writes = new Map<string, Record<string, unknown>>();
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const query = {
        async upsert(row: Record<string, unknown>) {
          const key = table + ":" + row.id;
          if (!writes.has(key)) writes.set(key, JSON.parse(JSON.stringify(row)));
          return { data: null, error: null };
        },
        select() { return query; },
        eq(column: string, value: unknown) { filters[column] = value; return query; },
        async maybeSingle() {
          const row = writes.get(table + ":" + filters.id);
          return { data: row && Object.entries(filters).every(([field, value]) => row[field] === value) ? row : null, error: null };
        },
      };
      return query;
    },
  };
  return { client: client as unknown as SupabaseClient, writes };
}

describe("confirmed browser course briefs", () => {
  it("accepts only the data the user confirms for course creation", () => {
    const parsed = parseBrowserCourseDraft({
      browserBriefId, expectedUserId: "owner",
      requirements: { goal: "示例目标", learnerFoundation: "初学", timeConstraint: "四周", preferences: [], rawPrompt: "private" },
      scope: { targetKnowledgeIds: ["public-node"], prerequisiteKnowledgeIds: [], optionalKnowledgeIds: [] },
      curriculum: { chapters: [{ title: "目标", knowledgeIds: ["public-node"] }] },
      creatorMetadata: { desiredMaterialKnowledgeIds: [], desiredMicroKnowledgeIds: [], desiredAssignmentKnowledgeIds: [], requestedAdjustments: "private" },
      apiKey: "not-a-course-field",
    }, "owner");
    expect(JSON.stringify(parsed)).not.toMatch(/private|apiKey/);
    expect(parsed).not.toHaveProperty("expectedUserId");
    expect(() => parseBrowserCourseDraft(parsed, "owner")).toThrow(/原账号/);
    expect(() => parseBrowserCourseDraft({ ...parsed, expectedUserId: "owner" }, "other")).toThrow(/原账号/);
    expect(() => parseBrowserCourseDraft({ ...parsed, expectedUserId: "owner", scope: { ...parsed.scope, targetKnowledgeIds: [""] } }, "owner")).toThrow(/知识范围/);
  });

  it("reuses a brief on retry and partitions the same request id by the authenticated owner", async () => {
    const { client, writes } = recordingClient();
    const input = { browserBriefId, goal: "示例目标", targetKnowledge };
    const [first, retry] = await Promise.all([
      saveConfirmedBrowserBrief(client, "actor-one", input),
      saveConfirmedBrowserBrief(client, "actor-one", input),
    ]);
    expect(first).toBe(retry);
    expect(writes.size).toBe(2);
    const secondOwner = await saveConfirmedBrowserBrief(client, "actor-two", input);
    expect(secondOwner).not.toBe(first);
    expect(writes.size).toBe(4);
  });
});
