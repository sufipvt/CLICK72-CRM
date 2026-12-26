import { KeyRound, Monitor, ShieldCheck, UserCircle } from "lucide-react";
import { useSearchParams } from "react-router";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { DevicesSection } from "./DevicesSection";
import { PasswordSection } from "./PasswordSection";
import { ProfileSection } from "./ProfileSection";
import { TwoStepSection } from "./TwoStepSection";

type AccountSectionKey = "profile" | "password" | "two-step" | "devices";

const SECTIONS: { key: AccountSectionKey; label: string; icon: typeof UserCircle }[] = [
  { key: "profile", label: "Profile", icon: UserCircle },
  { key: "password", label: "Password", icon: KeyRound },
  { key: "two-step", label: "Two-step login", icon: ShieldCheck },
  { key: "devices", label: "Devices", icon: Monitor },
];

function resolveSection(raw: string | null): AccountSectionKey {
  if (raw === "password" || raw === "two-step" || raw === "devices") {
    return raw;
  }
  return "profile";
}

export function AccountSettingsPage() {
  useDocumentTitle("Account settings");

  const [searchParams, setSearchParams] = useSearchParams();
  const activeSection = resolveSection(searchParams.get("section"));

  function selectSection(key: AccountSectionKey) {
    const next = new URLSearchParams(searchParams);
    if (key === "profile") {
      next.delete("section");
    } else {
      next.set("section", key);
    }
    setSearchParams(next);
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Account settings</h1>
        <p className="text-sm text-ink-muted">
          Manage your name, password, two-step login, and signed-in devices across all businesses.
        </p>
      </div>

      {/* Tabs on laptop (>= 768 px), stacked section buttons on phone (< 768 px) */}
      <nav
        aria-label="Account sections"
        className="flex flex-col gap-1.5 md:flex-row md:gap-1 md:border-b md:border-border"
      >
        {SECTIONS.map((section) => {
          const Icon = section.icon;
          const active = activeSection === section.key;
          return (
            <button
              key={section.key}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => selectSection(section.key)}
              className={cn(
                "flex min-h-11 items-center gap-2.5 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer",
                "rounded-md border md:rounded-none md:rounded-t-sm md:border-0 md:border-b-2",
                active
                  ? "border-brand-500 bg-brand-50 text-brand-600 md:bg-transparent"
                  : "border-border bg-surface text-ink-muted hover:text-ink md:border-transparent md:bg-transparent",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{section.label}</span>
            </button>
          );
        })}
      </nav>

      {activeSection === "profile" ? <ProfileSection /> : null}
      {activeSection === "password" ? <PasswordSection /> : null}
      {activeSection === "two-step" ? <TwoStepSection /> : null}
      {activeSection === "devices" ? <DevicesSection /> : null}
    </div>
  );
}
