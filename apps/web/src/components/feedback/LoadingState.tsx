import { Loader2 } from "lucide-react";

interface LoadingStateProps {
  label: string;
  compact?: boolean;
}

export function LoadingState({ label, compact = false }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center justify-center gap-2 rounded-atlas border border-atlas-border bg-atlas-surface text-xs text-atlas-muted ${
        compact ? "px-3 py-4" : "px-4 py-8"
      }`}
    >
      <Loader2
        className="h-4 w-4 animate-spin text-atlas-primary"
        aria-hidden="true"
      />
      <span>{label}</span>
    </div>
  );
}
