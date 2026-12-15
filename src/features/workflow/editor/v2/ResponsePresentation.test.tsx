import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { NodeInteraction } from "../../domain/v2/authoring";
import type { JsonValue } from "../../domain/v2/types";
import { ResponsePresentation, responsePresentation } from "./ResponsePresentation";
import { NodeResponseForm } from "./NodeResponseForm";

it("renders only current checkpoint choices and safely formats public evidence", () => {
  const interaction: NodeInteraction = {
    title: "选择", schema: { properties: { id: { type: "string" } } }, resumeWrites: { id: "selected" },
    presentation: { choices: {
      field: "id", label: "选择公告", source: "/candidates", value: "/id", title: "/title",
      facts: [{ label: "原文", path: "/source", link: true }],
    } },
  };
  const state: JsonValue = { candidates: [
    { id: "first", title: { eng: "First" }, source: "https://example.org/first" },
    { id: "second", title: "Second", source: "javascript:alert(1)" },
    { title: "Missing identifier" },
  ] };
  const model = responsePresentation(interaction, interaction.schema, state)!;
  expect([...model.hiddenFields]).toEqual(["id"]);
  expect(model.options.map(item => item.value)).toEqual(["first", "second"]);
  const html = renderToStaticMarkup(<ResponsePresentation model={model} value={{ id: "first" }} onChange={() => {}}/>);
  expect(html).toContain("选择公告");
  expect(html).toContain("必选一项");
  expect(html).toContain("https://example.org/first");
  expect(html).toContain("checked");
  expect(html).not.toContain("javascript:");
  const invalidHtml = renderToStaticMarkup(<ResponsePresentation model={model} value={{}} choiceInvalid onChange={() => {}}/>);
  expect(invalidHtml).toContain('role="alert"');
  expect(invalidHtml).toContain('aria-describedby=');
  expect(invalidHtml).not.toContain('checked');
});

it("uses the response mapping to hide completed fields and label missing fields", () => {
  const interaction: NodeInteraction = {
    title: "补件",
    schema: { properties: {
      company: { type: "string", title: "机构" }, experience: { type: "string", title: "相关能力" },
    } },
    resumeWrites: { company: "submittedCompany", experience: "submittedExperience" },
    presentation: { checklist: { fields: ["company", "experience"], onlyMissing: true } },
  };
  const model = responsePresentation(interaction, interaction.schema, { submittedCompany: "Team", submittedExperience: " " });
  expect([...model!.hiddenFields]).toEqual(["company"]);
  expect(model?.missingLabels).toEqual(["相关能力"]);
  expect(responsePresentation(undefined, interaction.schema, {})).toBeUndefined();
});

it("allows confirmation when an explicitly optional candidate list is empty", () => {
  const interaction: NodeInteraction = {
    title: "确认", schema: { type: "object", properties: { id: { type: "string" } } }, resumeWrites: { id: "selected" },
    presentation: { choices: { field: "id", label: "候选城市", source: "/rows", value: "/id", title: "/name", facts: [], required: false } },
  };
  const presentation = responsePresentation(interaction, interaction.schema, { rows: [] });
  const html = renderToStaticMarkup(<NodeResponseForm title="确认" schema={interaction.schema} value={{}} onChange={() => {}} onInvalid={() => {}} onSubmit={() => true} presentation={presentation}/>);
  expect(html).not.toContain("候选城市");
  expect(html).toMatch(/<button type="submit" class="primary">/);
});

it("shows an available response shortcut and uses the supplied fallback details", () => {
  const interaction: NodeInteraction = {
    title: "确认", schema: { type: "object", properties: { recommend: { type: "boolean" } } },
    resumeWrites: { recommend: "requested" },
    presentation: { quickResponse: { field: "recommend", label: "推荐几个城市", availableWhen: "/offer" }, summary: [
      { label: "目的地", path: "/verifiedCity", fallbackPath: "/region" },
      { label: "时区", path: "/timezone", emptyText: "选定城市后核对" },
    ] },
  };
  const state = { region: "北海道", offer: true };
  const model = responsePresentation(interaction, interaction.schema, state)!;
  expect(model.hiddenFields.has("recommend")).toBe(true);
  const html = renderToStaticMarkup(<NodeResponseForm title="确认" schema={interaction.schema} value={{}} onChange={() => {}}
    onInvalid={() => {}} onSubmit={() => true} presentation={model}/>);
  expect(html).toContain("北海道");
  expect(html).toContain("选定城市后核对");
  expect(html).toContain('<button type="button">推荐几个城市</button>');
  expect(responsePresentation(interaction, interaction.schema, { ...state, offer: false })?.quickResponse).toBeUndefined();
});
