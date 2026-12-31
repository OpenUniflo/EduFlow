import { RequestErrorDetails } from "@/shared/ui/RequestErrorDetails";
import { Button } from "@/shared/ui/Button";
import type { ReactNode } from "react";

/** A failed read can only retry the original query, never replay a course command. */
export function ClassReadState({title, loading, error, backLabel, onBack, onRetry, retryLabel="重试", children}:{
  title?:string; loading:string; error?:string; backLabel:string;
  onBack():void; onRetry?:()=>void; retryLabel?:string; children?:ReactNode;
}) {
  return <main className="cw-page cw-course-loading">
    <section>
      {title && <strong>{title}</strong>}
      {error ? <RequestErrorDetails message={/[一-龥]/.test(error) ? error : "暂时无法读取内容，请检查网络后重试。"}
        detail={error}/> : <p role="status">{loading}</p>}
      {children}
      <div>
        <Button onClick={onBack}>{backLabel}</Button>
        {error && onRetry && <Button variant="primary" onClick={onRetry}>{retryLabel}</Button>}
      </div>
    </section>
  </main>;
}
