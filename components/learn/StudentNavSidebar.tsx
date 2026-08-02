'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookOpen, ChevronLeft, ChevronRight, MessageCircleQuestion } from 'lucide-react';
import { cn } from '@/lib/utils';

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
    href: '/learn',
    label: '知识点',
    icon: BookOpen,
    isActive: (pathname: string) => pathname === '/learn',
  },
  {
    href: '/learn/ask',
    label: '习题讲解',
    icon: MessageCircleQuestion,
    isActive: (pathname: string) => pathname.startsWith('/learn/ask'),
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
        'sticky top-0 flex h-dvh shrink-0 flex-col gap-1 border-r bg-background/60 p-2 transition-[width] duration-200',
        collapsed ? 'w-14' : 'w-48',
      )}
    >
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="mb-1 flex h-9 w-9 items-center justify-center self-end rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        title={collapsed ? '展开导航' : '收起导航'}
        aria-label={collapsed ? '展开导航' : '收起导航'}
      >
        {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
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
              'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
              collapsed && 'justify-center px-0',
              active
                ? 'bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
