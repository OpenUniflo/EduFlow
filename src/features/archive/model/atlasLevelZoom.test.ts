import { describe, expect, it } from "vitest";
import { atlasLevelCameraDistance, atlasLevelLimits } from "./atlasLevelZoom";

describe("Atlas level camera distance", () => {
  it("moves far for Domains, mid for topics and near for Knowledge", () => {
    const limits = { min: 1, max: 10_000 };
    expect(atlasLevelCameraDistance(0, 1_000, limits)).toBe(2_350);
    expect(atlasLevelCameraDistance(1, 1_000, limits)).toBe(1_200);
    expect(atlasLevelCameraDistance(2, 1_000, limits)).toBe(720);
  });

  it("keeps every layer reachable on a sparse map without tightening ordinary limits", () => {
    const wide = { minDistance: 10, maxDistance: 900 };
    expect(atlasLevelLimits(wide, 200)).toEqual(wide);
    const { minDistance: min, maxDistance: max } = atlasLevelLimits({minDistance: 330, maxDistance: 405}, 200);
    expect(([0,1,2] as const).map(level => atlasLevelCameraDistance(level, 200, {min,max})))
      .toEqual([470, 240, 144]);
  });

  it("respects the camera limits and never produces a zero distance", () => {
    expect(atlasLevelCameraDistance(0, 0, { min: 50, max: 900 })).toBe(50);
    expect(atlasLevelCameraDistance(2, 0, { min: 50, max: 900 })).toBe(50);
    expect(atlasLevelCameraDistance(0, 10_000, { min: 50, max: 900 })).toBe(900);
  });
});
