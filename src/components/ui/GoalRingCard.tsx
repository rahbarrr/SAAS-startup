import Link from "next/link";
import type { ReactNode } from "react";

export interface GoalRingSegment {
  label: string;
  value: string | number;
}

export interface GoalRingCardProps {
  title: string;
  subtitle: string;
  value: string | number;
  totalLabel?: string;
  targetText?: string;
  percentage: number;
  icon?: ReactNode;
  tone?: "blue" | "obsidian" | "emerald" | "amber" | "danger";
  variant?: "primary" | "dark" | "success" | "warning" | "danger";
  badge?: ReactNode;
  actionHref?: string;
  actionLabel?: string;
  ruleSummary?: string;
  primarySegmentLabel?: string;
  secondarySegmentLabel?: string;
  primarySegment?: GoalRingSegment;
  secondarySegment?: GoalRingSegment;
}

export function GoalRingCard({
  title,
  value,
  subtitle,
  badge,
  actionHref,
  actionLabel,
  ruleSummary,
  icon,
  totalLabel,
  targetText,
  primarySegmentLabel,
  secondarySegmentLabel,
  primarySegment,
  secondarySegment,
}: GoalRingCardProps): ReactNode {
  const breakdown = [
    primarySegmentLabel ??
      (primarySegment && primarySegment.label + " · " + primarySegment.value),
    secondarySegmentLabel ??
      (secondarySegment && secondarySegment.label + " · " + secondarySegment.value),
  ].filter(Boolean);
  return (
    <article className="kpi-card metric-summary">
      <div className="metric-heading">
        <h2>{title}</h2>
        {icon && <span aria-hidden="true">{icon}</span>}
        {badge}
      </div>
      <strong className="metric-value">{value}</strong>
      <p className="card-meta">{totalLabel ?? targetText ?? subtitle}</p>
      {(ruleSummary || breakdown.length > 0) && (
        <details>
          <summary>Details</summary>
          <p>{subtitle}</p>
          {breakdown.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
          {ruleSummary && <p>{ruleSummary}</p>}
        </details>
      )}
      {actionHref && actionLabel && <Link href={actionHref}>{actionLabel}</Link>}
    </article>
  );
}
