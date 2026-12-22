import { expect, it } from "vitest";
import { compareHistory } from "./migration-history";
const rows = [
  "20261215000000",
  "20261216001000",
  "20261217100000",
  "20261218100000",
];
const files = rows.map((v) => v + "_change.sql");
const check = (vs: string[]) => compareHistory(files, vs.join("\r\n") + "\r\n");
it("lists only the unapplied tail after the baseline", () => {
  expect(check(rows.slice(0, 2))).toMatchObject({
    status: "pending",
    pending: files.slice(2),
    hostedWrites: false,
  });
  expect(check(rows)).toMatchObject({ status: "current", pending: [] });
});
it("stops before the baseline and with missing, reordered, duplicate or unknown versions", () => {
  expect(check(rows.slice(0, 1))).toMatchObject({
    status: "before-baseline",
    pending: [],
  });
  for (const invalid of [
    [rows[0], rows[2]],
    rows.slice().reverse(),
    [...rows, rows[3]],
    [...rows, "20261219100000"],
  ])
    expect(check(invalid)).toMatchObject({ status: "diverged", pending: [] });
  expect(() => check([])).toThrow();
  expect(() => check(["unexpected"])).toThrow(
    /^Expected ordered migration versions$/,
  );
});
