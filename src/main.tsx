import { frontendDemo } from "@/shared/api/previewTransport";
import { browserFirstRelease, browserRuntime, browserWorkflow } from "@/shared/browser/release";
import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, Link, RouterProvider, useRouteError } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import { releaseScope, startRelease, waitForRelease, ReleaseFailure } from "@/shared/api/releaseClient";
import { atlasEnabled, coursePreviewEnabled } from "@/shared/atlasVisibility";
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
if (!browserToolCallback) void boot();

async function boot() {
  const root = ReactDOM.createRoot(document.getElementById("root")!);
  const pause = (error: Error) => root.render(
    <main className="ef-shell-bg" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "var(--sp-24)" }}>
      <section role="alert" style={{ maxWidth: 460, display: "grid", gap: "var(--sp-16)" }}>
        <h1>需要重新核对版本</h1>
        <p>{error.message}</p>
        <Button variant="primary" onClick={() => window.location.reload()}>刷新页面</Button>
      </section>
    </main>
  );
  try {
    await startRelease({
      courses: coursePreviewEnabled, atlas: atlasEnabled, browserRuntime, device: browserFirstRelease,
      endpoint: import.meta.env.VITE_SUPABASE_URL
    }, pause);
    const practicePreview = frontendDemo
      ? (await import("@/app/preview/install")).installClassroomPreview()
      : undefined;
    const { default: App } = await import("@/app/App");
    await waitForRelease();
    const router = createBrowserRouter([{ path: "*", element: <App practicePreview={practicePreview} />, errorElement: <ApplicationErrorPage /> }]);
    root.render(
      <React.StrictMode>
        <GlassDefs />
        {browserFirstRelease && <ReleaseNotice/>}
        <RouterProvider router={router} />
      </React.StrictMode>
    );
  } catch (error) {
    if (!(error instanceof ReleaseFailure)) pause(new Error("页面资源未能加载，请刷新页面后继续。"));
    return;
  }

  if (!browserFirstRelease || !("serviceWorker" in navigator)) return;
  const scope = releaseScope();
  const workerPath = scope ? "/browser-offline.js?scope=" + encodeURIComponent(scope) : "/browser-offline.js";
  void navigator.serviceWorker.register(workerPath).then(async () => {
    const worker = (await navigator.serviceWorker.ready).active;
    const assets = performance.getEntriesByType("resource").map(resource => resource.name);
    const entry = document.querySelector('script[type="module"][src]')?.getAttribute("src");
    worker?.postMessage({ type: "cache-eduflow-shell", assets, scope, entry });
  }).catch(() => undefined);
}
