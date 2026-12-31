import { releaseHeaders } from "../../api/_lib/http.js";
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tool } from 'ai';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { z } from 'zod';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const mocks = vi.hoisted(() => ({ provider: vi.fn(), client: vi.fn(), tools: vi.fn() }));
vi.mock('@ai-sdk/openai-compatible', () => ({ createOpenAICompatible: () => mocks.provider }));
vi.mock('../../api/_lib/supabase.js', () => ({ createUserSupabase: mocks.client, createServerSupabase: () => ({}) }));
vi.mock('../../api/_lib/env.js', () => ({ readLlmEnvironment: () => ({ llmModel: 'test-model', llmBaseUrl: 'https://test.invalid', llmApiKey: 'test-only' }) }));
vi.mock('../../api/_lib/assistantTools.js', () => ({ createAssistantTools: mocks.tools, assistantPlugins: [], assistantWriteTools: {} }));
import handler from '../../api/assistant';
import { modelHistoryMessages, timelineContent } from '../../api/_lib/assistantTimeline';
import { planCPreview } from '../../api/_lib/planCPreview';

// This contract exercises hosted streaming, including when the surrounding
// suite also checks that browser-only deployments reject cloud execution.
beforeEach(() => {
  vi.stubEnv("VITE_EDUFLOW_BROWSER_FIRST","false");
  vi.stubEnv("VITE_EDUFLOW_BROWSER_RUNTIME","false");
  vi.stubEnv("EDUFLOW_BROWSER_RUNTIME","0");
});
afterEach(() => vi.unstubAllEnvs());

type Mode = 'tool-once' | 'multi-tool' | 'natural-text' | 'leak-final' | 'empty-final' | 'comma-final' | 'length-final' | 'tool-loop-ten' | 'hang-empty' | 'hang-text' | 'discard-text';

function toolCallStream() {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'stream-start', warnings: [] },
        { type: 'tool-call', toolCallId: crypto.randomUUID(), toolName: 'lookup', input: '{}' },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: usage() }
      ] as any
    }),
    warnings: []
  };
}

function toolCallWithTextStream() {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 'answer' },
        { type: 'text-delta', id: 'answer', delta: 'INVISIBLE PREAMBLE' },
        { type: 'text-end', id: 'answer' },
        { type: 'tool-call', toolCallId: crypto.randomUUID(), toolName: 'lookup', input: '{}' },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: usage() }
      ] as any
    }),
    warnings: []
  };
}

function simulatedText(delta: string, finish = 'stop') {
  const chunks: any[] = [{ type: 'stream-start', warnings: [] }];
  if (delta) {
    chunks.push({ type: 'text-start', id: 'answer' }, { type: 'text-delta', id: 'answer', delta }, { type: 'text-end', id: 'answer' });
  }
  chunks.push({ type: 'finish', finishReason: { unified: finish, raw: finish }, usage: usage() });
  return { stream: simulateReadableStream({ chunks }), warnings: [] };
}

function usage() {
  return { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
}

function harness(mode: Mode, source = 'home', answer = 'Natural final answer.', sessionId = 'owned-session') {
  const sessions: string[] = [];
  const session = { id: sessionId, user_id: 'owned', source };
  const records: Array<Record<string, any>> = [];
  const tables: string[] = [];
  const client = {
    from(table: string) {
      tables.push(table);
      const filters: Array<[string, unknown]> = [];
      let updateValue: Record<string, any> | undefined;
      const match = (record: Record<string, unknown>) => filters.every(([key, value]) => record[key] === value);
      let columns = '*';
      const query: any = {
        select(value = '*') { columns = value; return query; },
        eq(column: string, value: unknown) {
          if (table === 'assistant_messages' && column === 'id' && !z.uuid().safeParse(value).success) throw new Error('22P02');
          filters.push([column, value]); return query;
        },
        like(column: string, pattern: string) {
          filters.push([column, pattern.replace('________-____-____-____-____________',session.id)]);
          return query;
        },
        in() { return query; },
        or() { return query; },
        order() { return query; },
        limit() { return query; },
        insert(value: Record<string, any> | Array<Record<string, any>>) {
          if (table === 'assistant_sessions' && !Array.isArray(value)) {
            session.id = value.id ?? sessionId;
            sessions.push(session.id);
          }
          else for (const row of Array.isArray(value) ? value : [value]) records.push({ ...row, id: crypto.randomUUID(), sequence: records.length });
          return query;
        },
        update(value: Record<string, any>) { updateValue = value; return query; },
        maybeSingle: async () => ({ data: table === 'assistant_sessions' && match(session) ? session
          : table === 'assistant_messages' ? records.find(match) ?? null : null, error: null }),
        single: async () => {
          const row = updateValue ? records.find(match) : records.at(-1);
          if (updateValue && row) Object.assign(row, updateValue);
          return { data: table === 'assistant_sessions' ? session : table === 'assistant_messages' ? row : null, error: null };
        },
        then(resolve: (result: unknown) => unknown) {
          if (updateValue && table === 'assistant_messages') {
            for (const record of records) {
              if (filters.every(([column, value]) => record[column] === value)) Object.assign(record, updateValue);
            }
          }
          const data = table === 'assistant_messages'
            ? records.filter(row => match({session_id: session.id, ...row})).reverse().map(row =>
              columns === '*' ? row : Object.fromEntries(columns.split(',').map(key => [key, row[key]])))
            : null;
          return Promise.resolve({ data, error: null }).then(resolve);
        }
      };
      return query;
    }
  };
  mocks.client.mockResolvedValue({ client, user: { id: 'owned' } });
  const read = vi.fn(async () => ({ title: 'Actual visible course' }));
  mocks.tools.mockReturnValue({ lookup: tool({ inputSchema: z.object({}), execute: read }) });
  let phase1Calls = 0;
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      phase1Calls += 1;
      if (mode === 'leak-final') return phase1Calls === 1 ? toolCallStream() : simulatedText('<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="lookup">');
      if (mode === 'discard-text') return phase1Calls === 1 ? toolCallWithTextStream() : simulatedText('VISIBLE FINAL ANSWER');
      if (mode === 'comma-final') return phase1Calls === 1 ? toolCallStream() : simulatedText('这里还有三点：');
      if (mode === 'length-final') return simulatedText('这是被截断的半句话，推理还在展开而纯行动的', 'length');
      if (mode === 'tool-loop-ten') return toolCallStream();
      if (mode === 'empty-final') return simulatedText('');
      if (mode === 'hang-empty') return { stream: new ReadableStream({ start(controller) { controller.enqueue({ type: 'stream-start', warnings: [] }); }, cancel() {} }), warnings: [] };
      if (mode === 'hang-text') return { stream: new ReadableStream({ start(controller) { controller.enqueue({ type: 'stream-start', warnings: [] }); controller.enqueue({ type: 'text-start', id: 'answer' }); controller.enqueue({ type: 'text-delta', id: 'answer', delta: '已经生成的一段内容' }); }, cancel() {} }), warnings: [] };
      if (mode === 'natural-text') return simulatedText(answer);
      if (mode === 'multi-tool') return phase1Calls <= 3 ? toolCallStream() : simulatedText('Natural final answer.');
      return phase1Calls === 1 ? toolCallStream() : simulatedText('Natural final answer.');
    }
  });
  mocks.provider.mockReturnValue(model);
  return { records, tables, read, model, sessions, respondWith(next: Mode) { mode = next; } };
}

async function call(response: ReturnType<typeof responseRecorder>, body: Record<string, unknown> = {}) {
  await handler(
    { method: 'POST', headers: releaseHeaders(), query: {}, body: { sessionId: 'owned-session', messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Which course is available?' }] }], context: { workspace: 'courses', experienceMode: 'learn' }, ...body } } as VercelRequest,
    response.response
  );
}

function responseRecorder() {
  let status = 0;
  let output = '';
  let body: unknown;
  const headers: Record<string, string> = {};
  const response = Object.assign(new EventEmitter(), {
    writableFinished: false,
    destroyed: false,
    status(code: number) { status = code; return response; },
    json(value: unknown) { body = value; return response; },
    setHeader(key: string, value: string) { headers[key.toLocaleLowerCase()] = value; },
    setHeaders(values: Headers) { values.forEach((value, key) => response.setHeader(key, value)); },
    writeHead(code: number) { status = code; },
    write(chunk: Uint8Array | string) { output += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk); return true; },
    flush() { return undefined; },
    end() {
      response.writableFinished = true;
      response.emit('finish');
      response.emit('close');
    }
  });
  return { response: response as unknown as VercelResponse, status: () => status, output: () => output, body: () => body, headers: () => headers, disconnect: () => { response.destroyed = true; response.emit('close'); } };
}

it('streams one bounded answer loop with research + card tools', async () => {
  const { records, read, model } = harness('tool-once');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  expect(recorder.output()).toContain('Natural final answer.');
  expect(recorder.output()).toContain('data: [DONE]');
  expect(recorder.response.writableFinished).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  expect(model.doStreamCalls).toHaveLength(2);
  expect(records.filter((record) => record.role === 'assistant')).toEqual([expect.objectContaining({ content: 'Natural final answer.' })]);
  expect(new Set(recorder.output().match(/"type":"[a-z-]+"/g) ?? []).size).toBeGreaterThan(0);
});

it('shows the model its own earlier prose so it does not repeat it', async () => {
  const { model, records } = harness('discard-text');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  const secondPrompt = JSON.stringify((model.doStreamCalls[1] as any).prompt);
  expect(secondPrompt).toContain('INVISIBLE PREAMBLE');
  expect(secondPrompt).toContain('lookup');
  expect(records.filter((record) => record.role === 'assistant').map((record) => record.content)).toEqual(['INVISIBLE PREAMBLEVISIBLE FINAL ANSWER']);
  expect(recorder.output()).toContain('INVISIBLE PREAMBLE');
});

it('handles several tool rounds and still produces one clean answer', async () => {
  const { records, read, model } = harness('multi-tool');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  expect(recorder.output()).toContain('Natural final answer.');
  expect(read).toHaveBeenCalledTimes(3);
  expect(model.doStreamCalls).toHaveLength(4);
  expect(records.filter((record) => record.role === 'assistant')).toHaveLength(1);
});

it('streams an answer with no tool call', async () => {
  const { model } = harness('natural-text');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  expect(recorder.output()).toContain('Natural final answer.');
  expect(model.doStreamCalls).toHaveLength(1);

  // A first send that was cut before dispatch and one whose entire reply
  // was lost both retry without a session header. Only the former generates.
  const run = harness('natural-text', 'home', 'Original answer');
  const id = 'SDKquestion12345';
  const question = { id, role:'user', parts:[{type:'text',text:'Original question'}] };
  const retry = { sessionId:undefined, expectedUserId:'owned', messages:[question], retry:{userId:id} };
  const cut = responseRecorder();
  await call(cut, retry);
  expect(cut.status()).toBe(200);
  const sid = run.sessions[0];
  expect(sid).toMatch(/^[0-9a-f-]{36}$/);
  // A stored write acknowledgement stays visible but carries no instruction
  // to evaluate the submitted work a second time.
  run.records[1].parts.unshift({ type:'data-write-result', data:{
    id:'stored-receipt', toolName:'submitAssignment', ok:true, title:'已保存', evaluationPending:true
  } });
  delete run.records[1].context_snapshot.replay;
  const saved = structuredClone(run.records);
  const lost = responseRecorder();
  await call(lost, retry);
  expect(lost.status()).toBe(200);
  expect(lost.headers()['x-assistant-session-id']).toBe(sid);
  expect(lost.headers()['x-eduflow-turn-id']).toBe(run.records[0].id);
  expect(lost.output()).toContain('Original answer');
  expect(lost.output()).toContain(run.records[1].id);
  expect(lost.output()).toContain('stored-receipt');
  expect(lost.output()).not.toContain('evaluationPending');
  for (const change of [{ expectedUserId:'someone-else' }, { source:'page:records' }, { sessionId:crypto.randomUUID() },
    { context:{workspace:'courses', experienceMode:'design'} }, { messages:[{...question, parts:[{type:'text',text:'Changed'}]}] }]) {
    const denied = responseRecorder();
    await call(denied, {...retry, ...change});
    expect(denied.status()).toBe(409);
  }
  const refused = async () => {
    const denied = responseRecorder();
    await call(denied, retry);
    expect(denied.status()).toBe(409);
    expect(denied.output()).not.toContain('stored-receipt');
  };
  run.records[1].invalid_reason = 'protocol_leak';
  await refused();
  delete run.records[1].invalid_reason;
  // Structured course actions are visible turns, unlike silent audit rows.
  run.records.push({session_id:sid, role:'assistant', message_kind:'action', structured_content:{type:'course_search'}});
  await refused();
  run.records.pop();
  expect(run.records).toEqual(saved);
  expect(run.sessions).toEqual([sid]);
  expect(run.records.map(row=>row.role)).toEqual(['user','assistant']);
  expect(run.model.doStreamCalls).toHaveLength(1);
});

it('does not send a marked protocol leak back to the model', async () => {
  const { records, model } = harness('natural-text');
  records.push(
    { id: 'old-user', sequence: 0, role: 'user', content: 'earlier question', message_kind: 'utterance', invalid_reason: null },
    { id: 'old-leak', sequence: 1, role: 'assistant', content: '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="lookup">', message_kind: 'utterance', invalid_reason: 'protocol_leak' }
  );
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  const sent = (model.doStreamCalls[0] as any).prompt as Array<{ role: string; content: unknown }>;
  const serialized = JSON.stringify(sent);
  expect(serialized).not.toContain('DSML');
  expect(serialized).not.toContain('earlier question');
  expect(serialized).toContain('Which course is available?');
});

it('does not replay a persisted failed turn to the model', async () => {
  const { records, model } = harness('natural-text');
  records.push(
    { id: 'old-user', sequence: 0, role: 'user', content: 'old failed question', message_kind: 'utterance', invalid_reason: null },
    { id: 'old-failed', sequence: 1, role: 'assistant', content: 'partial failed answer', message_kind: 'utterance', invalid_reason: null, parts: [{ type: 'text', text: 'partial failed answer' }, { type: 'data-failed', data: { reason: 'length' } }] }
  );
  const recorder = responseRecorder();
  await call(recorder);
  const sent = JSON.stringify((model.doStreamCalls[0] as any).prompt);
  expect(sent).not.toContain('old failed question');
  expect(sent).not.toContain('partial failed answer');
  expect(sent).toContain('Which course is available?');
});

it('persists a failed row for a protocol leak without storing protocol text', async () => {
  const { records, model } = harness('leak-final');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  expect(recorder.output()).not.toContain('DSML');
  expect(recorder.output()).not.toContain('Natural final answer.');
  expect(model.doStreamCalls).toHaveLength(2);
  const assistant = records.filter((record) => record.role === 'assistant');
  expect(assistant).toHaveLength(1);
  expect(assistant[0].content).toBe('回复未完成');
  expect(timelineContent(assistant[0])).toBe('');
  expect(modelHistoryMessages(assistant[0])).toEqual([]);
  expect(assistant[0].parts).toEqual([{ type: 'data-failed', data: { reason: 'protocol' } }]);
});

it('does not guess incompleteness from a trailing colon', async () => {
  const { records } = harness('comma-final');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  expect(recorder.output()).not.toContain('data-failed');
  const assistant = records.filter((record) => record.role === 'assistant');
  expect(assistant).toHaveLength(1);
  expect(assistant[0].content).toBe('这里还有三点：');
  expect(JSON.stringify(assistant[0].parts)).not.toContain('data-failed');
});

it('marks a finish reason of length as failed and keeps the partial answer', async () => {
  const { records } = harness('length-final');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  expect(recorder.output()).toContain('data-failed');
  const assistant = records.filter((record) => record.role === 'assistant');
  expect(assistant).toHaveLength(1);
  expect(assistant[0].content).toBe('这是被截断的半句话，推理还在展开而纯行动的');
  expect(assistant[0].parts).toContainEqual({ type: 'data-failed', data: { reason: 'length' } });

  // Both the in-memory assistant id and the id after reload must stay
  // paired with the original question and its original business key.
  const sessionId = crypto.randomUUID();
  const failed = harness('length-final','home',undefined,sessionId);
  const id = 'OriginalSDKkey12';
  const user = {id,role:'user',parts:[{type:'text',text:'Please submit'}]};
  await call(responseRecorder(),{sessionId,messages:[user]});
  const [first,reply] = failed.records;
  for (const [userId, assistantMessageId] of [[id,'SDKassistant1234'], [first.id,reply.id]]) {
    if (userId === first.id) failed.respondWith('natural-text');
    const again = responseRecorder();
    await call(again,{sessionId,messages:[{...user,id:userId}],retry:{userId,assistantMessageId}});
    expect(again.status()).toBe(200);
    expect(mocks.tools.mock.calls.at(-1)?.[3].turnId).toBe(id);
    expect(failed.records.map(row=>row.id)).toEqual([first.id,reply.id]);
  }
  expect(reply.content).toBe('Natural final answer.');
  expect(reply.parts).toEqual([{type:'text',text:'Natural final answer.'}]);
  const mismatch = responseRecorder();
  await call(mismatch,{sessionId,messages:[user],retry:{userId:id,assistantMessageId:crypto.randomUUID()}});
  expect(mismatch.status()).toBe(409);
  expect(failed.model.doStreamCalls).toHaveLength(3);
});

it('persists an empty final answer as one failed turn', async () => {
  const { records } = harness('empty-final');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  const assistant = records.filter((record) => record.role === 'assistant');
  expect(assistant).toHaveLength(1);
  expect(assistant[0].content).toBe('回复未完成');
  expect(timelineContent(assistant[0])).toBe('');
  expect(assistant[0].parts).toEqual([{ type: 'data-failed', data: { reason: 'empty' } }]);
});

it('forbids tools on the final step of the bounded loop', async () => {
  const { model } = harness('tool-loop-ten');
  const recorder = responseRecorder();
  await call(recorder);
  expect(recorder.status()).toBe(200);
  expect(model.doStreamCalls).toHaveLength(10);
  const last = model.doStreamCalls[model.doStreamCalls.length - 1] as any;
  expect(last.toolChoice).toEqual({ type: 'none' });
});

it('keeps an upstream timeout retryable instead of persisting a learner stop', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const { records, model } = harness('hang-empty');
    const recorder = responseRecorder();
    const request = call(recorder);
    await vi.waitFor(() => expect(model.doStreamCalls).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(25_001);
    await request;
    expect(recorder.output().match(/data-failed/g)).toHaveLength(1);
    expect(recorder.output()).not.toContain('"type":"abort"');
    expect(records.find(row => row.role === 'assistant')?.parts).toEqual([{ type: 'data-failed', data: { reason: 'provider' } }]);
    expect(JSON.stringify(records)).not.toContain('data-stopped');
  } finally {
    vi.useRealTimers();
  }
});

it('marks the user turn as stopped when the client disconnects before any text', async () => {
  const { records, model } = harness('hang-empty');
  const recorder = responseRecorder();
  const request = call(recorder);
  await vi.waitFor(() => expect(model.doStreamCalls).toHaveLength(1));
  recorder.disconnect();
  await request;
  const user = records.find((record) => record.role === 'user') as Record<string, any>;
  expect(user.parts).toContainEqual({ type: 'data-stopped', data: { reason: 'learner' } });
  expect(records.filter((record) => record.role === 'assistant')).toEqual([]);
  const retry = responseRecorder();
  await call(retry, {sessionId:undefined, messages:[user], retry:{userId:user.id}});
  expect(retry.status()).toBe(409);
  expect(model.doStreamCalls).toHaveLength(1);
});

it('persists partial text and a stopped marker when the client stops mid-stream', async () => {
  const { records } = harness('hang-text');
  const recorder = responseRecorder();
  const request = call(recorder);
  await vi.waitFor(() => expect(recorder.output()).toContain('已经生成的一段内容'));
  recorder.disconnect();
  await request;
  const assistant = records.find((record) => record.role === 'assistant') as Record<string, any>;
  expect(assistant.content).toBe('已经生成的一段内容');
  expect(assistant.parts).toContainEqual({ type: 'text', text: '已经生成的一段内容' });
  expect(assistant.parts).toContainEqual({ type: 'data-stopped', data: { reason: 'learner' } });
  expect(JSON.stringify(assistant.parts)).not.toContain('data-incomplete');
});

it('stores card parts as object references only', async () => {
  const { records } = harness('tool-once');
  const recorder = responseRecorder();
  await call(recorder);
  const assistant = records.find((record) => record.role === 'assistant') as Record<string, any>;
  expect(Array.isArray(assistant.parts)).toBe(true);
  expect(JSON.stringify(assistant.parts)).not.toContain('display');
});

it.each(['home', 'page:classwork:access-sample'])('preserves the transcript but drops detached class history for %s', async (source) => {
  const { model, records } = harness('natural-text', source);
  records.push(
    { role: 'user', content: 'Previous question', message_kind: 'text' },
    { role: 'assistant', content: 'PRIVATE-SAMPLE-REPLY', message_kind: 'text' },
  );
  const recorder = responseRecorder();
  await call(recorder, { source });
  expect(recorder.status()).toBe(200);
  let prompt = JSON.stringify((model.doStreamCalls[0] as any).prompt);
  expect(prompt).toContain('Which course is available?');
  expect(records[1].content).toBe('PRIVATE-SAMPLE-REPLY');
  if (planCPreview()) {
    expect(prompt).not.toContain('PRIVATE-SAMPLE-REPLY');
    const current = harness('natural-text',source,'PRIVATE-SAMPLE-REPLY');
    await call(responseRecorder(), { source, messages:[{ id:'original',role:'user',parts:[{ type:'text',text:'Previous question' }] }] });
    const saved = structuredClone(current.records);
    expect(saved.map(row=>row.content)).toEqual(['Previous question','PRIVATE-SAMPLE-REPLY']);
    expect(saved.map(row=>row.context_snapshot.replay)).toEqual([{version:1,ids:[]},{version:1,ids:[]}]);
    const next = responseRecorder();
    await call(next, { source });
    expect(next.status()).toBe(200);
    prompt = JSON.stringify((current.model.doStreamCalls[1] as any).prompt);
    expect(prompt).toContain('Which course is available?');
    expect(prompt.includes('Previous question')).toBe(source === 'home');
    expect(current.records.slice(0,2)).toEqual(saved);
  }
  expect(prompt.includes('PRIVATE-SAMPLE-REPLY')).toBe(source === 'home');
});
