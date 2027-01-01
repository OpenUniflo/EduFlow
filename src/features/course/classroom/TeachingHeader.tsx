import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

export function TeachingHeader({to="/teaching",back="教学管理",title,context,children}:{
  to?:string; back?:string; title?:string; context?:string; children?:ReactNode;
}) {
  return <header className="cw-teaching-header">
    <Link className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--40" to={to}>
      <ArrowLeft size={16} aria-hidden/>返回{back}
    </Link>
    {title && <div>{context && <small>{context}</small>}<h1>{title}</h1></div>}
    {children}
  </header>;
}
