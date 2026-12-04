import { browserFirstRelease } from "@/shared/browser/release";
import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import App from "@/app/App";
import { GlassDefs } from "@/shared/ui/GlassDefs";
import "@/shared/styles/tokens.css";
import "@/shared/styles/shell.css";
import "@/shared/styles/legacy.css";
import "@/shared/styles/product.css";
import "@/shared/styles/page-frame.css";
import { finishBrowserToolAuthorization } from "@/features/workflow/browser/browserToolOAuth";

const browserToolCallback = browserFirstRelease && finishBrowserToolAuthorization();
if (!browserToolCallback) {
  const router = createBrowserRouter([{ path: "*", element: <App /> }]);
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
