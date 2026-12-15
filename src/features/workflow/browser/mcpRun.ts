import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

type Session = {
  client?: Client;
  queue: Promise<void>;
  context: string;
  lost: boolean;
};

// One instance per worker. Do not silently replay an operation on a new session.
export class McpRun {
  private sessions = new Map<string, Session>();
  private closed = false;
  async use<T>(
    id: string,
    context: string,
    signal: AbortSignal,
    create: () => Promise<Client>,
    invoke: (client: Client) => Promise<T>,
  ) {
    const slot: Session = this.sessions.get(id) ?? {
      queue: Promise.resolve(),
      context,
      lost: false,
    };
    this.sessions.set(id, slot);
    const result = slot.queue.then(async () => {
      signal.throwIfAborted();
      if (this.closed || slot.context !== context || slot.lost)
        throw Error("MCP 会话已变更，请核对后重新运行。");
      if (!slot.client) {
        const client = await create();
        if (this.closed) {
          await client.close();
          throw Error("本次运行已结束。");
        }
        slot.client = client;
      }
      try {
        return await invoke(slot.client);
      } catch (error) {
        slot.lost = true;
        await slot.client.close().catch(() => undefined);
        slot.client = undefined;
        throw error;
      }
    });
    slot.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  close() {
    this.closed = true;
    for (const slot of this.sessions.values())
      void slot.client?.close().catch(() => undefined);
    this.sessions.clear();
  }
}
