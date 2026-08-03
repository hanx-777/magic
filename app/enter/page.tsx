import { redirect } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getAuthReadiness } from '@/lib/auth/readiness';
import { authDisabled } from '@/lib/auth/session';
import { EnterForm } from './client';

/** Sign-in must never be cached — it reflects live env configuration. */
export const dynamic = 'force-dynamic';

export default async function EnterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  // Nothing to sign into on an ungated deployment; sending the user to a
  // login form that accepts no code would just be a dead end.
  if (authDisabled()) redirect('/');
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
              请先设置稳定的会话密钥
            </h1>
            <p className="text-sm leading-6 text-muted-foreground">
              {message ??
                '已启用身份门禁，但服务端缺少 SESSION_SECRET。请管理员补充环境变量后重启服务。'}
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-lg bg-muted/60 p-4 text-sm leading-6">
          <p className="font-medium">迁移到新设备时推荐这样做：</p>
          <pre className="mt-2 overflow-x-auto rounded-md bg-background p-3 text-xs">
            <code>pnpm auth:secret</code>
          </pre>
          <p className="mt-2 text-muted-foreground">
            将输出的 SESSION_SECRET 写入 .env.local 或部署平台环境变量，再重新启动应用。
          </p>
        </div>

        <Button asChild className="mt-5 w-full">
          <a href="/api/health">查看健康检查</a>
        </Button>
      </section>
    </main>
  );
}
