import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { StudentNavSidebar } from "@/components/learn/StudentNavSidebar";
import { getSession } from "@/lib/auth/server";

/**
 * Route-group layout (the `(sidebar)` segment doesn't appear in the URL) —
 * wraps only /learn and /learn/ask* with the persistent left tab bar.
 * /learn/[kpId] deliberately sits outside this group: it's a full-screen
 * ModuleSwitcher page with no SiteHeader, and a sidebar competing for space
 * there would undercut that immersive, distraction-free design.
 */
export default async function LearnSidebarLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (!(await getSession())) redirect("/enter");
  return (
    <div className="flex min-h-dvh pb-14 sm:pb-0">
      <StudentNavSidebar />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
