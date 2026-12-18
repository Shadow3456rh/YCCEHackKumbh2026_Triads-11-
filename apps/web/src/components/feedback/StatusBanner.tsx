import type { ReactNode } from "react";
import { AlertCircle, Info, Loader2 } from "lucide-react";

interface StatusBannerProps {
  tone?: "neutral" | "accent";
  title: string;
  detail?: string | null;
  loading?: boolean;
  action?: ReactNode;
}

/**
 * Operational status banner using strictly neutral slate or primary blue tones.
 * Never uses green/yellow/orange/red severity colors for operational messaging.
 */
export function StatusBanner({
  tone = "neutral",
  title,
  detail,
  loading = false,
  action,
}: StatusBannerProps) {
  const borderClass =
    tone === "accent"
      ? "border-atlas-primary/30 bg-atlas-primary/5"
      : "border-atlas-border bg-atlas-bg/80";

  return (
    <div
      role="status"
      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs ${borderClass}`}
    >
      {loading ? (
        <Loader2
          className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-atlas-primary"
          aria-hidden="true"
        />
      ) : tone === "accent" ? (
        <Info
          className="mt-0.5 h-4 w-4 shrink-0 text-atlas-primary"
          aria-hidden="true"
        />
      ) : (
        <AlertCircle
          className="mt-0.5 h-4 w-4 shrink-0 text-atlas-muted"
          aria-hidden="true"
        />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-atlas-text">{title}</p>
        {detail && <p className="break-words text-atlas-muted">{detail}</p>}
        {action && <div className="flex flex-wrap gap-2 pt-1">{action}</div>}
      </div>
    </div>
  );
}
