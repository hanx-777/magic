import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/server";

export default async function TeachLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getSession();
  if (!session || session.role !== "teacher") redirect("/enter");
  return children;
}
