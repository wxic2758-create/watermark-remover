"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
export function Modal({
  label,
  close,
  children,
  styleName = "",
  fitVisualViewport = false,
}: {
  label: string;
  close: () => void;
  children: ReactNode;
  styleName?: string;
  fitVisualViewport?: boolean;
}) {
  const el = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = el.current!;
    const viewport = fitVisualViewport ? window.visualViewport : null;
    const fit = () => {
      if (!viewport) return;
      node.style.setProperty("--dialog-viewport-height", `${viewport.height}px`);
      node.style.setProperty("--dialog-viewport-top", `${viewport.offsetTop}px`);
    };
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    node.showModal();
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      node.close();
    };
  }, [fitVisualViewport]);
  return (
    <dialog
      className={"modal " + styleName}
      ref={el}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === el.current) close();
      }}
    >
      <div className="dialog-body">
        <button type="button" className="icon-button modal-x" aria-label="Close" onClick={close}>
          <X size={20} />
        </button>
        {children}
      </div>
    </dialog>
  );
}
