import Link from "next/link";

interface EmptyStateCardProps {
  title: string;
  description: string;
  phaseNote: string;
  actionHref?: "/" | "/explorer" | "/microscope" | "/reports";
  actionLabel?: string;
}

export function EmptyStateCard({
  title,
  description,
  phaseNote,
  actionHref,
  actionLabel,
}: EmptyStateCardProps) {
  return (
    <section className="rounded-atlas border border-atlas-border bg-atlas-surface p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-2xl space-y-1.5">
          <h2 className="font-heading text-base font-semibold text-atlas-text">
            {title}
          </h2>
          <p className="text-sm leading-relaxed text-atlas-muted">
            {description}
          </p>
          <p className="tabular-mono text-xs text-atlas-muted">{phaseNote}</p>
        </div>

        {actionHref && actionLabel && (
          <Link
            href={actionHref}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-atlas-primary bg-atlas-primary px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-atlas-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary focus-visible:ring-offset-2"
          >
            {actionLabel}
          </Link>
        )}
      </div>
    </section>
  );
}
