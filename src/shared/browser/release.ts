// The AWS distribution ships an offline catalog and keeps progress on device.
// Hosted deployments opt into individual browser features without changing data ownership.
export const browserFirstRelease = import.meta.env.VITE_EDUFLOW_BROWSER_FIRST === "true";
export const browserAI = browserFirstRelease || import.meta.env.VITE_EDUFLOW_BROWSER_AI === "true";
export const browserWorkflow = browserFirstRelease || import.meta.env.VITE_EDUFLOW_BROWSER_WORKFLOW === "true";
export const browserModels = browserAI || browserWorkflow;
