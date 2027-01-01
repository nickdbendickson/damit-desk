/**
 * The desk's dialog (layout 2026-12-30): Settings, About, Batch and the start page open over the page the way New
 * study does, instead of as panels stacked above it. Escape closes it (typed in a text field it first leaves the field,
 * the New study rule: study.ts wizardEscapeCancels; the next one closes), the X closes it, Tab stays inside it, and
 * focus goes back to where it was.
 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

import { wizardEscapeCancels } from "@/lib/crest/study";

const SIZE = { sm: "max-w-xl", md: "max-w-3xl", lg: "max-w-6xl", full: "max-w-[1600px]" } as const;

/** Tab and Shift+Tab stay in the dialog: the page behind it is not reachable while it is open. */
function keepTabInside(e: React.KeyboardEvent, box: HTMLElement | null): void {
  if (!box) return;
  const all = [...box.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter(
    (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
  );
  if (!all.length) return e.preventDefault();
  const first = all[0];
  const last = all[all.length - 1];
  const at = document.activeElement;
  if (e.shiftKey && (at === first || at === box)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && at === last) {
    e.preventDefault();
    first.focus();
  }
}

export function Dialog({
  title,
  onClose,
  children,
  size = "md",
  testId,
  closeTestId,
  backdropCloses = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: keyof typeof SIZE;
  testId?: string;
  closeTestId?: string;
  /** A click outside closes it: only for a dialog with nothing typed in it. */
  backdropCloses?: boolean;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      // Opened from the menu, the item that opened it is gone by now: focus goes to the menu button instead.
      const back = before?.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>('[data-testid="desk-menu"]');
      back?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="fixed inset-0 z-[1900] flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-[4vh]"
      onMouseDown={(e) => backdropCloses && e.target === e.currentTarget && onClose()}
      data-testid="dialog-backdrop"
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        className={`w-full ${SIZE[size]} rounded-md border border-line bg-card text-ink shadow-xl outline-none`}
        onKeyDown={(e) => {
          if (e.key === "Tab") return keepTabInside(e, panel.current);
          if (!wizardEscapeCancels(e)) {
            // Escape typed in a text field leaves the field (nothing typed is lost); the next Escape closes the dialog.
            if (e.key === "Escape" && !e.defaultPrevented) panel.current?.focus({ preventScroll: true });
            return;
          }
          e.stopPropagation();
          onClose();
        }}
        data-testid={testId}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 id={`${id}-title`} className="text-lg">
            {title}
          </h2>
          <button type="button" className="inline-flex h-9 items-center gap-1 rounded-sm border border-line px-2 text-sm text-ink hover:bg-sand" onClick={onClose} data-testid={closeTestId}>
            <X className="size-4" aria-hidden="true" /> Close
          </button>
        </div>
        <div className="px-4 py-4">{children}</div>
      </div>
    </div>
  );
}
