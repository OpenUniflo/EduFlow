import { Button } from "@/shared/ui/Button";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, Plus, Search, Users, X } from "lucide-react";
import { classRequest, useClassData } from "./client";
import type { PracticeClass, PracticeStudent, PracticeGroup } from "./model";
import "./classroom.css";

function ClassForm({
  initial,
  close,
  saved,
}: {
  initial: PracticeClass;
  close(): void;
  saved(): void;
}) {
  const [name, setName] = useState(initial.name),
    [selected, select] = useState(initial.students);
  const [query, search] = useState(""),
    [batch, setBatch] = useState(""),
    [bulk, showBulk] = useState(false);
  const [error, setError] = useState(""),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false);
  const matches = useClassData<{ students: PracticeStudent[] }>(
    "directory",
    { q: query.trim() },
    0,
    !!query.trim(),
  );
  const add = (students: PracticeStudent[]) =>
    select((current) => [
      ...new Map([...current, ...students].map((s) => [s.id, s])).values(),
    ]);
  async function resolve() {
    setError("");
    setBusy(true);
    try {
      const r = await classRequest<{
        students: PracticeStudent[];
        missing: string[];
      }>("resolve", { numbers: batch.trim() });
      add(r.students);
      setNote(
        "已识别 " +
          r.students.length +
          " 人" +
          (r.missing.length ? "。未匹配的学号：" + r.missing.join("、") : "。"),
      );
      setBatch(r.missing.join("\n"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setError("");
    setBusy(true);
    try {
      await classRequest(
        "save-class",
        {},
        {
          id: initial.id || null,
          name,
          students: selected.map((s) => s.id),
          previous: initial.students.map((s) => s.id),
        },
      );
      saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="cw-card cw-form" onKeyDown={event => { if (event.key === "Escape" && !busy && !event.defaultPrevented) close(); }}>
      <header>
        <h2>{initial.id ? "编辑班级" : "新建班级"}</h2>
        <Button className="ef-create-close" variant="ghost" size="32" disabled={busy} aria-label="关闭班级编辑" onClick={close}>
          <X size={18} />
        </Button>
      </header>
      <label>
        班级名称
        <input
          autoFocus
          maxLength={100}
          value={name}
          placeholder="输入班级名称"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <header>
        <h3>添加学生</h3>
        <button onClick={() => showBulk(!bulk)}>
          {bulk ? "按姓名搜索" : "批量添加学号"}
        </button>
      </header>
      {bulk ? (
        <>
          <label>
            学号
            <textarea
              placeholder="每行一个，也可以用逗号分隔"
              value={batch}
              onChange={(e) => setBatch(e.target.value)}
            />
          </label>
          <button disabled={!batch.trim() || busy} onClick={resolve}>
            匹配学号
          </button>
          <p role="status">{note}</p>
        </>
      ) : (
        <>
          <label className="cw-search">
            <Search size={17} />
            <input
              aria-label="搜索学生"
              placeholder="输入姓名或学号"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {matches.error && <p role="alert">{matches.error}</p>}
          {matches.data &&
            (matches.data.students.length ? (
              <ul className="cw-list">
                {matches.data.students.map((s) => (
                  <li key={s.id}>
                    <span>
                      {s.name} <small>{s.number}</small>
                    </span>
                    <button
                      disabled={selected.some((x) => x.id === s.id)}
                      onClick={() => add([s])}
                    >
                      {selected.some((x) => x.id === s.id) ? "已添加" : "添加"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>你的学生名单中没有匹配项。</p>
            ))}
        </>
      )}
      <h3>本班学生 · {selected.length}</h3>
      <ul className="cw-list">
        {selected.map((s) => (
          <li key={s.id}>
            <span>
              {s.name} <small>{s.number}</small>
            </span>
            <button
              aria-label={"移出" + s.name}
              onClick={() => select(selected.filter((x) => x.id !== s.id))}
            >
              移出
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button
          variant="primary"
          disabled={!name.trim() || busy}
          onClick={save}
        >
          {busy ? "正在处理…" : "保存班级"}
        </Button>
      </footer>
    </section>
  );
}
export default function ClassesPage() {
  const [editing, edit] = useState<PracticeClass | null>(null),
    [generation, refresh] = useState(0);
  const origin = useRef<HTMLButtonElement | null>(null);
  const restoreY = useRef(0);
  const beginEdit = (target: HTMLButtonElement, value: PracticeClass) => {
    origin.current = target;
    restoreY.current = window.scrollY;
    edit(value);
  };
  useLayoutEffect(() => {
    if (editing) {
      document.querySelector<HTMLElement>(".ct-classes .cw-form input")?.focus();
    } else if (origin.current) {
      window.scrollTo({ top: restoreY.current, behavior: "instant" });
      origin.current.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [editing]);
  const { data, error } = useClassData<{ classes: PracticeClass[] }>(
    "classes",
    {},
    generation,
  );
  const work=useClassData<{groups:PracticeGroup[]}>("groups",{});
  return (
    <main className="cw-page ct-classes">
      <Link className="cw-back" to="/teaching">
        <ChevronLeft size={16} />
        教学管理
      </Link>
      <header>
        <h1>班级管理</h1>
        <button
          className="cw-primary"
          disabled={!!editing}
          onClick={(event) => beginEdit(event.currentTarget, { id: "", name: "", students: [] })}
        >
          <Plus size={17} />
          新建班级
        </button>
      </header>
      {editing && (
        <ClassForm
          key={editing.id}
          initial={editing}
          close={() => edit(null)}
          saved={() => {
            edit(null);
            refresh((n) => n + 1);
          }}
        />
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">正在读取班级…</p>
      ) : data.classes.length ? (
        <div className="cw-grid" inert={!!editing}>
          {data.classes.map((c) => (
            <button
              key={c.id}
              className="cw-card cw-class"
              aria-expanded={editing?.id === c.id}
              onClick={(event) => beginEdit(event.currentTarget, c)}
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
