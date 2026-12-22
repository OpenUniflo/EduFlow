import { expect, it } from "vitest";
import {
  earlierPracticeDrafts,
  assistantDraftText,
  parsePracticeDraft,
  practiceDraftAddress,
} from "./practiceDraftStorage";

const scope = {
  account: "student",
  course: "course",
  task: "assignment",
  revision: "1",
  versioned: true,
};
const current = practiceDraftAddress(scope);
const sample = {
  note: "one",
  link: "https://example.invalid",
  attachmentIds: ["private"],
  linkedWorkName: "work",
  linkedWorkVersion: "v2",
};

it("scopes drafts to the account, course revision, placement and action", () => {
  const keys = [
    {},
    { account: "other" },
    { course: "other" },
    { task: "other" },
    { revision: "2" },
    { action: "one" },
    { action: "two" },
  ].map((change) => practiceDraftAddress({ ...scope, ...change }).key);
  expect(new Set(keys).size).toEqual(keys.length);
  expect(practiceDraftAddress({ ...scope, versioned: false }).key).toEqual(
    current.legacy,
  );
  expect(
    practiceDraftAddress({ ...scope, action: "one" }).legacy,
  ).toBeUndefined();
  expect(
    practiceDraftAddress({ ...scope, course: "a:b" }).legacy,
  ).toBeUndefined();
});

it("offers only same-owner prior text for manual copying and leaves the source alone", () => {
  const pairs = new Map<string, string>();
  for (const patch of [
    {},
    { account: "other" },
    { revision: "2" },
    { task: "other" },
    { action: "one" },
  ]) {
    pairs.set(
      practiceDraftAddress({ ...scope, ...patch }).key,
      JSON.stringify(sample),
    );
  }
  pairs.set(current.legacy!, JSON.stringify({ ...sample, note: "legacy" }));
  pairs.set(current.prefix + "3]", "broken");
  const storage = {
    getItem: (k: string) => pairs.get(k),
    key: (i: number) => [...pairs.keys()][i],
    length: pairs.size,
  } as Storage;
  expect(
    earlierPracticeDrafts(
      storage,
      current.prefix!,
      current.key,
      current.legacy,
    ),
  ).toEqual([
    { note: "one", link: sample.link, revision: "2" },
    { note: "legacy", link: sample.link },
  ]);
  expect(parsePracticeDraft(sample)?.attachmentIds).toEqual([]);
  expect(parsePracticeDraft({ note: 42 })).toBeUndefined();
});

it("omits dismissed context and sends only the visible text fields", () => {
  expect(assistantDraftText(sample, false)).toBeUndefined();
  expect(assistantDraftText(sample, true)).toEqual({
    note: "one",
    link: sample.link,
  });
  expect(
    assistantDraftText({ ...sample, note: "x".repeat(9000) }, true)?.note
      ?.length,
  ).toBe(8000);
});
