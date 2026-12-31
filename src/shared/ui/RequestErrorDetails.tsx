/** Keep service diagnostics available without using them as the instruction to the user. */
export function RequestErrorDetails({ message, detail }: { message: string; detail: string }) {
  return <>
    <p role="alert">{message}</p>
    {detail && detail !== message && <details><summary>技术详情</summary><p>{detail}</p></details>}
  </>;
}
