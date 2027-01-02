"use client";

import { useEffect, useRef } from "react";

const focusable = "button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, [tabindex]:not([tabindex='-1'])";

export function useDialogFocus(open: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const frame = requestAnimationFrame(() => {
      if (!panel.current?.contains(document.activeElement)) {
        const first = Array.from(panel.current?.querySelectorAll<HTMLElement>(focusable) ?? [])
          .find(el => el.getClientRects().length);
        (first ?? panel.current)?.focus();
      }
    });
    function cycle(event: KeyboardEvent) {
      if (event.key !== "Tab" || !panel.current?.contains(document.activeElement)) return;
      const fields = Array.from(panel.current.querySelectorAll<HTMLElement>(focusable))
        .filter(el => el.getClientRects().length);
      const first = fields[0];
      const last = fields[fields.length - 1];
      if (!first || !last) { event.preventDefault(); return; }
      if (document.activeElement === panel.current || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
    document.addEventListener("keydown", cycle);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", cycle);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);
  return panel;
}
