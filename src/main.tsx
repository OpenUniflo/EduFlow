import { browserFirstRelease } from "@/shared/browser/release";
import React, { useEffect } from "react";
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

const browserToolCallback = browserFirstRelease && finishBrowserToolAuthorization();
if (!browserToolCallback) {
  const router = createBrowserRouter([{ path: "*", element: <App />, errorElement: <ApplicationErrorPage /> }]);
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <GlassDefs />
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
