import { describe, expect, it } from "vitest";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { bootstrapSql, prepareLocalBootstrap } from "./bootstrap.mjs";

describe("isolated empty database bootstrap", () => {
  it("preserves historical files and the original page and mapping assertions", async () => {
    const project = await prepareLocalBootstrap();
    try {
      const config = await readFile(join(project, "supabase/config.toml"), "utf8");
      expect(config).not.toContain("[remotes.");
      const dir = "supabase/migrations";
      const names = (await readdir(dir)).filter(name => name.endsWith(".sql"));
      const changed: string[] = [];
      for (const name of names) {
        const original = await readFile(join(dir, name), "utf8");
        const local = await readFile(join(project, dir, name), "utf8");
        if (local === original) continue;
        changed.push(name);
        expect(local).toContain("and not exists(select 1 from knowledge_nodes");
        expect(local).toContain("Verified co-occurrence source page missing");
        expect(local).toContain("Supporting source identity");
        expect(() => bootstrapSql(name, original + " ")).toThrow(/Unexpected/);
      }
      expect(changed).toEqual(["20260909103010_teaching_pattern_library_v1.sql"]);
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  });
});
