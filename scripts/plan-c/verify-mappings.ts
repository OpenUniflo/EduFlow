/** Offline, synthetic SQL export from check-mappings.sh. The proof reader has no DB access. */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { decidePointMapping, type SourceProof } from "../../src/features/course/learningPoints/migration";

type Row = { proof: SourceProof; position: string; decision: string; reason: string | null; target: string | null };
const rows = JSON.parse(readFileSync(0, "utf8")) as Row[];
const expected = new Map([
  ["added", "reference"], ["edited", "copy"], ["unknown", "unverified-source"],
  ["forged", "unverified-source"], ["lowered", "unverified-copy"], ["wrong-copy", "unverified-copy"],
]);
for (const {proof, position, decision, reason, target} of rows) {
  const kind = position.split(":")[0];
  assert.equal(proof.positionKey, position);
  assert.equal(reason ?? decision, expected.get(kind));
  assert.ok(expected.delete(kind));
  const result = decidePointMapping([proof], proof.nodeId);
  assert.deepEqual([result.action, result.reason ?? null, result.targetRevisionId], [decision, reason, target], kind);
}
assert.equal(expected.size, 0);
console.log("A71: TypeScript and SQL agree on all positions, decisions, reasons and target revisions");
