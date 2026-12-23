import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export interface ToastItem {
  id: string;
  message: string;
  variant?: "default" | "error" | "success";
}

type ToastListener = (items: ToastItem[]) => void;

let toasts: ToastItem[] = [];
const listeners = new Set<ToastListener>();

function emitToasts() {
  for (const listener of listeners) {
    listener(toasts);
  }
}

export function showToast(input: { message: string; variant?: ToastItem["variant"]; durationMs?: number }): void {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now());
  const next: ToastItem = {
    id,
    message: input.message,
    variant: input.variant ?? "default",
  };
  toasts = [...toasts.slice(-2), next];
  emitToasts();

  const duration = input.durationMs ?? 6000;
  if (duration > 0) {
    window.setTimeout(() => {
      dismissToast(id);
    }, duration);
  }
}

export function dismissToast(id: string): void {
  toasts = toasts.filter((item) => item.id !== id);
  emitToasts();
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>(toasts);

  useEffect(() => {
    listeners.add(setItems);
    return () => {
      listeners.delete(setItems);
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-4 z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role={item.variant === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border bg-surface p-3.5 text-sm text-ink shadow-lg",
            item.variant === "error" && "border-danger/40",
            item.variant === "success" && "border-success/40",
            item.variant === "default" && "border-border",
          )}
        >
          {item.variant === "error" ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
          ) : item.variant === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          ) : null}
          <p className="min-w-0 flex-1 leading-snug">{item.message}</p>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => dismissToast(item.id)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
