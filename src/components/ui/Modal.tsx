"use client";

import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./Dialog";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
}

export function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer,
  maxWidth = "34rem",
}: ModalProps) {
  const previousFocus = useRef<HTMLElement | null>(null);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        style={{ maxWidth, overflowY: "auto" }}
        onOpenAutoFocus={() => {
          previousFocus.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (previousFocus.current?.isConnected) previousFocus.current.focus();
        }}
      >
        <div className="modal-header">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose
            type="button"
            className="icon-btn"
            aria-label="Close modal dialog"
            style={{
              width: "var(--touch-target-min, 2.75rem)",
              height: "var(--touch-target-min, 2.75rem)",
              minHeight: "var(--touch-target-min, 2.75rem)",
              minWidth: "var(--touch-target-min, 2.75rem)",
              padding: 0,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <X size={18} aria-hidden="true" />
          </DialogClose>
        </div>

        <div className="modal-body">{children}</div>

        {footer ? <div className="modal-footer">{footer}</div> : null}
      </DialogContent>
    </Dialog>
  );
}
