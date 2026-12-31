import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode, ElkPoint } from "elkjs/lib/elk-api";
import type { CourseSkillTreeEdge } from "@/features/course/types";
import type { CourseGraphData } from "../runtime/courseRuntime";
import type { CourseGraphProjection, CourseProjectionEdge, CourseProjectionNode } from "./courseGraphProjection";

export const KNOWLEDGE_CARD_WIDTH = 194;
export const KNOWLEDGE_CARD_HEIGHT = 108;
export const COMPANION_OFFSET_X = 12;
export const COMPANION_OFFSET_Y = 12;
export const ATOMIC_FOOTPRINT_WIDTH = KNOWLEDGE_CARD_WIDTH + COMPANION_OFFSET_X;
export const ATOMIC_FOOTPRINT_HEIGHT = KNOWLEDGE_CARD_HEIGHT + COMPANION_OFFSET_Y;
export const COURSE_ATOMIC_WIDTH = ATOMIC_FOOTPRINT_WIDTH;
export const COURSE_ATOMIC_HEIGHT = ATOMIC_FOOTPRINT_HEIGHT;
export const COURSE_CHAPTER_WIDTH = 232;
export const COURSE_CHAPTER_HEIGHT = 126;

const CHAPTER_HEADER_HEIGHT = 88;
const CHAPTER_PADDING_X = 28;
const CHAPTER_PADDING_BOTTOM = 28;
const MACRO_LAYER_GAP = 150;
const MACRO_NODE_GAP = 84;
const GRAPH_PADDING = 54;

export type ChapterMacroLayout = {
  chapterId: string;
  nodeId: string;
  layer: number;
  orderInLayer: number;
  x: number;
  y: number;
  collapsedWidth: number;
  collapsedHeight: number;
};

export type ChapterLocalLayout = {
  chapterId: string;
  width: number;
  height: number;
  nodes: Array<{ nodeId: string; x: number; y: number; width: number; height: number }>;
  edgePaths: Map<string, string>;
};

export type CourseLayoutNode = CourseProjectionNode & {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CourseLayoutEdge = CourseProjectionEdge & {
  path?: string;
  routing: "elk" | "react-flow";
};

export type CourseLayout = {
  nodes: CourseLayoutNode[];
  edges: CourseLayoutEdge[];
  width: number;
  height: number;
};

export type CourseLayoutBasis = {
  macro: ChapterMacroLayout[];
  locals: Map<string, ChapterLocalLayout>;
};

export type CoursePlaneChapter = {
  id: string;
  title: string;
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CoursePlaneNode = {
  id: string;
  chapterId: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CoursePlane = {
  nodes: Map<string, CoursePlaneNode>;
  chapters: CoursePlaneChapter[];
  width: number;
  height: number;
};

/**
 * Flatten the existing ELK course projection onto the Archive's front plane.
 * Chapter macros and each chapter's local Knowledge coordinates both come from
 * `getCourseLayoutBasis`; this function only adds the two offsets and centres
 * the result. It never runs another layout algorithm.
 */
export function projectCoursePlane(
  basis: CourseLayoutBasis,
  chapters: readonly { id: string; title: string; order: number }[]
): CoursePlane {
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter] as const));
  const nodes = new Map<string, CoursePlaneNode>();
  const planeChapters: CoursePlaneChapter[] = [];
  const expanded = new Set(chapters.map((chapter) => chapter.id));
  const chapterPositions = composeChapterPositions(basis, expanded);
  basis.macro
    .slice()
    .sort((left, right) => left.layer - right.layer || left.orderInLayer - right.orderInLayer || left.chapterId.localeCompare(right.chapterId))
    .forEach((macro) => {
      const chapter = chapterById.get(macro.chapterId);
      const local = basis.locals.get(macro.chapterId);
      const position = chapterPositions.get(macro.chapterId);
      if (!chapter || !local || !position) return;
      planeChapters.push({
        id: chapter.id,
        title: chapter.title,
        order: chapter.order,
        x: position.x,
        y: position.y,
        width: position.width,
        height: position.height
      });
      local.nodes.forEach((node) => {
        const id = node.nodeId.replace(/^knowledge:/, "");
        nodes.set(id, {
          id,
          chapterId: chapter.id,
          x: position.x + node.x,
          y: position.y + node.y,
          width: node.width,
          height: node.height
        });
      });
    });
  if (!planeChapters.length) return { nodes, chapters: [], width: 1, height: 1 };
  const minX = Math.min(...planeChapters.map((chapter) => chapter.x));
  const minY = Math.min(...planeChapters.map((chapter) => chapter.y));
  const maxX = Math.max(...planeChapters.map((chapter) => chapter.x + chapter.width));
  const maxY = Math.max(...planeChapters.map((chapter) => chapter.y + chapter.height));
  nodes.forEach((node) => { node.x -= minX; node.y -= minY; });
  planeChapters.forEach((chapter) => { chapter.x -= minX; chapter.y -= minY; });
  return { nodes, chapters: planeChapters, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}


/** The Archive course plane renders each Knowledge as a fixed world-space card. */
export const PLANE_CARD_WIDTH = 176;
export const PLANE_CARD_HEIGHT = 40;
export const PLANE_CHAPTER_HEADER = 56;
export const PLANE_CHAPTER_PADDING_X = 10;
export const PLANE_CHAPTER_PADDING_BOTTOM = 10;
export const PLANE_CHAPTER_GAP = 0;
/**
 * Compact plane pitch: card width + 20 keeps six columns inside the camera's
 * readable range (the edge columns are slightly farther away than the centre),
 * and card height + 16 keeps every row readable. This is deliberately tighter
 * than the course page tree, which has room for practice cards.
 */
export const PLANE_CARD_GAP = 16;

export type PlaneChapterLayout = {
  chapterId: string;
  width: number;
  height: number;
  nodes: Array<{ nodeId: string; x: number; y: number; width: number; height: number }>;
};

const planeLayeredOptions = {
  "org.eclipse.elk.algorithm": "layered",
  "org.eclipse.elk.direction": "DOWN",
  "org.eclipse.elk.edgeRouting": "ORTHOGONAL",
  "org.eclipse.elk.layered.layering.strategy": "NETWORK_SIMPLEX",
  "org.eclipse.elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
  "org.eclipse.elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "org.eclipse.elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "org.eclipse.elk.spacing.nodeNode": String(PLANE_CARD_GAP),
  "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": String(PLANE_CARD_GAP),
  "org.eclipse.elk.spacing.edgeNode": "18",
  "org.eclipse.elk.layered.spacing.edgeNodeBetweenLayers": "18"
};

/**
 * Lay out one chapter of the Archive course plane. The ELK input node size is
 * exactly the rendered card's world footprint, so the layout reserves room for
 * the card itself and same-plane cards cannot overlap. Chapters are composed
 * into columns by the caller.
 */
export async function buildPlaneChapterLayout(input: {
  preserveTeachingOrder?: boolean;
  chapterId: string;
  nodes: readonly { id: string; lesson: number }[];
  edges: readonly { id: string; source: string; target: string; relation: string }[];
}): Promise<PlaneChapterLayout> {
  const nodes = input.nodes.slice().sort((left, right) => left.lesson - right.lesson || left.id.localeCompare(right.id));
  const ids = new Set(nodes.map((node) => node.id));
  const edges = input.edges.filter((edge) => edge.relation !== "related" && ids.has(edge.source) && ids.has(edge.target));
  const graph: ElkNode = {
    id: `plane:${input.chapterId}`,
    children: nodes.map((node) => ({ id: `knowledge:${node.id}`, width: PLANE_CARD_WIDTH, height: PLANE_CARD_HEIGHT })),
    edges: edges.map((edge) => ({ id: edge.id, sources: [`knowledge:${edge.source}`], targets: [`knowledge:${edge.target}`] })),
    layoutOptions: {
      ...planeLayeredOptions,
      "org.eclipse.elk.padding": `[top=${PLANE_CHAPTER_HEADER},left=${PLANE_CHAPTER_PADDING_X},bottom=${PLANE_CHAPTER_PADDING_BOTTOM},right=${PLANE_CHAPTER_PADDING_X}]`
    }
  };
  const result = await elk.layout(graph);
  // ELK gives a dependency-aware vertical order. Compact each chapter into a
  // single column of full-size cards with the tight plane pitch: six columns
  // must stay close enough for the camera to keep card names readable. Every
  // reserved slot is still exactly one card footprint, so cards cannot overlap.
  const ordered = (result.children ?? []).slice().sort((left, right) => (left.y ?? 0) - (right.y ?? 0) || (left.x ?? 0) - (right.x ?? 0) || left.id.localeCompare(right.id));
  // ELK may permute independent siblings for crossing minimisation. Keep
  // explicit classroom ordering when the model already respects all edges.
  if(input.preserveTeachingOrder){
    const order=new Map(nodes.map((node,i)=>[node.id,i]));
    if(edges.every(e=>order.get(e.source)! < order.get(e.target)!)){
      ordered.sort((a,b)=>order.get(a.id.slice(10))!-order.get(b.id.slice(10))!);
    }
  }
  const planeNodes = ordered.map((node, index) => ({
    nodeId: node.id.replace(/^knowledge:/, ""),
    x: PLANE_CHAPTER_PADDING_X,
    y: PLANE_CHAPTER_HEADER + index * (PLANE_CARD_HEIGHT + PLANE_CARD_GAP),
    width: PLANE_CARD_WIDTH,
    height: PLANE_CARD_HEIGHT
  }));
  return {
    chapterId: input.chapterId,
    width: PLANE_CARD_WIDTH + PLANE_CHAPTER_PADDING_X * 2,
    height: PLANE_CHAPTER_HEADER + planeNodes.length * PLANE_CARD_HEIGHT + Math.max(0, planeNodes.length - 1) * PLANE_CARD_GAP + PLANE_CHAPTER_PADDING_BOTTOM,
    nodes: planeNodes
  };
}

/** Share in-flight layout work, but never replay a failed attempt on retry. */
export function cachedLayout<T>(cache: Map<string, Promise<T>>, key: string, compute: () => Promise<T>, limit = Infinity) {
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = compute();
  if (cache.size >= limit) cache.delete(cache.keys().next().value!);
  cache.set(key, pending);
  pending.catch(() => {
    // An invalidation or eviction may already have installed a newer request.
    if (cache.get(key) === pending) cache.delete(key);
  });
  return pending;
}

const planeBasisPromises = new Map<string, Promise<PlaneChapterLayout[]>>();

export function getCoursePlaneBasis(graphData: CourseGraphData) {
  const key = `${getCourseLayoutCacheKey(graphData.courseId, graphData.revision)}:plane`;
  return cachedLayout(planeBasisPromises, key, () => Promise.all(graphData.chapters.map((chapter) => buildPlaneChapterLayout({
    chapterId: chapter.id,
    nodes: graphData.knowledgeNodes.filter((node) => node.chapterId === chapter.id),
    edges: graphData.knowledgeEdges
  }))));
}

const elk = new ELK();
const basisPromises = new Map<string, Promise<CourseLayoutBasis>>();

export function getCourseLayoutCacheKey(courseId: string, revision: string) {
  return `${courseId}:${revision}`;
}

const layeredOptions = {
  "org.eclipse.elk.algorithm": "layered",
  "org.eclipse.elk.direction": "RIGHT",
  "org.eclipse.elk.edgeRouting": "ORTHOGONAL",
  "org.eclipse.elk.layered.layering.strategy": "NETWORK_SIMPLEX",
  "org.eclipse.elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
  "org.eclipse.elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "org.eclipse.elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "org.eclipse.elk.spacing.nodeNode": "76",
  "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": "130",
  "org.eclipse.elk.spacing.edgeNode": "34",
  "org.eclipse.elk.layered.spacing.edgeNodeBetweenLayers": "42"
};

function pointsToPath(points: ElkPoint[]) {
  if (!points.length) return "";
  return points.map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join(" ");
}

function sectionPath(edge: ElkExtendedEdge, offsetX = 0, offsetY = 0) {
  return (edge.sections ?? []).map((section) => pointsToPath([
    { x: section.startPoint.x + offsetX, y: section.startPoint.y + offsetY },
    ...(section.bendPoints ?? []).map((point) => ({ x: point.x + offsetX, y: point.y + offsetY })),
    { x: section.endPoint.x + offsetX, y: section.endPoint.y + offsetY }
  ])).join(" ");
}

function edgeToElk(edge: { id: string; source: string; target: string }): ElkExtendedEdge {
  return { id: edge.id, sources: [edge.source], targets: [edge.target] };
}

function knowledgeProjectionEdge(edge: CourseSkillTreeEdge): CourseProjectionEdge {
  return {
    id: edge.id,
    source: `knowledge:${edge.source}`,
    target: `knowledge:${edge.target}`,
    kind: "knowledge",
    relation: edge.relation,
    sourceKind: "knowledge",
    supportCount: 1,
    strength: edge.strength,
    sourceEdge: edge
  };
}

async function buildMacroLayout(graphData: CourseGraphData) {
  const macroEdges: CourseProjectionEdge[] = graphData.chapterEdges.map((edge) => ({
    id: edge.id,
    source: `chapter:${edge.source}`,
    target: `chapter:${edge.target}`,
    kind: "chapter",
    relation: edge.primaryRelation,
    sourceKind: edge.sourceKind,
    supportCount: edge.supportCount,
    sourceEdge: edge
  }));
  const graph: ElkNode = {
    id: "course-macro",
    children: graphData.chapters
      .slice()
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .map((chapter) => ({ id: `chapter:${chapter.id}`, width: COURSE_CHAPTER_WIDTH, height: COURSE_CHAPTER_HEIGHT })),
    edges: macroEdges.map(edgeToElk),
    layoutOptions: { ...layeredOptions, "org.eclipse.elk.padding": `[top=${GRAPH_PADDING},left=${GRAPH_PADDING},bottom=${GRAPH_PADDING},right=${GRAPH_PADDING}]` }
  };
  const result = await elk.layout(graph);
  const children = result.children ?? [];
  const layerXs = Array.from(new Set(children.map((node) => Math.round(node.x ?? 0)))).sort((left, right) => left - right);
  const macro: ChapterMacroLayout[] = [];
  layerXs.forEach((layerX, layer) => {
    children
      .filter((node) => Math.abs((node.x ?? 0) - layerX) < 2)
      .sort((left, right) => (left.y ?? 0) - (right.y ?? 0) || left.id.localeCompare(right.id))
      .forEach((node, orderInLayer) => macro.push({
        chapterId: node.id.replace("chapter:", ""),
        nodeId: node.id,
        layer,
        orderInLayer,
        x: node.x ?? 0,
        y: node.y ?? 0,
        collapsedWidth: COURSE_CHAPTER_WIDTH,
        collapsedHeight: COURSE_CHAPTER_HEIGHT
      }));
  });
  return { macro };
}

export async function buildChapterLocalLayout(graphData: CourseGraphData, chapterId: string): Promise<ChapterLocalLayout> {
  const nodes = graphData.knowledgeNodes
    .filter((node) => node.chapterId === chapterId)
    .sort((left, right) => left.lesson - right.lesson || left.id.localeCompare(right.id));
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = graphData.knowledgeEdges
    .filter((edge) => edge.relation !== "related" && nodeIds.has(edge.source) && nodeIds.has(edge.target))
    .map(knowledgeProjectionEdge);
  const graph: ElkNode = {
    id: `chapter:${chapterId}:local`,
    children: nodes.map((node) => ({ id: `knowledge:${node.id}`, width: COURSE_ATOMIC_WIDTH, height: COURSE_ATOMIC_HEIGHT })),
    edges: edges.map(edgeToElk),
    layoutOptions: {
      ...layeredOptions,
      "org.eclipse.elk.padding": `[top=${CHAPTER_HEADER_HEIGHT},left=${CHAPTER_PADDING_X},bottom=${CHAPTER_PADDING_BOTTOM},right=${CHAPTER_PADDING_X}]`,
      "org.eclipse.elk.spacing.nodeNode": "42",
      "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": "74"
    }
  };
  const result = await elk.layout(graph);
  return {
    chapterId,
    width: Math.max(COURSE_CHAPTER_WIDTH, result.width ?? COURSE_CHAPTER_WIDTH),
    height: Math.max(COURSE_CHAPTER_HEIGHT, result.height ?? COURSE_CHAPTER_HEIGHT),
    nodes: (result.children ?? []).map((node) => ({
      nodeId: node.id,
      x: node.x ?? 0,
      y: node.y ?? 0,
      width: node.width ?? COURSE_ATOMIC_WIDTH,
      height: node.height ?? COURSE_ATOMIC_HEIGHT
    })),
    edgePaths: new Map((result.edges ?? []).map((edge) => [edge.id, sectionPath(edge)]))
  };
}

async function buildCourseLayoutBasis(graphData: CourseGraphData): Promise<CourseLayoutBasis> {
  const [macroResult, localResults] = await Promise.all([
    buildMacroLayout(graphData),
    Promise.all(graphData.chapters.map((chapter) => buildChapterLocalLayout(graphData, chapter.id)))
  ]);
  return {
    ...macroResult,
    locals: new Map(localResults.map((local) => [local.chapterId, local]))
  };
}

export function getCourseLayoutBasis(graphData: CourseGraphData) {
  const key = getCourseLayoutCacheKey(graphData.courseId, graphData.revision);
  return cachedLayout(basisPromises, key, () => buildCourseLayoutBasis(graphData));
}

export function clearCourseLayoutCache(courseId?: string) {
  if (!courseId) {
    basisPromises.clear();
    planeBasisPromises.clear();
    return;
  }
  Array.from(basisPromises.keys()).filter((key) => key.startsWith(`${courseId}:`)).forEach((key) => basisPromises.delete(key));
  Array.from(planeBasisPromises.keys()).filter((key) => key.startsWith(`${courseId}:`)).forEach((key) => planeBasisPromises.delete(key));
}

function composeChapterPositions(basis: CourseLayoutBasis, expandedIds: Set<string>) {
  const sizeById = new Map(basis.macro.map((macro) => {
    const local = basis.locals.get(macro.chapterId);
    const expanded = expandedIds.has(macro.chapterId);
    return [macro.chapterId, {
      width: expanded ? local?.width ?? COURSE_CHAPTER_WIDTH : COURSE_CHAPTER_WIDTH,
      height: expanded ? local?.height ?? COURSE_CHAPTER_HEIGHT : COURSE_CHAPTER_HEIGHT
    }];
  }));
  const layerIndexes = Array.from(new Set(basis.macro.map((macro) => macro.layer))).sort((left, right) => left - right);
  const layerLeft = new Map<number, number>();
  let cursorX = Math.min(...basis.macro.map((macro) => macro.x));
  layerIndexes.forEach((layer) => {
    layerLeft.set(layer, cursorX);
    const width = Math.max(...basis.macro.filter((macro) => macro.layer === layer).map((macro) => sizeById.get(macro.chapterId)?.width ?? COURSE_CHAPTER_WIDTH));
    cursorX += width + MACRO_LAYER_GAP;
  });

  const positions = new Map<string, { x: number; y: number; width: number; height: number }>();
  layerIndexes.forEach((layer) => {
    const entries = basis.macro.filter((macro) => macro.layer === layer).sort((left, right) => left.orderInLayer - right.orderInLayer);
    const desiredCenters = entries.map((entry) => entry.y + entry.collapsedHeight / 2);
    const centers: number[] = [];
    entries.forEach((entry, index) => {
      const height = sizeById.get(entry.chapterId)?.height ?? COURSE_CHAPTER_HEIGHT;
      if (!index) centers.push(desiredCenters[index]);
      else {
        const previous = entries[index - 1];
        const previousHeight = sizeById.get(previous.chapterId)?.height ?? COURSE_CHAPTER_HEIGHT;
        centers.push(Math.max(desiredCenters[index], centers[index - 1] + previousHeight / 2 + MACRO_NODE_GAP + height / 2));
      }
    });
    const desiredMean = desiredCenters.reduce((sum, value) => sum + value, 0) / Math.max(1, desiredCenters.length);
    const actualMean = centers.reduce((sum, value) => sum + value, 0) / Math.max(1, centers.length);
    const shift = desiredMean - actualMean;
    entries.forEach((entry, index) => {
      const size = sizeById.get(entry.chapterId) ?? { width: COURSE_CHAPTER_WIDTH, height: COURSE_CHAPTER_HEIGHT };
      positions.set(entry.chapterId, { x: layerLeft.get(layer) ?? entry.x, y: centers[index] + shift - size.height / 2, ...size });
    });
  });

  const minX = Math.min(...Array.from(positions.values(), (position) => position.x));
  const minY = Math.min(...Array.from(positions.values(), (position) => position.y));
  const offsetX = minX < GRAPH_PADDING ? GRAPH_PADDING - minX : 0;
  const offsetY = minY < GRAPH_PADDING ? GRAPH_PADDING - minY : 0;
  positions.forEach((position, id) => positions.set(id, { ...position, x: position.x + offsetX, y: position.y + offsetY }));
  return positions;
}

export function composeCourseChapterPositions(basis: CourseLayoutBasis, expandedIds: ReadonlySet<string>) {
  return composeChapterPositions(basis, new Set(expandedIds));
}

export async function layoutCourseGraph(graphData: CourseGraphData, projection: CourseGraphProjection): Promise<CourseLayout> {
  const basis = await getCourseLayoutBasis(graphData);
  const expandedIds = new Set(projection.nodes.filter((node) => node.kind === "chapter" && node.expanded).map((node) => node.chapter!.id));
  const chapterPositions = composeChapterPositions(basis, expandedIds);
  const projectionById = new Map(projection.nodes.map((node) => [node.id, node]));
  const nodes: CourseLayoutNode[] = [];

  projection.nodes.filter((node) => node.kind === "chapter").forEach((node) => {
    const position = chapterPositions.get(node.chapter!.id);
    nodes.push({
      ...node,
      x: position?.x ?? 0,
      y: position?.y ?? 0,
      width: position?.width ?? COURSE_CHAPTER_WIDTH,
      height: position?.height ?? COURSE_CHAPTER_HEIGHT
    });
  });
  projection.nodes.filter((node) => node.kind === "knowledge" && node.parentId).forEach((node) => {
    const local = basis.locals.get(node.knowledge!.chapterId);
    const localNode = local?.nodes.find((item) => item.nodeId === node.id);
    nodes.push({
      ...node,
      x: localNode?.x ?? CHAPTER_PADDING_X,
      y: localNode?.y ?? CHAPTER_HEADER_HEIGHT,
      width: localNode?.width ?? COURSE_ATOMIC_WIDTH,
      height: localNode?.height ?? COURSE_ATOMIC_HEIGHT
    });
  });

  const edges = projection.edges.map<CourseLayoutEdge>((edge) => {
    if (edge.kind === "chapter") {
      return {
        ...edge,
        routing: "react-flow"
      };
    }
    const source = projectionById.get(edge.source);
    const target = projectionById.get(edge.target);
    const sameChapter = source?.parentId && source.parentId === target?.parentId;
    if (!sameChapter || !source?.knowledge) return { ...edge, routing: "react-flow" };
    const chapterPosition = chapterPositions.get(source.knowledge.chapterId);
    const localPath = basis.locals.get(source.knowledge.chapterId)?.edgePaths.get(edge.id);
    return {
      ...edge,
      path: localPath && chapterPosition ? localPath.replace(/([ML])(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_match, command: string, x: string, y: string) => `${command}${Number(x) + chapterPosition.x} ${Number(y) + chapterPosition.y}`) : undefined,
      routing: localPath ? "elk" : "react-flow"
    };
  });

  const width = Math.max(...nodes.filter((node) => node.kind === "chapter").map((node) => node.x + node.width), 1200) + GRAPH_PADDING;
  const height = Math.max(...nodes.filter((node) => node.kind === "chapter").map((node) => node.y + node.height), 720) + GRAPH_PADDING;
  return { nodes, edges, width, height };
}
