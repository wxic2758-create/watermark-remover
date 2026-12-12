"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
export function Modal({
  label,
  close,
  children,
  styleName = "",
}: {
  label: string;
  close: () => void;
  children: ReactNode;
  styleName?: string;
}) {
  const el = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = el.current!;
    node.showModal();
    return () => node.close();
  }, []);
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
