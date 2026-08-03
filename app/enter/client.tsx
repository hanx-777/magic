"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type Mode = "student" | "teacher";

/**
 * One form, two roles. The role is decided server-side by which code
 * matches (see /api/auth/login) — this toggle only decides whether to ask
 * for a student number, so a wrong guess here cannot grant the wrong role.
 */
export function EnterForm({ next }: { next?: string }) {
  const [mode, setMode] = useState<Mode>("student");
  const [code, setCode] = useState("");
  const [studentNo, setStudentNo] = useState("");
  const [name, setName] = useState("");
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "teacher"
            ? { code, remember }
            : { code, studentNo, name: name || undefined, remember },
        ),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? "登录失败");
        return;
      }
      // Full navigation, not router.push: the session cookie has to be
      // present on the server render of the destination.
      const fallback = data.role === "teacher" ? "/teach" : "/learn";
      // `startsWith('/')` alone accepts protocol-relative URLs, so
      // ?next=//evil.example would have redirected off-site after a
      // successful login. Browsers also normalise /\ to //.
      const safeNext =
        next &&
        next.startsWith("/") &&
        !next.startsWith("//") &&
        !next.startsWith("/\\")
          ? next
          : fallback;
      window.location.href = safeNext;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-8 px-6 py-16">
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="flex items-center gap-2">
          <Sparkles className="h-7 w-7 text-primary" />
          <h1 className="text-3xl font-bold tracking-tight">MAGIC</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          数据结构与算法 · 可验证的编程学习平台
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex w-full max-w-sm flex-col gap-4 rounded-2xl border p-6 shadow-sm"
      >
        <div className="flex w-full gap-1 rounded-lg bg-muted/60 p-1">
          {(
            [
              ["student", "我是学生"],
              ["teacher", "我是老师"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={cn(
                "flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                mode === m
                  ? "bg-background shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="code">
            {mode === "teacher" ? "教师码" : "班级码"}
          </Label>
          <Input
            id="code"
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            placeholder="向老师获取"
          />
        </div>

        {mode === "student" && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="studentNo">学号</Label>
              <Input
                id="studentNo"
                value={studentNo}
                onChange={(e) => setStudentNo(e.target.value)}
                autoComplete="off"
                placeholder="例如：2024010101"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">姓名（可选）</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
                placeholder="以花名册为准"
              />
            </div>
          </>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex items-center gap-2">
          <Checkbox
            id="remember-login"
            checked={remember}
            onCheckedChange={(checked) => setRemember(checked === true)}
          />
          <Label
            htmlFor="remember-login"
            className="cursor-pointer text-sm font-normal text-muted-foreground"
          >
            记住登录（30 天）
          </Label>
        </div>

        <Button
          type="submit"
          disabled={
            submitting ||
            !code.trim() ||
            (mode === "student" && !studentNo.trim())
          }
        >
          {submitting ? "进入中…" : "进入"}
        </Button>

        <p className="text-xs text-muted-foreground">
          {mode === "teacher"
            ? "教师码用于进入备课、发布和学情管理；勾选记住登录后 30 天内无需重复输入。"
            : "学号用于区分和保存每个人的作答记录，不是防作弊机制。"}
        </p>
      </form>
    </div>
  );
}
