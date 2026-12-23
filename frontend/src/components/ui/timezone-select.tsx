import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function getSupportedTimeZones(currentValue: string): string[] {
  const zones = new Set<string>();
  try {
    if (typeof Intl !== "undefined" && "supportedValuesOf" in Intl) {
      for (const tz of Intl.supportedValuesOf("timeZone")) {
        if (!tz.startsWith("Etc/")) {
          zones.add(tz);
        }
      }
    }
  } catch {
    // Fallback below if Intl.supportedValuesOf is unavailable
  }
  zones.add("UTC");
  if (currentValue) {
    zones.add(currentValue);
  }
  return Array.from(zones).sort((a, b) => a.localeCompare(b));
}

export interface TimezoneSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

export function TimezoneSelect({
  id,
  value,
  onChange,
  disabled,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: TimezoneSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const allZones = useMemo(() => getSupportedTimeZones(value), [value]);

  const filteredZones = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allZones;
    return allZones.filter((tz) => tz.toLowerCase().includes(q));
  }, [allZones, query]);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-left text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
          ariaInvalid && "border-danger",
        )}
      >
        <span className="truncate">{value || "Select timezone"}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-50 mt-1 rounded-md border border-border bg-surface p-2 shadow-lg">
          <div className="relative mb-2">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label="Search timezones"
              placeholder="Search timezone (e.g. Kolkata)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-10 pl-8"
              autoFocus
            />
          </div>

          <div role="listbox" aria-label="Timezones" className="max-h-56 overflow-y-auto space-y-0.5">
            {filteredZones.length === 0 ? (
              <div className="px-3 py-2 text-sm text-ink-muted">No matching timezones.</div>
            ) : (
              filteredZones.map((tz) => {
                const selected = tz === value;
                return (
                  <button
                    key={tz}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onChange(tz);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={cn(
                      "flex min-h-10 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer",
                      selected && "bg-brand-50 font-semibold text-brand-600",
                    )}
                  >
                    <span className="truncate">{tz}</span>
                    {selected ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
