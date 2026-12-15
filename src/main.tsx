import { browserFirstRelease, browserWorkflow } from "@/shared/browser/release";
import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, Link, RouterProvider, useRouteError } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import App from "@/app/App";
import { GlassDefs } from "@/shared/ui/GlassDefs";
import "@/shared/styles/tokens.css";
import "@/shared/styles/shell.css";
import "@/shared/styles/legacy.css";
import "@/shared/styles/product.css";
import "@/shared/styles/page-frame.css";
import { finishBrowserToolAuthorization } from "@/features/workflow/browser/browserToolOAuth";

function ApplicationErrorPage() {
  const error = useRouteError();
  useEffect(() => { console.error("EduFlow route error", error); }, [error]);
  return <main className="ef-shell-bg" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "var(--sp-24)" }}>
    <section role="alert" style={{ maxWidth: 460, display: "grid", gap: "var(--sp-16)" }}>
      <h1>这个页面暂时打不开</h1>
      <p>可以重试当前页面，或回到首页继续使用 EduFlow。</p>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--sp-12)" }}>
        <Button variant="primary" onClick={() => window.location.reload()}>重试</Button>
        <Link to="/" className="ef-ui-btn ef-ui-btn--secondary">返回首页</Link>
      </div>
    </section>
  </main>;
}

function ReleaseNotice() {
  const [available, setAvailable] = useState(false);
  useEffect(()=>{
    const selector='script[type="module"][src]';
    const current=document.querySelector(selector)?.getAttribute("src");
    if (!current?.startsWith("/assets/student-")) return;
    const controller=new AbortController();
    let checking=false;
    async function check() {
      if(checking || document.hidden || !navigator.onLine)return;
      checking=true;
      try {
        const response=await fetch("/",{cache:"no-store",signal:controller.signal});
        if(!response.ok)return;
        const latest=new DOMParser().parseFromString(await response.text(),"text/html").querySelector(selector)?.getAttribute("src");
        if(latest?.startsWith("/assets/student-") && latest!==current)setAvailable(true);
      } catch { /* Offline tabs can keep using their current release. */ }
      finally {checking=false;}
    }
    const timer=window.setInterval(check,120000);
    window.addEventListener("focus",check);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(timer);controller.abort();window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);};
  },[]);
  return available ? <aside className="ef-release-notice" role="status">新版本已就绪，保存手头的编辑后可刷新。 <button onClick={()=>location.reload()}>刷新页面</button> <button onClick={()=>setAvailable(false)}>稍后</button></aside> : null;
}

const browserToolCallback = browserWorkflow && finishBrowserToolAuthorization();
if (!browserToolCallback) {
  const router = createBrowserRouter([{ path: "*", element: <App />, errorElement: <ApplicationErrorPage /> }]);
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <GlassDefs />
      {browserFirstRelease && <ReleaseNotice/>}
      <RouterProvider router={router} />
    </React.StrictMode>
  );
}

if (browserFirstRelease && !browserToolCallback && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/browser-offline.js").then(async () => {
    const worker = (await navigator.serviceWorker.ready).active;
    const assets = performance.getEntriesByType("resource").map(resource => resource.name);
    worker?.postMessage({ type: "cache-eduflow-shell", assets });
  }).catch(() => undefined);
}
