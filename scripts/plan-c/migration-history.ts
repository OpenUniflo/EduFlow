import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const baseline = "20261216001000";

/** Input is one ordered migration version per line. Never echo input on error.
 * An uninterrupted version prefix is necessary but cannot establish isolation,
 * prove statement equality, or authorize applying any migration. */
export function compareHistory(files: string[], input: string) {
  const versions = files.map((file) => file.match(/^(\d{14})_.+\.sql$/)?.[1]);
  if (
    versions.some((v) => !v) ||
    new Set(versions).size !== files.length ||
    !versions.includes(baseline) ||
    files.some((file, i) => i > 0 && file <= files[i - 1])
  )
    throw Error("Invalid local history");
  const rows = input.trim().split(/\r?\n/);
  if (!rows.every((v) => /^\d{14}$/.test(v)))
    throw Error("Expected ordered migration versions");
  const mismatch = rows.findIndex((v, i) => v !== versions[i]);
  const completeBase = mismatch < 0 && rows.includes(baseline);
  return {
    status:
      mismatch >= 0
        ? "diverged"
        : !completeBase
          ? "before-baseline"
          : rows.length === versions.length
            ? "current"
            : "pending",
    appliedCount: rows.length,
    firstMismatch: mismatch >= 0 ? mismatch + 1 : null,
    pending: completeBase ? files.slice(rows.length) : [],
    hostedWrites: false,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const files = readdirSync(
      new URL("../../supabase/migrations/", import.meta.url),
    )
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const report = compareHistory(files, readFileSync(0, "utf8"));
    console.log(JSON.stringify(report, null, 2));
    if (report.status !== "current")
      process.exitCode = report.status === "pending" ? 2 : 1;
  } catch {
    console.error(
      "Migration history unavailable or invalid. No database changes made.",
    );
    process.exitCode = 1;
  }
}
