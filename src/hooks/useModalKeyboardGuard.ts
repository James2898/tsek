import { useEffect, type RefObject } from "react";

/**
 * Suppresses Escape dismissal and global workspace shortcuts while a blocking
 * recovery modal/overlay is open, while preserving standard text-editing
 * shortcuts inside the dialog.
 */
export function useModalKeyboardGuard(
  open: boolean,
  dialogRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open || typeof window === "undefined") {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }

      const targetNode = event.target;
      const isInsideDialog =
        dialogRef.current !== null &&
        targetNode instanceof Node &&
        dialogRef.current.contains(targetNode);

      if (!isInsideDialog) {
        event.stopImmediatePropagation();
        if (event.ctrlKey || event.metaKey || event.altKey) {
          event.preventDefault();
        }
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        const lowerKey = event.key.toLowerCase();
        const isEditingShortcut =
          lowerKey === "a" ||
          lowerKey === "c" ||
          lowerKey === "v" ||
          lowerKey === "x" ||
          lowerKey === "z";
        if (!isEditingShortcut) {
          event.stopImmediatePropagation();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [open, dialogRef]);
}
