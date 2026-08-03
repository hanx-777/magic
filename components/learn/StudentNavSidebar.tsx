"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  MessageCircleQuestion,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The nav items themselves — adding a third/fourth tab later is one entry
 * here, nothing else in this component changes. `isActive` is a function
 * (not a plain path string) because 习题讲解 covers both `/learn/ask` and its
 * history detail route `/learn/ask/[askId]`, a prefix match, while 知识点 is
 * an exact match (a knowledge-point detail page `/learn/[kpId]` is a
 * deliberately separate, sidebar-less full-screen route — see this
 * component's usage site, app/learn/(sidebar)/layout.tsx).
 */
const NAV_ITEMS = [
  {
    href: "/learn",
    label: "知识点",
    icon: BookOpen,
    isActive: (pathname: string) => pathname === "/learn",
  },
  {
    href: "/learn/ask",
    label: "习题讲解",
    icon: MessageCircleQuestion,
    isActive: (pathname: string) => pathname.startsWith("/learn/ask"),
  },
] as const;

/**
 * Left-side vertical tab bar switching between student-facing sections.
 * Deliberately plain `<Link>`s styled as vertical tabs, not Radix `Tabs`
 * (components/ui/tabs.tsx) — Tabs switches content via internal state for
 * one page, but these are real routes (browser back/forward and direct URL
 * access must keep working), so navigation has to actually navigate.
 *
 * Collapse state is a plain `useState`, not persisted — this is a low-stakes
 * UI preference, not data; wiring it through the zustand+KVStore machinery
 * lib/store/settings.ts uses for the settings dialog's own sidebar would be
 * more ceremony than the feature warrants. Add persistence later if it turns
 * out people actually want it to stick across reloads.
 */
export function StudentNavSidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <nav
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 flex h-14 shrink-0 flex-row gap-1 border-t bg-background/95 p-1.5 backdrop-blur transition-[width] duration-200 sm:sticky sm:inset-x-auto sm:top-0 sm:h-dvh sm:flex-col sm:border-r sm:border-t-0 sm:bg-background/60 sm:p-2",
        collapsed ? "sm:w-14" : "sm:w-48",
      )}
    >
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="mb-1 hidden h-9 w-9 items-center justify-center self-end rounded-md text-muted-foreground hover:bg-muted hover:text-foreground sm:flex"
        title={collapsed ? "展开导航" : "收起导航"}
        aria-label={collapsed ? "展开导航" : "收起导航"}
      >
        {collapsed ? (
          <ChevronRight className="h-4 w-4" />
        ) : (
          <ChevronLeft className="h-4 w-4" />
        )}
      </button>

      {NAV_ITEMS.map((item) => {
        const active = item.isActive(pathname);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            title={collapsed ? item.label : undefined}
            className={cn(
              "flex min-w-0 flex-1 items-center justify-center gap-2 rounded-md px-2 py-2 text-sm font-medium transition-colors sm:w-full sm:flex-none sm:justify-start sm:gap-2.5 sm:px-2.5",
              collapsed && "sm:justify-center sm:px-0",
              active
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className={cn("truncate", collapsed && "sm:hidden")}>
              {item.label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
