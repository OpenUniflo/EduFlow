import { afterEach, expect, it, vi } from "vitest";
import { databaseReadFetch } from "./databaseReadFetch";

const gateway = "http://127.0.0.1:4100";
const database = "http://127.0.0.1:4101";
afterEach(() => vi.unstubAllGlobals());

it("keeps authorization, cancellation and encoded filters on a direct read", async () => {
  const call = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", call);
  const send = databaseReadFetch(gateway, database)!;
  const tail = "table?select=a%2Cb&range=gte.2";
  for (const method of ["GET", "HEAD"]) {
    const options = { method, headers: { Authorization: "Bearer sample" }, signal: new AbortController().signal };
    await send(new URL(gateway + "/rest/v1/" + tail), options);
    expect(call).toHaveBeenLastCalledWith(database + "/" + tail, options);
  }
});

it("preserves other routes, writes, external origins, and Request objects", async () => {
  const call = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", call);
  const send = databaseReadFetch(gateway, database)!;
  const read = gateway + "/rest/v1/table";
  for (const [input, method] of [[read, "PATCH"], [read, "POST"], [read, "DELETE"], [gateway + "/auth/v1/user", "GET"],
    [gateway + "/storage/v1/object", "GET"], ["https://sample.invalid/rest/v1/table", "GET"], [new Request(read), "GET"]] as const) {
    await send(input, { method });
    expect(call).toHaveBeenLastCalledWith(input, { method });
  }
});

it("activates only when both configured origins are loopback services", () => {
  expect(databaseReadFetch("https://sample.invalid")).toBeUndefined();
  expect(() => databaseReadFetch(gateway, "http://other.invalid")).toThrow();
  expect(() => databaseReadFetch("https://other.invalid", database)).toThrow();
  expect(() => databaseReadFetch(gateway, database + "/other")).toThrow();
});
