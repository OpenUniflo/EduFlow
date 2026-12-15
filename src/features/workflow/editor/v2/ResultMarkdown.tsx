import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { gridRows, publicLink } from "./resultContent";
import { ResultTable } from "./ResultTable";
import { CopyValue } from "./ResultControls";
import { ResultAssets } from "./ResultAssets";

type Node = {
  value?: string;
  children?: Node[];
  tagName?: string;
  properties?: { alt?: unknown };
};
function plain(n?: Node): string {
  if (!n) return "";
  if (n.tagName === "br") return "\n";
  if (n.tagName === "img") return String(n.properties?.alt ?? "");
  return n.value ?? n.children?.map(plain).join("") ?? "";
}
const components: Components = {
  img: ({ src, alt }) =>
    publicLink(src) ? (
      <ResultAssets
        inline
        assets={[{ kind: "image", url: src!, name: alt || "图片" }]}
      />
    ) : (
      <span>{alt}</span>
    ),
  a: ({ href, children }) =>
    publicLink(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  pre: ({ node, children }) => (
    <div className="rr-code">
      <CopyValue label="复制代码" value={plain(node)} />
      <pre>{children}</pre>
    </div>
  ),
  table: ({ node, children }) => {
    const matrix =
      node?.children.flatMap((group) =>
        group.type === "element"
          ? group.children.flatMap((tr) =>
              tr.type === "element" && tr.tagName === "tr"
                ? [tr.children.filter((td) => td.type === "element").map(plain)]
                : [],
            )
          : [],
      ) ?? [];
    return matrix.length > 1 ? (
      <ResultTable {...gridRows(matrix)} />
    ) : (
      <div className="wf-rich-table">
        <table>{children}</table>
      </div>
    );
  },
};
export function ResultMarkdown({ text }: { text: string }) {
  return (
    <div className="wf-rich rr-markdown">
      <Markdown skipHtml remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </Markdown>
    </div>
  );
}
