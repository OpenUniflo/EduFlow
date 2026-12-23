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

it("separates the previous schema from the upgrade without any linked project",async()=>{
  const project=await prepareLocalBootstrap({upgrade:true});
  try {
    const config=await readFile(join(project,"supabase/config.toml"),"utf8");
    expect(config).toContain('project_id = "eduflow-plan-c-upgrade"');
    expect(config).toContain("port = 56322");
    expect(config).not.toContain("[remotes.");
    const files=await readdir(join(project,"supabase/migrations"));
    expect(files).toHaveLength(220);
    expect(files.sort()[files.length-1]).toBe("20261216001000_classwork_artifacts.sql");
    expect((await readdir(join(project,"candidate"))).sort()[0]).toBe("20261222152709_learning_point_migration_ledger.sql");
  } finally {
    await rm(project,{recursive:true,force:true});
  }
});

it.each([
  [false, "bootstrap", "57322"],
  [true, "upgrade", "58322"],
] as const)("prepares a separate local instance for upgrade=%s", async (upgrade, name, port) => {
  const project = await prepareLocalBootstrap({ upgrade, instance: "42" });
  try {
    const config = await readFile(join(project, "supabase/config.toml"), "utf8");
    expect(config).toContain(`project_id = "eduflow-plan-c-${name}-42"`);
    expect(config).toContain(`port = ${port}`);
    expect(config).not.toContain("[remotes.");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

it("rejects arbitrary local targets", async () => {
  for (const instance of ["../example", "remote", "123456789", "1\n", "1:54322"]) {
    await expect(prepareLocalBootstrap({ instance })).rejects.toThrow("Invalid local instance");
  }
});
