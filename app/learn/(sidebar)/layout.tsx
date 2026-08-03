import type { ReactNode } from "react";
import { StudentNavSidebar } from "@/components/learn/StudentNavSidebar";

/**
 * Route-group layout (the `(sidebar)` segment doesn't appear in the URL) —
 * wraps only /learn and /learn/ask* with the persistent left tab bar.
 * /learn/[kpId] deliberately sits outside this group: it's a full-screen
 * ModuleSwitcher page with no SiteHeader, and a sidebar competing for space
 * there would undercut that immersive, distraction-free design.
 */
export default function LearnSidebarLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh pb-14 sm:pb-0">
      <StudentNavSidebar />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
