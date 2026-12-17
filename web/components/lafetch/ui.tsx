import Link from "next/link";
import type { CreatorStatus } from "@/core/lafetch/types";
import { cn } from "@/web/lib/cn";

const STATUS_STYLE: Record<CreatorStatus, string> = {
  ACTIVE: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  REMOVED: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30",
  NOT_ADDED: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
  CHECK_FAILED: "bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-500/30",
  PROFILE_UNAVAILABLE: "bg-neutral-500/15 text-neutral-700 dark:text-neutral-300 border-neutral-500/30",
  PENDING: "bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30",
};

export const STATUS_LABEL: Record<CreatorStatus, string> = {
  ACTIVE: "Active",
  REMOVED: "Removed",
  NOT_ADDED: "Not added",
  CHECK_FAILED: "Check failed",
  PROFILE_UNAVAILABLE: "Profile unavailable",
  PENDING: "Checking…",
};

export function StatusBadge({ status }: { status: CreatorStatus }) {
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", STATUS_STYLE[status])}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground mt-1">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, action, children, className }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-border bg-card text-card-foreground shadow-sm", className)}>
      {title && (
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-border">
          <h2 className="text-sm font-semibold">{title}</h2>
          {action}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Kpi({ label, value, hint, href, tone }: { label: string; value: string | number; hint?: string; href?: string; tone?: "good" | "bad" | "warn" | "muted" }) {
  const toneClass = tone === "good" ? "text-emerald-600 dark:text-emerald-400" : tone === "bad" ? "text-red-600 dark:text-red-400" : tone === "warn" ? "text-amber-600 dark:text-amber-400" : "";
  const inner = (
    <div className="rounded-xl border border-border bg-card p-4 h-full hover:border-primary/40 transition-colors">
      <div className="text-xs uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={cn("text-3xl font-bold tabular-nums mt-1", toneClass)}>{value}</div>
      {hint && <div className="text-xs text-muted-foreground mt-1">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground py-6 text-center">{children}</p>;
}

export const btn = {
  primary: "inline-flex items-center justify-center gap-2 rounded-md bg-primary text-primary-foreground hover:opacity-90 h-9 px-3 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed",
  outline: "inline-flex items-center justify-center gap-2 rounded-md border border-border bg-transparent hover:bg-muted h-9 px-3 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed",
  ghost: "inline-flex items-center justify-center gap-2 rounded-md hover:bg-muted h-8 px-2 text-sm disabled:opacity-50",
  danger: "inline-flex items-center justify-center gap-2 rounded-md border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 h-8 px-2 text-sm disabled:opacity-50",
};

export const field = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
