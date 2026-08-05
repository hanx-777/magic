"use client";

import { useState } from "react";
import { BookOpen, GraduationCap, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Mode = "login" | "register";
type RegisterRole = "student" | "teacher";
type LoginRole = "student" | "teacher";

/** Login and registration share one boundary; the server owns the role. */
export function EnterForm({ next }: { next?: string }) {
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [loginRole, setLoginRole] = useState<LoginRole>("student");
  const [registerRole, setRegisterRole] = useState<RegisterRole>("student");
  const [displayName, setDisplayName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const resetForm = (nextMode: Mode) => {
    setMode(nextMode);
    setError(null);
    setPassword("");
    setPasswordConfirmation("");
    setDisplayName("");
    setInviteCode("");
  };

  const redirectAfterAuth = (accountRole: string) => {
    const fallback = accountRole === "teacher" ? "/teach" : "/learn";
    const safeNext =
      next &&
      next.startsWith("/") &&
      !next.startsWith("//") &&
      !next.startsWith("/\\")
        ? next
        : fallback;
    window.location.href = safeNext;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const endpoint =
        mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const body =
        mode === "login"
          ? { username, password, remember, role: loginRole }
          : {
              username,
              password,
              passwordConfirmation,
              role: registerRole,
              displayName,
              inviteCode: inviteCode.trim() || undefined,
              remember,
            };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? (mode === "login" ? "登录失败" : "注册失败"));
        return;
      }
      redirectAfterAuth(data.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const isLogin = mode === "login";
  const canSubmit =
    !submitting &&
    username.trim().length > 0 &&
    password.length > 0 &&
    (isLogin ||
      (passwordConfirmation.length > 0 && displayName.trim().length > 0));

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
        <div className="grid grid-cols-2 rounded-lg bg-muted p-1 text-sm">
          <button
            type="button"
            className={`rounded-md px-3 py-2 transition ${
              isLogin
                ? "bg-background font-medium shadow-sm"
                : "text-muted-foreground"
            }`}
            onClick={() => resetForm("login")}
          >
            登录
          </button>
          <button
            type="button"
            className={`rounded-md px-3 py-2 transition ${
              !isLogin
                ? "bg-background font-medium shadow-sm"
                : "text-muted-foreground"
            }`}
            onClick={() => resetForm("register")}
          >
            注册
          </button>
        </div>

        <div>
          <h2 className="text-lg font-semibold">
            {isLogin ? "账号登录" : "创建账号"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {isLogin
              ? "使用用户名和密码登录；这是身份隔离，不是防作弊认证。"
              : "用户名区分大小写不敏感，密码至少 8 位。密码遗失后由教师重置。"}
          </p>
        </div>

        {isLogin && (
          <div className="flex flex-col gap-1.5">
            <Label>登录身份</Label>
            <div
              className="grid grid-cols-2 gap-2"
              role="group"
              aria-label="登录身份"
            >
              <button
                type="button"
                aria-pressed={loginRole === "student"}
                className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition ${
                  loginRole === "student"
                    ? "border-primary bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted"
                }`}
                onClick={() => setLoginRole("student")}
              >
                <GraduationCap className="h-4 w-4" aria-hidden="true" />
                学生登录
              </button>
              <button
                type="button"
                aria-pressed={loginRole === "teacher"}
                className={`flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition ${
                  loginRole === "teacher"
                    ? "border-primary bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted"
                }`}
                onClick={() => setLoginRole("teacher")}
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                教师登录
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              {loginRole === "student"
                ? "进入学习、练习和习题讲解。"
                : "进入知识点备课、发布和班级学情。"}
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="username">用户名</Label>
          <Input
            id="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            placeholder={isLogin ? "请输入用户名" : "3-32 位字母、数字或 ._-"}
          />
        </div>

        {!isLogin && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="register-role">账号角色</Label>
              <select
                id="register-role"
                value={registerRole}
                onChange={(e) =>
                  setRegisterRole(e.target.value as RegisterRole)
                }
                className="h-10 rounded-md border bg-background px-3 text-sm"
              >
                <option value="student">学生</option>
                <option value="teacher">教师</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="display-name">显示名称</Label>
              <Input
                id="display-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name"
                placeholder="请输入姓名或昵称"
              />
            </div>
            {registerRole === "student" && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="invite-code">历史学习记录绑定邀请码（可选）</Label>
                <Input
                  id="invite-code"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  autoComplete="one-time-code"
                  placeholder="绑定原有学习记录时填写"
                />
              </div>
            )}
            {registerRole === "teacher" && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
                教师注册会立即获得教师权限，仅适合可信内网或演示环境。
              </p>
            )}
          </>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">密码</Label>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={isLogin ? "current-password" : "new-password"}
            placeholder="至少 8 位"
          />
        </div>

        {!isLogin && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password-confirmation">确认密码</Label>
            <Input
              id="password-confirmation"
              type="password"
              value={passwordConfirmation}
              onChange={(e) => setPasswordConfirmation(e.target.value)}
              autoComplete="new-password"
              placeholder="再次输入密码"
            />
          </div>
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

        <Button type="submit" disabled={!canSubmit}>
          {submitting
            ? isLogin
              ? "登录中…"
              : "注册中…"
            : isLogin
              ? "登录"
              : "注册并进入"}
        </Button>

        {isLogin ? (
          <p className="text-xs text-muted-foreground">
            没有账号？点击上方“注册”。密码遗失后请联系教师重置。
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            已有学生记录请使用教师提供的一次性邀请码完成绑定。
          </p>
        )}
      </form>
    </div>
  );
}
