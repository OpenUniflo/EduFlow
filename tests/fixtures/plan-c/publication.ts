import type { VercelResponse } from "@vercel/node";
import { expect, vi } from "vitest";

type Row = Record<string, unknown>;
export const preview = process.env.EDUFLOW_PLAN_C_PREVIEW === "local";
export function publishedPoint(id: string) {
  return { id, title: "Shared lesson", description: "Learn a skill.", scope: "global", status: "active",
    current_revision_id: "revision-1", revision_id: "revision-1", authored: false };
}

export function resolvePoint(actor: string, id: string, args: Row) {
  const pin = (args.p_points as Row[])[0]?.revision_id;
  expect([null,"revision-1"]).toContain(pin);
  expect(args).toEqual({p_actor: actor, p_audience: "public",
    p_points: [{node_id: id, revision_id: pin}]});
  return {data:[publishedPoint(id)], error:null};
}

export function emptyPointMicro(actor:string,course:string,revision:number,id:string,args:Row) {
  expect(args).toEqual({p_actor:actor,p_course:course,p_revision:revision,p_audience:"public",
    p_points:[{node_id:id,revision_id:"revision-1"}]});
  return queryResult([{knowledge_id:id,revision_id:"revision-1",path_id:null,path_revision:null,
    required:false,issue:false,stamp:"1".repeat(64)}]);
}

export function queryResult(rows: Row[], persistUpdates = false) {
  let selected = [...rows];
  let patch: Row | null = null;
  const result = (from = 0, to = 999) => Promise.resolve({ data: selected.slice(from, to + 1).map((row) => patch ? Object.assign(persistUpdates ? row : { ...row }, patch) : row), error: null });
  const builder = {
    select: () => builder,
    insert: (value: Row) => { selected = [value]; return builder; },
    update: (value: Row) => { patch = value; return builder; },
    eq: (key: string, value: unknown) => { selected = selected.filter((row) => row[key] === value); return builder; },
    is: (key: string, value: unknown) => { selected = selected.filter(row => (row[key] ?? null) === value); return builder; },
    in: (key: string, values: unknown[]) => { selected = selected.filter((row) => values.includes(row[key])); return builder; },
    order: () => builder,
    range: (from: number, to: number) => result(from, to),
    single: () => result().then(({ data, error }) => ({ data: data[0] ?? null, error })),
    maybeSingle: () => result().then(({ data, error }) => ({ data: data[0] ?? null, error })),
    then: <TResult1 = { data: Row[]; error: null }, TResult2 = never>(onfulfilled?: ((value: { data: Row[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null) => result().then(onfulfilled, onrejected)
  };
  return builder;
}

export function responseRecorder() {
  let statusCode = 0;
  let body: unknown;
  const response = {
    status(code: number) { statusCode = code; return response; },
    json(value: unknown) { body = value; return response; },
    setHeader: vi.fn()
  } as unknown as VercelResponse;
  return { response, statusCode: () => statusCode, body: () => body };
}
