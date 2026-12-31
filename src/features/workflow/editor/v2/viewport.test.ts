import { describe, expect, it } from "vitest";
import { overviewFitOptions, overviewRegion, clearRunOverlay, viewportShowsBounds } from "./viewport";

const stage = { left: 0, top: 0, right: 1440, bottom: 770 };

describe("viewportShowsBounds", () => {
  it("accepts a viewport with every node inside the padded canvas", () => {
    expect(viewportShowsBounds({ x: 80, y: 120, zoom: 1 }, { x: 80, y: 120, width: 1000, height: 300 }, stage)).toBe(true);
  });

  it("rejects the acceptance viewport whose right nodes are cut off", () => {
    expect(viewportShowsBounds({ x: 648, y: 183, zoom: 1 }, { x: 80, y: 120, width: 1752, height: 500 }, stage)).toBe(false);
  });

  it("rejects clipped top or bottom edges and invalid zoom", () => {
    expect(viewportShowsBounds({ x: 0, y: 0, zoom: 1 }, { x: 2, y: 2, width: 100, height: 100 }, stage)).toBe(false);
    expect(viewportShowsBounds({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 100, width: 100, height: 1000 }, stage)).toBe(false);
    expect(viewportShowsBounds({ x: 0, y: 0, zoom: 0 }, { x: 100, y: 100, width: 1, height: 1 }, stage)).toBe(false);
  });
});

describe("run overlay clearance", () => {
  const step = { left: 360, top: 125, right: 560, bottom: 310 };
  const end = { left: 620, top: 150, right: 685, bottom: 220 };
  it("moves the whole flow by just the overlap, never when already clear", () => {
    expect(clearRunOverlay([step, end], step, stage)).toEqual({dx:0,dy:0});
    expect(clearRunOverlay([step, end], step, {...stage, right:600,bottom:300})).toEqual({dx:-85,dy:-10});
  });
  it("keeps the active step and exit visible if the whole flow cannot fit", () => {
    expect(clearRunOverlay([{...step,left:-100},step,end], step, {...stage,right:500})).toEqual({dx:-185,dy:0});
  });
  it("prioritizes the step on an oversized graph", () => {
    expect(clearRunOverlay([step, end, {...step,left:-100}], step, {...stage, right:500})).toEqual({dx:-60,dy:0});
  });
});

it("uses the free canvas area without subtracting a docked inspector twice",()=>{
  const toolbar={left:60,right:450,top:712,bottom:754};
  const side={left:1060,right:1440,top:0,bottom:770};
  expect(overviewRegion(stage,side,undefined,toolbar)).toEqual({width:1060,height:712,offset:0});
  expect(overviewRegion({...stage,right:1000},side,undefined,toolbar)).toEqual({width:1000,height:712,offset:0});
  expect(overviewRegion(stage,side,{left:80,top:520,right:930,bottom:770},toolbar)).toEqual({width:1060,height:520,offset:0});
  const short={left:0,right:844,top:102,bottom:390};
  expect(overviewRegion(short,undefined,undefined,{...toolbar,top:262},
    [{left:17,right:247,top:120,bottom:159},{left:720,right:832,top:116,bottom:177}]))
    .toEqual({width:844,height:85,offset:75});
  expect(overviewFitOptions.minZoom).toBeLessThanOrEqual(0.08);
});
