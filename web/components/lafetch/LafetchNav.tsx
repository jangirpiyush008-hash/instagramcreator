"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export const LAFETCH_NAV = [
  { href: "/la-fetch", label: "Overview" },
  { href: "/la-fetch/creators", label: "All Creators" },
  { href: "/la-fetch/active", label: "Active Links" },
  { href: "/la-fetch/removed", label: "Removed Links" },
  { href: "/la-fetch/not-added", label: "Not Added" },
  { href: "/la-fetch/history", label: "Monitoring History" },
  { href: "/la-fetch/automations", label: "Automations" },
  { href: "/la-fetch/settings", label: "Settings" },
] as const;

function isActive(pathname: string, href: string) {
  if (href === "/la-fetch") return pathname === "/la-fetch";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function LafetchSidebar({ counts }: { counts: Record<string, number> }) {
  const pathname = usePathname() ?? "/la-fetch";
  return (
    <nav className="flex-1 overflow-y-auto py-6 px-3 space-y-1" aria-label="LaFetch Creator Monitor">
      {LAFETCH_NAV.map((item) => {
        const active = isActive(pathname, item.href);
        const count = counts[item.href];
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={
              "flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-sm transition-colors " +
              (active ? "bg-primary/10 text-foreground font-semibold" : "text-foreground/75 hover:text-foreground hover:bg-muted/60")
            }
          >
            <span className="truncate">{item.label}</span>
            {count !== undefined && <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

export function LafetchMobileNav() {
  const pathname = usePathname() ?? "/la-fetch";
  return (
    <nav className="md:hidden -mx-4 px-4 overflow-x-auto border-b border-border" aria-label="LaFetch Creator Monitor">
      <div className="flex gap-1 py-2 w-max">
        {LAFETCH_NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={
              "px-3 py-1.5 rounded-full text-sm whitespace-nowrap " +
              (isActive(pathname, item.href) ? "bg-primary text-primary-foreground" : "bg-muted/60 text-foreground/80")
            }
          >
            {item.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
