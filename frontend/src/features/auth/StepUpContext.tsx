import { createContext, lazy, Suspense, useCallback, useContext, useRef, useState } from "react";
import { ApiHttpError } from "@/lib/api-error";

const LazyStepUpDialog = lazy(async () => ({
  default: (await import("./StepUpDialog")).StepUpDialog,
}));

export class StepUpCancelledError extends Error {
  constructor() {
    super("Step-up confirmation cancelled.");
    this.name = "StepUpCancelledError";
  }
}

export function isStepUpCancelled(error: unknown): boolean {
  return error instanceof StepUpCancelledError;
}

function isStepUpRequiredError(error: unknown): boolean {
  return (
    error instanceof ApiHttpError &&
    error.status === 401 &&
    error.parsed.code === "MFA_REQUIRED" &&
    error.parsed.fieldList[0]?.path === "stepUp"
  );
}

interface StepUpContextValue {
  withStepUp: <T>(run: () => Promise<T>) => Promise<T>;
}

const StepUpContext = createContext<StepUpContextValue | null>(null);

export function StepUpProvider({ children }: { children: React.ReactNode }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [hasOpenedDialog, setHasOpenedDialog] = useState(false);
  const pendingResolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const requestStepUp = useCallback(() => {
    if (pendingResolverRef.current) {
      pendingResolverRef.current(false);
      pendingResolverRef.current = null;
    }
    setHasOpenedDialog(true);
    setDialogOpen(true);
    return new Promise<boolean>((resolve) => {
      pendingResolverRef.current = resolve;
    });
  }, []);

  const handleComplete = useCallback((confirmed: boolean) => {
    setDialogOpen(false);
    const resolve = pendingResolverRef.current;
    pendingResolverRef.current = null;
    resolve?.(confirmed);
  }, []);

  const withStepUp = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (err) {
        if (!isStepUpRequiredError(err)) {
          throw err;
        }
        const confirmed = await requestStepUp();
        if (!confirmed) {
          throw new StepUpCancelledError();
        }
        // Retry the original request once after step-up confirmation.
        return await run();
      }
    },
    [requestStepUp],
  );

  return (
    <StepUpContext.Provider value={{ withStepUp }}>
      {children}
      {hasOpenedDialog ? (
        <Suspense fallback={null}>
          <LazyStepUpDialog open={dialogOpen} onComplete={handleComplete} />
        </Suspense>
      ) : null}
    </StepUpContext.Provider>
  );
}

export function useStepUp(): StepUpContextValue {
  const ctx = useContext(StepUpContext);
  if (!ctx) {
    throw new Error("useStepUp must be used inside StepUpProvider.");
  }
  return ctx;
}
