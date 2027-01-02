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

// Virtual defaults keep opening a guide or trying an answer out of edit history.
// On the first mutation these identities travel with the rows, even on undo.
export function scoringFor(step: Exercise): Scoring {
  if (step.scoring) return step.scoring;
  const lines = scoreLines(step);
  return {
    max: step.interaction?.type === "choice" ? 2 : Math.max(1, lines.filter(l=>l.correct).length),
    standard: "", rules: lines.map((_,i)=>({id:step.id+"-item-"+i,note:""}))
  };
}

export function hasGuidance(step: Exercise) {
  return !!(step.scoring?.standard.trim() || step.scoring?.rules.some(r=>r.note.trim()||r.omitted?.trim()));
}

// Compile the small set of explicit, deterministic conditions supported by
// the preview. Keep private instructions out of the student-facing projection.
type Points = number | null;
type Cue = "trace"|"scope"|"evidence"|"contrast"|"ask"|"example"|"encourage";
function cue(text?: string): Cue | undefined {
  if(!text) return;
  if(/追溯|操作人|责任人/.test(text)) return "trace";
  if(/授权|权限|许可/.test(text)) return "scope";
  if(/依据|举证|证据|原话/.test(text)) return "evidence";
  if(/比较|对比|区别|区分/.test(text)) return "contrast";
  if(/举例|例子|类比/.test(text)) return "example";
  if(/问|引导|启发|别直接|不要直接/.test(text)) return "ask";
  if(/肯定|鼓励|表扬/.test(text)) return "encourage";
}
type TrialRule = { cue?: Cue; omittedCue?: Cue; chart?: ChartKind; feedback?: string; selected: Points; missed: Points };
export type TrialScoring = { cue?: Cue; max: number; rules: TrialRule[] };

function award(text: string | undefined, fallback: Points): Points {
  const parts = text?.split(/[。；;\n]/).filter(part=>/(?:\d|[一二三四五半满零给得扣加减计])\s*分/.test(part));
  if (!parts?.length) return fallback;
  if (parts.length !== 1 || /不能给|如果|否则|若|或者|除非|只有|必须|前提|同时|仅当|满足/.test(parts[0])) return null;
  const statement = parts[0].trim();
  if (/^(?:选这项|选中|答错|此项)?(?:不给分|不得分|不计分)$/.test(statement)) return 0;
  const match = statement.match(/(?:^|[，,：\s]|时|项|理由|选中)(给|加|扣|得)\s*(\d+(?:\.\d+)?)\s*分$/);
  if (!match || /分/.test(statement.slice(0,match.index))) return null;
  return Number(match[2]) * (match[1] === "扣" ? -1 : 1);
}

export function trialScoring(step: Exercise): TrialScoring | undefined {
  const lines = scoreLines(step);
  if (!step.scoring && (step.trialScoring || !lines.length)) return step.trialScoring;
  const s = scoringFor(step);
  const multi = step.interaction?.type === "multiple-choice";
  const judgment = step.exercise?.type==="judgment";
  const unit = judgment ? s.max/2 : s.max / Math.max(1, lines.filter(l => l.correct).length);
  const criteria = lines.filter(l=>l.group==="criterion").length;
  const defaults: Record<string, Points> = {right: unit, wrong: multi ? -unit : 0, missed: 0};
  const configured = new Set<string>();
  for (const part of s.standard.split(/[，。；,;\n]/)) {
    if (!/\d\s*分|给分|扣分|加分/.test(part)) continue;
    const halves=part.trim().match(/^判断和理由各\s*(\d+(?:\.\d+)?)\s*分$/);
    if(judgment && halves && Number(halves[1])===unit) continue;
    const match = part.trim().match(/^(?:每)?(答对|选对|答错|错选|选错|漏选)(?:一项|时)?\s*((?:给|加|扣|得)\s*\d+(?:\.\d+)?\s*分)$/);
    if (!match) {
      defaults.right = defaults.wrong = defaults.missed = null;
      break;
    }
    const kind = match[1] === "漏选" ? "missed" : match[1].endsWith("对") ? "right" : "wrong";
    defaults[kind] = configured.has(kind) ? null : award(match[2], null);
    configured.add(kind);
  }
  return {max: s.max, cue:cue(s.standard), rules: lines.map((line, i) => {
    const rule = s.rules[i];
    const correct = judgment && line.group==="criterion" && defaults.right!==null ? defaults.right / criteria : defaults.right;
    return {
      selected: award(rule?.note, line.correct ? correct : defaults.wrong),
      missed: multi && line.correct ? award(rule?.omitted, defaults.missed) : 0,
      cue: cue(rule?.note), omittedCue: cue(rule?.omitted), chart: rule?.chart, feedback: rule?.feedback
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
    if (step.exercise?.type==="judgment" && lines[i].group!=="criterion" && rule.selected!==null &&
        (rule.selected<0 || (!lines[i].correct && rule.selected>=s.max/2) || (lines[i].correct && rule.selected!==s.max/2)))
      return "第 " + (i+1) + " 项与判断或理由的正确答案冲突";
    if (single && rule.selected !== null &&
      (rule.selected < 0 || lines[i].correct !== (rule.selected === s.max)))
      return "第 " + (i+1) + " 项与正确答案冲突，只有正确选项可得满分";
  }
  if (s.rules.some(r => r.chart) && (!step.series || step.series.length > 24 || step.series.length < 2 ||
    step.series.some(n => !Number.isFinite(n) || n < 0) || !step.series.some(Boolean)))
    return "请填写 2 到 24 个非负数，不能全为零";
}

export function matchedItems(step: Exercise, answer: MicroLearningAnswer, reason: string) {
  const d = step.interaction, selected = Array.isArray(answer) ? answer : [];
  return scoreLines(step).map((line,i) => {
    if (line.group === "criterion") return reason.trim().includes(line.label.trim());
    if (line.group === "reason") return reason === line.label;
    if (d?.type === "multiple-choice") return selected.some(v => v === i);
    if (d?.type === "categorize") return selected[i] === d.correctCategories[i];
    if (d?.type === "ordering") return selected[i] === d.correctOrder[i];
    return answer === line.label;
  });
}

export function scoreTrial(step: Exercise, answer: MicroLearningAnswer, reason: string): TrialScore | undefined {
  const s = trialScoring(step);
  if (!s) return;
  const pending = {max: s.max, points: null};
  const lines = scoreLines(step);
  const matches = matchedItems(step,answer,reason);
  if (scoringIssue(step)) return pending;
  const extra = step.exercise;
  const rubric = extra?.type === "scenario" ? extra : extra?.type === "judgment" ? extra.reason : undefined;
  const exact = rubric && "reference" in rubric && reason.trim() === rubric.reference.trim();
  let total = 0;
  for (const [i,line] of lines.entries()) {
    const r = s.rules[i];
    if (line.group === "criterion" && !exact) return pending;
    const value = (matches[i] || line.group === "criterion") ? r.selected : r.missed;
    if (value === null) return pending;
    total += value;
  }
  return {points: Math.min(s.max, Math.max(0, Math.round(total * 100) / 100)), max: s.max};
}
