import { Check, Copy, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDocumentTitle } from "@/lib/use-document-title";

interface RecoveryCodesViewProps {
  codes: string[];
  onDone: () => void;
}

export function RecoveryCodesView({ codes, onDone }: RecoveryCodesViewProps) {
  useDocumentTitle("Recovery codes");

  useEffect(() => {
    return () => {
      document.title = "Account settings · Click 72 CRM";
    };
  }, []);

  const [copied, setCopied] = useState(false);
  const [savedChecked, setSavedChecked] = useState(false);

  async function handleCopyAll() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard may be unavailable in restricted contexts; Download .txt remains available.
    }
  }

  function handleDownloadTxt() {
    const content = `Click 72 CRM — Two-step recovery codes\nEach code works once.\n\n${codes.join("\n")}\n`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "click72-recovery-codes.txt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Save your recovery codes</CardTitle>
        <CardDescription>Each code works once. Save them now: we can&apos;t show them again.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div role="alert" className="rounded-md border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm text-ink">
          Each code works once. Save them now: we can&apos;t show them again.
        </div>

        <ul className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface-muted/50 p-4 font-mono text-sm sm:grid-cols-2">
          {codes.map((code) => (
            <li key={code} className="rounded-sm bg-surface px-3 py-1.5 text-center text-ink border border-border/60">
              {code}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={handleCopyAll}>
            {copied ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{copied ? "Copied all" : "Copy all"}</span>
          </Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={handleDownloadTxt}>
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Download .txt</span>
          </Button>
        </div>

        <label className="flex min-h-11 items-center gap-2.5 text-sm text-ink cursor-pointer">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-border accent-brand-500"
            checked={savedChecked}
            onChange={(e) => setSavedChecked(e.target.checked)}
          />
          <span>I saved them</span>
        </label>

        <div className="flex justify-end">
          <Button type="button" className="min-h-11" disabled={!savedChecked} onClick={onDone}>
            Done
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
