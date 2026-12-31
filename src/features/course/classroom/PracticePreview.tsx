import { useState } from "react";
import { ArrowLeft, CheckCircle2, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import { PreviewBadge } from "@/shared/ui/PreviewBadge";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { PracticeConfirmDialog, useSubmitConfirmation } from "../practice/PracticeConfirmDialog";
import { buildPracticeResponse } from "../practice/practiceModel";
import { AnswerFields } from "./AnswerFields";
import { TaskBrief } from "./PublishPanel";
import type { PracticeTask } from "./model";
import "./classroom.css";

const scenarios = [
  { value: "self", label: "自学", hint: "写下自己的理解，对照标准自行检查。练习仅自己可见。" },
  { value: "closed", label: "未开放", hint: "本班尚未开放练习。可以先阅读任务要求，稍后再来。" },
  { value: "exempt", label: "开放免交", hint: "本班已开放练习，无需交给老师。写完后可对照标准自行检查。" },
  { value: "required", label: "开放必交", hint: "本班要求提交。确认前可随时返回修改，确认后将显示模拟回执。" }
] as const;
type Scenario = typeof scenarios[number]["value"];
type Answer = { note: string; link: string };

// Isolated presentation states. No delivery IDs, real learner state or write adapter.
export default function PracticePreview({ task }: { task: PracticeTask }) {
  const [mode, setMode] = useState<Scenario>("self");
  const [answers, setAnswers] = useState<Partial<Record<Scenario, Answer>>>({});
  const [receipt, setReceipt] = useState("");
  const { confirming, setSubmitTrigger, cancelSubmit } = useSubmitConfirmation();
  const draft = answers[mode] ?? { note: "", link: "" };
  const response = buildPracticeResponse("unified", { ...draft, attachmentIds: [], attachmentNames: [] });
  const answer = response?.kind === "answer" ? response.text : "";
  const required = mode === "required";
  const submitted = required && !!receipt;

  return <main className="cw-page"><article className="cw-answer">
    <header>
      <Link to="/archive?focus=me"><ArrowLeft size={15} />返回地图</Link>
      <PreviewBadge description="练习预览，输入和回执只在当前页面有效" />
    </header>
    <p>{task.courseTitle}</p>
    <h1>{task.title}</h1>
    <SegmentedControl label="练习场景" sliding options={scenarios} value={mode} onChange={setMode} />
    <section className="cw-card">
      <header><strong role="status">{submitted ? "已模拟提交，等待评阅" : scenarios.find(item => item.value === mode)?.hint}</strong></header>
      <TaskBrief task={task} showSubmission={required && !submitted} />
    </section>
    {mode !== "closed" && (submitted ?
      <section className="cw-card">
        <h2><CheckCircle2 size={17} /> 模拟回执</h2>
        <p>{receipt}</p>
        <Button icon={<RotateCcw size={15} />} onClick={() => setReceipt("")}>重置模拟提交</Button>
      </section> :
      <section key={mode} className="cw-card">
        <h2>{required ? "我的回答" : "我的练习"}</h2>
        <AnswerFields draft={draft} edit={value => setAnswers(previous => ({ ...previous, [mode]: value }))} />
        {required && <Button variant="primary" disabled={!answer || answer.length > 12000}
          onClick={event => setSubmitTrigger(event.currentTarget)}>查看提交</Button>}
      </section>)}
    <footer className="cw-row">
      <small>刷新后清空，不计入学习进度。</small>
      <small>模拟教师待批阅 · {submitted ? 1 : 0} 份</small>
    </footer>
    {confirming && required && <PracticeConfirmDialog native kicker="示例数据" title="确认模拟提交？"
      description="只在当前预览中生成回执，老师不会收到你的回答。"
      cancelLabel="返回修改" confirmLabel="确认模拟提交" onCancel={cancelSubmit}
      onConfirm={() => { setSubmitTrigger(null); setReceipt(answer); }}>
      <p>{answer}</p>
    </PracticeConfirmDialog>}
  </article></main>;
}
