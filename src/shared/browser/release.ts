// The AWS distribution ships an offline catalog and keeps progress on device.
// Hosted deployments opt into individual browser features without changing data ownership.
export const browserFirstRelease = import.meta.env.VITE_EDUFLOW_BROWSER_FIRST === "true";
export const browserRuntime = browserFirstRelease || import.meta.env.VITE_EDUFLOW_BROWSER_RUNTIME === "true";
export const browserAI = browserRuntime;
export const browserWorkflow = browserRuntime;
export const browserModels = browserRuntime;
