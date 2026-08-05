import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAuthReadiness } from "@/lib/auth/readiness";
import { EnterForm } from "./client";

/** Sign-in must never be cached — it reflects live env configuration. */
export const dynamic = "force-dynamic";

export default async function EnterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const readiness = getAuthReadiness();
  if (!readiness.ready) return <AuthNotReady message={readiness.message} />;
  const { next } = await searchParams;
  return <EnterForm next={next} />;
}

function AuthNotReady({ message }: { message: string | null }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-16">
      <section className="w-full max-w-lg rounded-2xl border bg-background p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-full bg-amber-100 p-2 text-amber-700">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium text-amber-700">认证配置未完成</p>
            <h1 className="text-2xl font-semibold tracking-tight">
              请先完成账号认证配置
            </h1>
            <p className="text-sm leading-6 text-muted-foreground">
              {message ??
                "服务端缺少 SESSION_SECRET。请管理员补充环境变量后重启应用。"}
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-lg bg-muted/60 p-4 text-sm leading-6">
          <p className="font-medium">当前认证方式</p>
          <p className="mt-2 text-muted-foreground">
            系统使用用户名、密码和 SQLite 数据库会话进行身份隔离。旧版教师码、班级码和签名 Cookie 不再可用。
          </p>
        </div>

        <Button asChild className="mt-5 w-full">
          <a href="/api/health">查看健康检查</a>
        </Button>
      </section>
    </main>
  );
}
