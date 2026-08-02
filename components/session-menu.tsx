'use client';

import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface SessionInfo {
  role: 'teacher' | 'student';
  name: string | null;
}

/**
 * Shows who is signed in, and lets them sign out.
 *
 * Both halves matter for a classroom. There was no sign-out control anywhere
 * in the app and the cookie lasts 30 days, so on a shared lab machine the
 * next student to sit down silently recorded all of their answers and code
 * under the previous student's name — which defeats the one guarantee this
 * system exists to make. Showing the current name at all times is what makes
 * "I'm logged in as someone else" visible before the work is done, not after.
 */
export function SessionMenu() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/session')
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.session) setSession(d.session);
      })
      .catch(() => {
        /* ungated deployment or offline — nothing to show */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!session) return null;

  const signOut = async () => {
    setBusy(true);
    try {
      await fetch('/api/auth/session', { method: 'DELETE' });
    } finally {
      // Full navigation so every server component re-renders without the
      // cookie; a client-side push would keep the old identity's RSC payload.
      window.location.href = '/enter';
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <span className="max-w-32 truncate text-xs text-muted-foreground">
        {session.name ?? (session.role === 'teacher' ? '教师' : '学生')}
      </span>
      <Button
        variant="outline"
        size="icon-sm"
        onClick={signOut}
        disabled={busy}
        aria-label="退出登录"
        title="退出登录"
      >
        <LogOut className="h-4 w-4" />
      </Button>
    </div>
  );
}
