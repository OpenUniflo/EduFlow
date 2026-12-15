import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./query.js";
import { ApiError } from "./http.js";

type Round = { roundId: string; roundNumber: number; roundOpenedAt: string };
export async function classRounds(db: SupabaseClient, ids: string[]) {
  const rounds = new Map<string, Round>();
  const unique = [...new Set(ids)];
  for (let offset = 0; offset < unique.length; offset += 80) {
    const rows = await allRows(
      db
        .from("class_task_rounds")
        .select("round_id,ordinal,opened_at")
        .in("round_id", unique.slice(offset, offset + 80))
        .order("round_id"),
      "Read assignment rounds",
    );
    for (const row of rows) {
      const roundId = String(row.round_id);
      rounds.set(roundId, {
        roundId,
        roundNumber: Number(row.ordinal),
        roundOpenedAt: String(row.opened_at),
      });
    }
  }
  return (id: string) => {
    const round = rounds.get(id);
    if (!round)
      throw new ApiError(409, "round_changed", "发放记录已更新，请刷新重试。");
    return round;
  };
}
