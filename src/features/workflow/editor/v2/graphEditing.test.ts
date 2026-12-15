import { expect, it } from "vitest";
import { createEditorV2, createNodeV2, createWorkflowV2 } from "../../domain/v2/factory";
import { recordEdit, travelHistory } from "../../application/v2/editorHistory";
import { additionPosition, insertOnEdge, removeCanvasElements } from "./graphEditing";
import { createAuthoringNode } from "../../domain/v2/authoring";
import { insertAuthoringNode } from "../../domain/v2/messageAuthoring";
import { sendTargetEdgeId, sendTargetRelations } from "../../domain/v2/sendProjection";

it("one undo restores a deleted node, both incident edges and their manual layouts", () => {
  const base = createWorkflowV2();
  const definition = { ...base, nodes: [...base.nodes, createNodeV2("core.transform", "middle")], transitions: [{ id: "a", from: "start", outlet: "next", to: "middle" }, { id: "b", from: "middle", outlet: "next", to: "end" }] };
  const editor = createEditorV2(definition);
  editor.edges.a = { routing: { version: 1, mode: "manual", points: [{ x: 10, y: 15 }] } };
  const initial = { definition, editor };
  const deleted = recordEdit({ past: [], present: initial, future: [] }, removeCanvasElements(initial, ["middle"]));
  expect(deleted.present.definition.transitions).toEqual([]);
  expect(deleted.present.editor.edges).toEqual({});
  expect(travelHistory(deleted, "undo").present).toEqual(initial);
  expect(travelHistory(travelHistory(deleted, "undo"), "redo").present).toEqual(deleted.present);
});
it("projects Send targets as editable relations without serializing a normal transition", () => {
  const definition = createWorkflowV2();
  const send = { ...createNodeV2("control.send", "send"), config: { target: "target", items: "/items" } };
  definition.nodes.push(send, createNodeV2("core.function", "target"));
  const document = { definition, editor: createEditorV2(definition) };
  expect(sendTargetRelations(definition)).toEqual([{ id: sendTargetEdgeId("send"), from: "send", outlet: "item", to: "target" }]);
  expect(definition.transitions).toHaveLength(1);
  const disconnected = removeCanvasElements(document, [], [sendTargetEdgeId("send")]);
  expect(disconnected.definition.nodes.find(node => node.id === "send")?.config.target).toBe("");
  expect(disconnected.definition.transitions).toEqual(definition.transitions);
  expect(removeCanvasElements(document, ["target"]).definition.nodes.find(node => node.id === "send")?.config.target).toBe("");
  expect(send.config.target).toBe("target");
});

it("adds before the end column with clearance and preserves existing layout and connections", () => {
  const definition = createWorkflowV2();
  const editor = createEditorV2(definition);
  const end = definition.nodes.find(node => node.type === "core.end")!;
  editor.nodes[end.id] = {x: 800, y: 160};
  editor.nodes[definition.entryNodeId] = {x: 80, y: 160};
  const document = {definition, editor};
  const snapshot = structuredClone(document);
  const first = additionPosition(document);
  expect(first.x).toBeLessThan(800);
  expect(document).toEqual(snapshot);
  document.editor.nodes.extra = first;
  const next = additionPosition(document);
  expect(next.x).toBeLessThan(800);
  expect(Math.abs(next.y - first.y)).toBeGreaterThanOrEqual(220);
  expect(document.definition.transitions).toEqual(snapshot.definition.transitions);
});

it("inserts successive steps into the same linear path and undoes one insertion atomically", () => {
  const definition = createWorkflowV2();
  const initial = { definition, editor: createEditorV2(definition) };
  const tool = insertOnEdge(initial, createNodeV2("core.tool", "tool"), "start-next-end");
  const model = insertOnEdge(tool, createNodeV2("core.llm", "model"), "tool-next");
  expect(model.definition.transitions.map(({ from, to }) => [from, to])).toEqual([["start", "tool"], ["tool", "model"], ["model", "end"]]);
  expect(model.editor.nodes.model.x).toBeGreaterThan(model.editor.nodes.tool.x);
  const timeline = recordEdit({ past: [], present: tool, future: [] }, model);
  expect(travelHistory(timeline, "undo").present).toEqual(tool);
});

it("adds a standalone draft at a free position without changing existing transitions", () => {
  const definition = createWorkflowV2();
  const initial = { definition, editor: createEditorV2(definition) };
  const firstPoint = additionPosition(initial);
  const first = insertAuthoringNode(initial, createNodeV2("core.transform", "draft"), firstPoint.x, firstPoint.y);
  expect(first.definition.nodes.map(node => node.id)).toContain("draft");
  expect(first.definition.transitions).toEqual(definition.transitions);
  expect(first.editor.nodes.draft).toEqual(firstPoint);

  const secondPoint = additionPosition(first);
  expect(Math.abs(secondPoint.x - firstPoint.x) >= 260 || Math.abs(secondPoint.y - firstPoint.y) >= 220).toBe(true);
  const second = insertAuthoringNode(first, createNodeV2("core.tool", "draft-2"), secondPoint.x, secondPoint.y);
  expect(second.definition.transitions).toEqual(definition.transitions);
});

it("preserves the selected fork outlet and updates only that join predecessor", () => {
  const base = createWorkflowV2();
  const join = createAuthoringNode("control.join", "join");
  join.config.waitFor = ["left", "right"];
  const definition = {
    ...base,
    nodes: [...base.nodes, createAuthoringNode("control.fork", "fork"), createNodeV2("core.tool", "left"), createNodeV2("core.tool", "right"), join],
    transitions: [
      { id: "entry", from: "start", outlet: "next", to: "fork" },
      { id: "left-choice", from: "fork", outlet: "branch_1", to: "left" },
      { id: "right-choice", from: "fork", outlet: "branch_2", to: "right" },
      { id: "left-join", from: "left", outlet: "next", to: "join" },
      { id: "right-join", from: "right", outlet: "next", to: "join" },
      { id: "end", from: "join", outlet: "next", to: "end" },
    ],
  };
  const initial = { definition, editor: createEditorV2(definition) };
  const inserted = insertOnEdge(initial, createNodeV2("core.transform", "review"), "left-join");
  expect(inserted.definition.nodes.find(node => node.id === "join")?.config.waitFor).toEqual(["review", "right"]);
  expect(inserted.definition.transitions).toContainEqual({ id: "left-join", from: "left", outlet: "next", to: "review" });
  expect(inserted.definition.transitions).toContainEqual({ id: "right-choice", from: "fork", outlet: "branch_2", to: "right" });
  expect(inserted.definition.transitions).toContainEqual({ id: "review-next", from: "review", outlet: "next", to: "join" });
  expect(inserted.definition.transitions.filter(edge => !["left-join", "review-next"].includes(edge.id)))
    .toEqual(definition.transitions.filter(edge => edge.id !== "left-join"));
  expect(insertOnEdge(initial, createNodeV2("core.end", "invalid"), "left-join")).toBe(initial);
});
