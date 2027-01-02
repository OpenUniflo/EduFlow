import { deployment } from "@/shared/browser/deploymentFeatures";
import { motion, useReducedMotion } from 'motion/react';
import '../assistantSurface.css';
import { Bot, Maximize2, Minimize2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { authGateState } from "@/features/auth/authRedirect";
import type { MockSession } from "@/features/auth/types";
import { useAssistantRegistration, type AssistantSurfaceProps } from "../AssistantSurfaceContext";
import { AssistantRuntimeProvider } from "../AssistantRuntimeContext";
import { AssistantConversation } from "./AssistantConversation";

/** Page adapters register context; only the app-owned surface renders for authenticated users. */
export function EduFlowAssistant({dialogHost,...props}: AssistantSurfaceProps & {dialogHost?: HTMLElement | null}) {
  const register=useAssistantRegistration();const id=useId();const location=useLocation();
  const {exerciseHelp,context,contextLabel,children,drawerOpen,className,locked,composerDisabled,ownedCapabilities}=props;
  useLayoutEffect(()=>{
    if(!register)return;
    register({id,route:location.pathname,dialogHost,props:{exerciseHelp,context,contextLabel,children,drawerOpen,className,locked,composerDisabled,ownedCapabilities}},id);
    return ()=>register(null,id);
  },[register,id,location.pathname,dialogHost,exerciseHelp,context,contextLabel,children,drawerOpen,className,locked,composerDisabled,ownedCapabilities]);
  return register?null:<AssistantSurface {...props}/>;
}

export function AssistantSurface({ exerciseHelp, context, contextLabel, children, drawerOpen = false, className = "", locked: lockedProp = false, composerDisabled, ownedCapabilities, session, assistantScope = "home", onUpdateCapabilities }: AssistantSurfaceProps & {session?: MockSession; assistantScope?: string; onUpdateCapabilities?:()=>void}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [hasOpened, setHasOpened] = useState(false);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const reducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>exerciseHelp?.onOpenChange(open),[exerciseHelp,open]);
  function close() {
    setOpen(false);
    if(exerciseHelp) requestAnimationFrame(()=>triggerRef.current?.focus({preventScroll:true}));
    else triggerRef.current?.focus();
  }
  function toggle() {
    if (open) return close();
    setHasOpened(true);
    setOpen(true);
  }

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const keyboard = window.matchMedia("(pointer: fine)").matches;
    const field = keyboard && panel.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)");
    (field || panel).focus({ preventScroll: true });
    // Mobile keyboards can shrink the visual viewport without resizing the layout viewport.
    const viewport = window.visualViewport;
    if (!viewport) return;
    function resize() {
      if (!viewport || !panel) return;
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      panel.toggleAttribute("data-short", viewport.height <= 480);
      panel.style.setProperty("--assistant-height", viewport.height + "px");
      panel.style.setProperty("--assistant-inset", inset + "px");
    }
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, [open]);
  useEffect(() => {
    const closeSurface = () => setOpen(false);
    const openSurface = () => { setHasOpened(true); setOpen(true); };
    window.addEventListener("eduflow:assistant-close", closeSurface);
    window.addEventListener("eduflow:assistant-open", openSurface);
    return () => {
      window.removeEventListener("eduflow:assistant-close", closeSurface);
      window.removeEventListener("eduflow:assistant-open", openSurface);
    };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const panels = [...document.querySelectorAll<HTMLElement>("[data-floating-panel]")]
        .filter((element) => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
        .filter((element) => !element.closest('[aria-hidden="true"],[inert]'))
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .sort((left, right) => right.right - left.right);
      const panel = panels[0];
      const avoid = panel ? Math.max(0, window.innerWidth - panel.left + 12) : 0;
      root.style.setProperty("--ef-floating-avoid-right", `${Math.round(avoid)}px`);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "data-floating-panel"] });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
      root.style.removeProperty("--ef-floating-avoid-right");
    };
  }, []);

  const locked = lockedProp || !context;
  return <aside className={`eduflow-assistant course-design-assistant ${drawerOpen ? "drawer-open" : ""} ${open ? "open pinned" : ""} ${className}`} onKeyDown={event => { if(event.key === "Escape" && open && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(); } }} aria-label="EduFlow Assistant" data-presentation={context?.presentation} data-workspace={context?.workspace ?? "locked"} data-experience-mode={context?.experienceMode ?? "learn"}>
    {hasOpened ? <motion.section ref={panelRef} tabIndex={-1} data-expanded={expanded} initial={reducedMotion ? false : exerciseHelp ? {opacity:0,scale:.985} : {opacity:0,scale:.98,y:6}} animate={open?{opacity:1,scale:1,y:0}:exerciseHelp?{opacity:0,scale:reducedMotion?1:.985}:{opacity:0,scale:reducedMotion?1:.97,y:reducedMotion?0:10}} transition={{duration:reducedMotion?0:exerciseHelp && open ? .23 : .16,ease:'easeOut'}} style={{pointerEvents:open?'auto':'none'}} inert={!open} aria-hidden={!open} className="course-design-assistant-panel eduflow-assistant-panel glass-v2">
      <header>
        <div><Bot size={18} aria-hidden/><span><strong>EduFlow Assistant</strong>
          <small title={contextLabel}>{locked ? '登录后使用 EduFlow Assistant' : contextLabel}</small>
        </span></div>
        <div className="assistant-window-controls">
          {!exerciseHelp && !locked && <button type="button" aria-label={expanded ? "恢复助手大小" : "展开阅读"}
            title={expanded ? "恢复助手大小" : "展开阅读"} onClick={() => setExpanded(value => !value)}>
            {expanded ? <Minimize2 size={16} aria-hidden/> : <Maximize2 size={16} aria-hidden/>}
          </button>}
          <button type="button" onClick={close} aria-label="关闭 EduFlow Assistant"><X size={16} aria-hidden/></button>
        </div>
      </header>
      {!exerciseHelp && deployment.embeddingEnabled && !locked && onUpdateCapabilities ? <div className="assistant-primary-operation"><button className="atlas-primary" onClick={()=>{close();onUpdateCapabilities();}}>更新我的能力</button><small>从你的资料中确认新的能力</small></div> : null}
      {locked ? <div className="course-design-assistant-actions"><p>Assistant 会读取个人对话与学习上下文，因此不为匿名访客创建会话。</p><button className="atlas-primary" onClick={() => navigate("/login", { state: authGateState(location) })}>登录后使用 Assistant</button></div> : (children ?? (session ? <AssistantRuntimeProvider key={assistantScope} session={session} scope={assistantScope} previewHint={exerciseHelp}><AssistantConversation practice={exerciseHelp} context={context!} open={open} composerDisabled={composerDisabled} ownedCapabilities={ownedCapabilities}/></AssistantRuntimeProvider> : null))}
    </motion.section> : null}
    <button ref={triggerRef} className="course-design-assistant-trigger" onClick={toggle} aria-label={open ? "收起 EduFlow Assistant" : "打开 EduFlow Assistant"} aria-expanded={open}><Bot size={22} aria-hidden/></button>
  </aside>;
}
