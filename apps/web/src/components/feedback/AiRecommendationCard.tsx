"use client";

import React from "react";
import { CheckCircle2, Info, Sparkles } from "lucide-react";

export interface AiRecommendationData {
  source: "gemini" | "cache" | "offline";
  model: string | null;
  summary: string;
  observations: string[];
  actions: string[];
  watchout: string;
  tokens_used: number;
}

interface AiRecommendationCardProps {
  loading: boolean;
  data: AiRecommendationData | null;
  error: string | null;
}

export function AiRecommendationCard({
  loading,
  data,
  error,
}: AiRecommendationCardProps) {
  return (
    <section
      aria-label="Quick field advice"
      className="atlas-card overflow-hidden bg-[linear-gradient(135deg,#F7FBFF_0%,#EDF4FF_55%,#F9FCFF_100%)] p-4 sm:p-5"
    >
      <div className="flex items-center gap-2.5 pb-3">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-atlas-primary text-white shadow-sm">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h3 className="font-heading text-sm font-semibold text-atlas-text sm:text-base">
            Quick Field Advice
          </h3>
          <p className="text-[11px] text-atlas-muted">
            Simple guidance based on this spot&apos;s crop scores
          </p>
        </div>
      </div>

      {loading ? (
        <div className="atlas-soft-panel space-y-2 p-3.5 text-xs text-atlas-muted">
          <div className="flex items-center gap-2 font-medium text-atlas-primary">
            <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
            <span>Writing simple advice for this spot…</span>
          </div>
          <div className="h-2.5 w-3/4 animate-pulse rounded-full bg-white/80" />
          <div className="h-2.5 w-1/2 animate-pulse rounded-full bg-white/80" />
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-white/80 p-3 text-xs text-atlas-muted">
          {error}
        </div>
      ) : data ? (
        <div className="space-y-3">
          <div className="rounded-2xl bg-white/95 px-4 py-3 shadow-sm">
            <p className="text-sm font-semibold leading-relaxed text-atlas-text">
              {data.summary}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-2xl bg-white/75 p-3">
              <p className="mb-1.5 text-[11px] font-semibold text-atlas-muted">
                What we saw
              </p>
              <ul className="space-y-1.5 text-xs leading-relaxed text-atlas-text">
                {data.observations.map((obs, idx) => (
                  <li key={`obs-${idx}`} className="flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-atlas-primary"
                    />
                    <span>{obs}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl bg-white/75 p-3">
              <p className="mb-1.5 text-[11px] font-semibold text-atlas-muted">
                What to do next
              </p>
              <ul className="space-y-1.5 text-xs leading-relaxed text-atlas-text">
                {data.actions.map((act, idx) => (
                  <li key={`act-${idx}`} className="flex items-start gap-2">
                    <CheckCircle2
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-atlas-primary"
                      aria-hidden="true"
                    />
                    <span>{act}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <p className="flex items-start gap-1.5 px-1 text-[11px] leading-relaxed text-atlas-muted">
            <Info
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-atlas-primary"
              aria-hidden="true"
            />
            <span>{data.watchout}</span>
          </p>
        </div>
      ) : (
        <p className="text-xs text-atlas-muted">
          Pick a spot on the map to get simple field advice.
        </p>
      )}
    </section>
  );
}
