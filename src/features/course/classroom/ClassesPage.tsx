import { Button } from "@/shared/ui/Button";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, Plus, Users, X } from "lucide-react";
import { readFailureMessage } from "@/shared/api/apiClient";
import { classRequest, useClassData } from "./client";
import { ClassReissuePanel } from "./PublishPanel";
import type { PracticeClass, PracticeStudent, PracticeGroup } from "./model";
import "./classroom.css";

type Member = PracticeStudent & { key?: string };
type SavedClass = { group: PracticeClass; added: string[] };

function ClassForm({ initial, close, saved }: {
  initial: PracticeClass;
  close(): void;
  saved(result: SavedClass, reissue: boolean): void;
}) {
  const [name, setName] = useState(initial.name);
  const [selected, select] = useState<Member[]>(initial.students);
  const [query, search] = useState("");
  const [resolved, setResolved] = useState<{ matches: Member[]; missing: string[] }>();
  const [reissue, setReissue] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const original = new Set(initial.students.map(s => s.id));
  const included = new Set(selected.map(s => s.id));
  const additions = selected.filter(s => !original.has(s.id));
  const removed = initial.students.filter(s => !included.has(s.id));
  const candidates = resolved?.matches.filter(s => !included.has(s.id)) ?? [];

  async function resolve() {
    const keys = [...new Set(query.split(/[\s,，;；]+/).filter(Boolean))];
    setError("");
    setResolved(undefined);
    if (!keys.length || keys.length > 200 || keys.some(k => k.length > 254)) {
      setError("每次请填写 1 至 200 个完整账号，每项不超过 254 个字符。");
      return;
    }
    setBusy(true);
    try {
      const { students } = await classRequest<{students:(PracticeStudent & {match_index:number})[]}>(
        "resolve", {}, { keys },
      );
      const matched = new Set(students.map(s => s.match_index));
      const accounts = new Map<string, Member>();
      for (const {id, name, number, match_index} of students) {
        if (!accounts.has(id)) accounts.set(id, { id, name, number, key: keys[match_index - 1] });
      }
      setResolved({ matches: [...accounts.values()], missing: keys.filter((_, i) => !matched.has(i + 1)) });
    } catch (e) {
      setError(readFailureMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setError("");
    setBusy(true);
    try {
      const { id } = await classRequest<{id:string}>("save-class", {}, {
        id: initial.id || null, name, students: [...included], previous: [...original],
        previousName: initial.id ? initial.name : undefined,
        keys: additions.flatMap(s => s.key ? [s.key] : []), requestId,
      });
      saved({group:{id, name:name.trim(), students:selected}, added:additions.map(s => s.id)}, reissue);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cw-card cw-form" onKeyDown={event => { if (event.key === "Escape" && !busy && !event.defaultPrevented && !event.nativeEvent.isComposing) close(); }}>
      <header>
        <h2>{initial.id ? "编辑班级" : "新建班级"}</h2>
        <Button className="ef-create-close" variant="ghost" size="32" disabled={busy} aria-label="关闭班级编辑" onClick={close}>
          <X size={18} />
        </Button>
      </header>
      <label>
        班级名称
        <input autoFocus maxLength={100} disabled={busy} value={name} placeholder="输入班级名称"
          onChange={e => setName(e.target.value)} />
      </label>
      <h3>添加学员</h3>
      <label>
        完整注册邮箱、账号 ID 或已关联的学号
        <textarea rows={3} disabled={busy} placeholder="每行一个，或用逗号分隔，每次最多 200 个"
          value={query} onChange={e => { search(e.target.value); setResolved(undefined); setError(""); }} />
      </label>
      <button disabled={!query.trim() || busy} onClick={resolve}>核对账号</button>
      {resolved && <>
        <p role="status">匹配到 {resolved.matches.length} 人，已添加 {resolved.matches.length - candidates.length} 人。
          {resolved.missing.length > 0 && "未匹配或不可添加的账号为 " + resolved.missing.join("、") + "。"}
        </p>
        <ul className="cw-list">
          {resolved.matches.map(s => <li key={s.id}>
            <span>{s.name || "未设置姓名"} <small>{s.key}</small></span>
            <button disabled={busy || included.has(s.id)} onClick={() => select([...selected, s])}>
              {included.has(s.id) ? "已添加" : "添加"}
            </button>
          </li>)}
        </ul>
        {candidates.length > 1 && <button disabled={busy} onClick={() => select([...selected,...candidates])}>
          添加以上 {candidates.length} 人
        </button>}
      </>}
      <h3>本班学员 · {selected.length}</h3>
      <ul className="cw-list">
        {selected.map(s => <li key={s.id}>
          <span>{s.name || "未设置姓名"} <small>{s.number || s.key || s.id}</small>
            {!original.has(s.id) && " · 待添加"}</span>
          <button disabled={busy} aria-label={"移出" + s.name}
            onClick={() => select(selected.filter(x => x.id !== s.id))}>移出</button>
        </li>)}
      </ul>
      {removed.length > 0 && <p>将移出 {removed.map(s => s.name || s.id).join("、")}，停止本班授权并保留历史记录。</p>}
      {initial.id && selected.length > 0 && <label className="cw-class-choice">
        <input type="checkbox" disabled={busy} checked={reissue} onChange={e => setReissue(e.target.checked)} />
        保存后选择历史课程和任务，核对后再补发
      </label>}
      {additions.length > 0 && <p>保存后将直接添加 {additions.length} 人，不会自动补发课程或任务。</p>}
      {selected.length > 1000 && <p role="alert">每班最多 1000 人，请移出多余学员后再保存。</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button variant="primary" disabled={!name.trim() || busy || selected.length > 1000} onClick={save}>
          {busy ? "正在处理…" : "保存班级"}
        </Button>
      </footer>
    </section>
  );
}

export default function ClassesPage() {
  const origin = useRef<{id:string; top:number} | undefined>(undefined);
  const [result,setResult] = useState<SavedClass>();
  const [reissue,showReissue] = useState(false);
  const [editing, edit] = useState<PracticeClass | null>(null),
    [generation, refresh] = useState(0);
  const { data, error } = useClassData<{ classes: PracticeClass[] }>(
    "classes",
    {},
    generation,
  );
  const work=useClassData<{groups:PracticeGroup[]}>("groups",{});
  useLayoutEffect(() => {
    if (editing || !data || !origin.current) return;
    const {id, top} = origin.current;
    origin.current = undefined;
    const cards = document.querySelectorAll<HTMLButtonElement>(".ct-classes [data-class-id]");
    const card = Array.from(cards).find(item => item.dataset.classId === id);
    if (!card) return;
    window.scrollBy({top: card.getBoundingClientRect().top - top, behavior: "instant"});
    card.focus({preventScroll:true});
  }, [data, editing]);
  return (
    <main className="cw-page ct-classes">
      <Link className="cw-back" to="/teaching">
        <ChevronLeft size={16} />
        教学管理
      </Link>
      <header>
        <h1>班级管理</h1>
        {!editing && (
          <button
            className="cw-primary"
            onClick={() => edit({ id: "", name: "", students: [] })}
          >
            <Plus size={17} />
            新建班级
          </button>
        )}
      </header>
      {!editing && result && <section className="cw-card">
        <p role="status">已保存「{result.group.name}」，新增 {result.added.length} 人。保存班级不会自动补发。</p>
        {result.group.students.length>0 && <button onClick={()=>showReissue(true)}>选择历史补发范围</button>}
        {reissue && <ClassReissuePanel group={result.group} added={result.added} close={()=>showReissue(false)}/>}
      </section>}
      {editing ? (
        <ClassForm
          key={editing.id}
          initial={editing}
          close={() => edit(null)}
          saved={(saved,open) => {
            origin.current = undefined;
            setResult(saved);
            showReissue(open && saved.group.students.length>0);
            edit(null);
            refresh((n) => n + 1);
          }}
        />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">正在读取班级…</p>
      ) : data.classes.length ? (
        <div className="cw-grid">
          {data.classes.map((c) => (
            <button
              key={c.id}
              className="cw-card cw-class"
              data-class-id={c.id}
              onClick={event => {
                origin.current = {id:c.id, top:event.currentTarget.getBoundingClientRect().top};
                edit(c);
              }}
            >
              <Users size={22} />
              <strong>{c.name}</strong>
              <small>{c.students.length} 名学生</small>
              {work.data&&<small>{new Set(work.data.groups.filter(g=>g.classId===c.id).map(g=>g.courseId)).size} 门课程 · {work.data.groups.filter(g=>g.classId===c.id).reduce((n,g)=>n+g.pending,0)} 份待评阅</small>}
            </button>
          ))}
        </div>
      ) : (
        <section className="cw-card">
          <h2>还没有班级</h2>
          <p>创建班级并添加学生后，就可以在发布课程时选择这个班。</p>
        </section>
      )}
    </main>
  );
}
