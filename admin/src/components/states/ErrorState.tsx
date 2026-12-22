import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export interface ErrorStateProps {
  message?: string;
  requestId?: string;
  onRetry?: () => void;
}

export function ErrorState({
  message = "Something went wrong. Please try again.",
  requestId,
  onRetry,
}: ErrorStateProps) {
  return (
    <Card role="alert" className="border-danger/30">
      <CardContent className="flex flex-col items-center justify-center py-10 text-center">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-danger/10 text-danger">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="text-base font-semibold text-ink">Unable to load</h3>
        <p className="mt-1 max-w-sm text-sm text-ink-muted">{message}</p>
        {requestId ? <p className="mt-2 text-xs text-ink-muted">Request ID: {requestId}</p> : null}
        {onRetry ? (
          <Button type="button" variant="outline" className="mt-4 min-h-11" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
