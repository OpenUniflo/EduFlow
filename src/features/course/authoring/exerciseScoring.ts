import type { MicroLearningAnswer, MicroLearningPath } from "@/features/learning/micro/microLearning";
import type { Exercise } from "./exerciseDraft";

export type ChartKind = "bar" | "line" | "ring";
export type Rule = { id: string; note: string; feedback?: string; omitted?: string; chart?: ChartKind };
export type Scoring = { max: number; standard: string; rules: Rule[] };
export type TrialScore = { points: number | null; max: number };
type ScoreLine = { label: string; correct: boolean; group: "main" | "reason" | "criterion" };

export function scoreLines(step: Exercise): ScoreLine[] {
  const d = step.interaction, extra = step.exercise;
  const rows: ScoreLine[] = [];
  if (d?.type === "choice" || d?.type === "multiple-choice") {
    d.options.forEach((label, i) => rows.push({label, group:"main",
      correct: d.type === "choice" ? d.correctIndex === i : d.correctIndexes.includes(i)}));
  } else if (d?.type === "ordering") {
    d.correctOrder.forEach((label,i) => rows.push({label: (i+1)+" · "+label, group:"main",correct:true}));
  } else if (d?.type === "categorize" && extra?.type === "pair") {
    d.items.forEach((item,i) => rows.push({label:item.label+" → "+d.correctCategories[i],group:"main",correct:true}));
  }
  const guide=extra?.type==="judgment"?extra.reason:extra?.type==="scenario"?extra:undefined;
  if (guide && "reference" in guide) {
    guide.criteria.forEach(label=>rows.push({label,group:"criterion",correct:true}));
  } else if (guide) {
    guide.options.forEach((label,i)=>rows.push({label,group:"reason",correct:i===guide.correctIndex}));
  }
  return rows;
}

// Compile the small set of explicit, deterministic conditions supported by
// the preview. Keep private instructions out of the student-facing projection.
type Points = number | null;
type TrialRule = { chart?: ChartKind; feedback?: string; selected: Points; missed: Points };
export type TrialScoring = { max: number; rules: TrialRule[] };

function award(text: string | undefined, fallback: Points): Points {
  if (!text?.trim()) return fallback;
  const matches = [...text.matchAll(/(?:^|[，。；,：\s]|时)(给|加|扣)\s*(\d+(?:\.\d+)?)\s*分(?=$|[。；，,\s])/g)];
  if (matches.length !== 1 || /不给|不能给|如果|否则|若|或者|除非|只有|必须|前提|同时|仅当|满足/.test(text))
    return null;
  return Number(matches[0][2]) * (matches[0][1] === "扣" ? -1 : 1);
}

export function trialScoring(step: Exercise): TrialScoring | undefined {
  const s = step.scoring;
  if (!s) return step.trialScoring;
  const lines = scoreLines(step);
  const multi = step.interaction?.type === "multiple-choice";
  const unit = s.max / Math.max(1, lines.filter(l => l.correct).length);
  const defaults: Record<string, Points> = {right: unit, wrong: multi ? -unit : 0, missed: 0};
  const configured = new Set<string>();
  for (const part of s.standard.split(/[，。；,;\n]/)) {
    if (!/\d\s*分|给分|扣分|加分/.test(part)) continue;
    const match = part.trim().match(/^(?:每)?(答对|选对|答错|错选|选错|漏选)(?:一项|时)?\s*((?:给|加|扣)\s*\d+(?:\.\d+)?\s*分)$/);
    if (!match) {
      defaults.right = defaults.wrong = defaults.missed = null;
      break;
    }
    const kind = match[1] === "漏选" ? "missed" : match[1].endsWith("对") ? "right" : "wrong";
    defaults[kind] = configured.has(kind) ? null : award(match[2], null);
    configured.add(kind);
  }
  return {max: s.max, rules: lines.map((line, i) => {
    const rule = s.rules[i];
    return {
      selected: award(rule?.note, line.correct ? defaults.right : defaults.wrong),
      missed: multi && line.correct ? award(rule?.omitted, defaults.missed) : 0,
      chart: rule?.chart, feedback: rule?.feedback
    };
  })};
}

export function studentTrialPath(path: MicroLearningPath): MicroLearningPath {
  return {...path, units: path.units.map(unit => ({
    ...unit, steps: unit.steps.map((step: Exercise) => {
      if (!step.scoring) return step;
      const {scoring, ...visible} = step;
      return {...visible, trialScoring: trialScoring({...visible, scoring})};
    })
  }))};
}

export function scoringIssue(step: Exercise) {
  const s = step.scoring;
  if (!s) return;
  if (!Number.isFinite(s.max) || s.max <= 0 || s.max > 100) return "本题满分应大于 0 且不超过 100";
  const lines = scoreLines(step);
  if (s.rules.length !== lines.length || new Set(s.rules.map(r => r.id)).size !== lines.length)
    return "请核对每项的评分说明";
  const single = step.interaction?.type === "choice" && !step.exercise;
  const compiled = trialScoring(step)!;
  for (const [i, rule] of compiled.rules.entries()) {
    if ([rule.selected, rule.missed].some(value => value !== null && Math.abs(value) > s.max))
      return "第 " + (i+1) + " 项给分超出满分";
    if (single && rule.selected !== null &&
      (rule.selected < 0 || lines[i].correct !== (rule.selected === s.max)))
      return "第 " + (i+1) + " 项与正确答案冲突，只有正确选项可得满分";
  }
  if (s.rules.some(r => r.chart) && (!step.series || step.series.length > 24 || step.series.length < 2 ||
    step.series.some(n => !Number.isFinite(n) || n < 0) || !step.series.some(Boolean)))
    return "请填写 2 到 24 个非负数，不能全为零";
}

export function scoreTrial(step: Exercise, answer: MicroLearningAnswer, reason: string): TrialScore | undefined {
  const s = trialScoring(step), d = step.interaction;
  if (!s) return;
  const pending = {max: s.max, points: null};
  const lines = scoreLines(step);
  if (scoringIssue(step) || lines.some(r => r.group === "criterion")) return pending;
  const selected = Array.isArray(answer) ? answer : [];
  let total = 0;
  for (const [i,line] of lines.entries()) {
    const r = s.rules[i];
    const match = line.group === "reason" ? reason === line.label :
      d?.type === "multiple-choice" ? selected.some(v => v === i) :
      d?.type === "categorize" ? selected[i] === d.correctCategories[i] :
      d?.type === "ordering" ? selected[i] === d.correctOrder[i] : answer === line.label;
    const value = match ? r.selected : r.missed;
    if (value === null) return pending;
    total += value;
  }
  return {points: Math.min(s.max, Math.max(0, Math.round(total * 100) / 100)), max: s.max};
}
