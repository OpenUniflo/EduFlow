import { describe, expect, it } from "vitest";
import { cell, selectRows, tableCsv } from "./resultRows";

describe("result table", () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({
    id: "row-" + String(i + 1).padStart(3, "0"),
    text: i % 3 ? "通过" : "复核",
    total: 120 - i,
  }));
  it("filters the full dataset and exports beyond the current page without mutating history", () => {
    const view = selectRows(rows, "复核", {
      column: "total",
      descending: false,
    });
    expect(view).toHaveLength(40);
    expect(view[0].total).toBe(3);
    expect(tableCsv(view, ["id", "text"]).split("\r\n")).toHaveLength(41);
    expect(selectRows(rows, "ROW-120")).toEqual([rows[119]]);
    expect(selectRows(rows, "")).toBe(rows);
    expect(rows[0].total).toBe(120);
  });
  it("quotes CSV, guards formulas in both headers and cells and preserves negative numbers", () => {
    expect(
      tableCsv(
        [{ a: 'a,"b"\nc', b: " =X", c: -4, d: "@x", e: null }],
        ["a", "b", "c", "d", "e", "-f"],
      ),
    ).toBe(
      '\ufeff"a","b","c","d","e","\'-f"\r\n"a,""b""\nc","\' =X","-4","\'@x","",""',
    );
    expect(cell({}, "constructor")).toBeUndefined();
  });
  it("sorts numbers and identifiers stably, keeping missing values last", () => {
    expect(
      selectRows([{ x: null }, { x: 2 }, { x: 12 }, { x: 2 }], "", {
        column: "x",
        descending: true,
      }).map((row) => row.x),
    ).toEqual([12, 2, 2, null]);
    expect(
      selectRows([{ x: "a10" }, { x: "a3" }], "", {
        column: "x",
        descending: false,
      })[0].x,
    ).toBe("a3");
  });
});
