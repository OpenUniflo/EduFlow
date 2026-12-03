import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";

/** The same detail uses the sidebar on desktop and the native modal layer on small screens. */
export function RouteNodeInspector({ title, onClose, children, anchor }: {
  title: string;
  anchor?: HTMLButtonElement;
  onClose(): void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const narrow = window.matchMedia("(max-width: 900px)");
    function present() {
      if (dialog.open) dialog.close();
      if (narrow.matches) dialog.showModal();
      else dialog.show();
    }
    present();
    narrow.addEventListener("change", present);
    return () => {
      narrow.removeEventListener("change", present);
      if (dialog.open) dialog.close();
    };
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const lane = anchor?.closest<HTMLElement>(".ef-imm-route-view");
    if (!dialog || !anchor || !lane) return;
    let previousTop: number | null = null;
    function restore() {
      if (previousTop !== null) lane!.scrollTop = previousTop;
      previousTop = null;
    }
    function reveal() {
      if (!dialog!.matches(":modal")) { restore(); return; }
      if (previousTop === null) previousTop = lane!.scrollTop;
      const node = anchor!.getBoundingClientRect();
      const sticky = lane!.querySelector(".ef-imm-route-sticky")?.getBoundingClientRect();
      const top = (sticky?.bottom ?? lane!.getBoundingClientRect().top) + 8;
      const bottom = dialog!.getBoundingClientRect().top - 8;
      if (bottom > top && (node.bottom > bottom || node.top < top)) {
        lane!.scrollTop += (node.top + node.bottom - top - bottom) / 2;
      }
    }
    reveal();
    window.addEventListener("resize", reveal);
    return () => { window.removeEventListener("resize", reveal); restore(); };
  }, [anchor]);
  useLayoutEffect(() => {
    ref.current?.querySelector("button")?.focus({preventScroll: true});
    const body = ref.current?.querySelector(".ef-ui-obj-body");
    if (body) body.scrollTop = 0;
  }, [title]);
  return <dialog ref={ref} className="route-inspector" aria-label={`节点详情 · ${title}`}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget || !event.currentTarget.matches(":modal")) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientY < bounds.top || event.clientX < bounds.left || event.clientX > bounds.right) onClose();
    }}>
    <button className="route-inspector-back" type="button" onClick={onClose}>
      <span className="route-desktop-back"><ArrowLeft size={15}/>返回课程概览</span>
      <span className="route-mobile-back"><X size={16}/>关闭节点详情</span>
    </button>
    {children}
  </dialog>;
}
