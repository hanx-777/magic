"use client";

import { useState } from "react";
import Link from "next/link";
import { Copy, KeyRound, RotateCcw, Ticket, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { Student } from "@/lib/students/store";

/** Roster import and one-time binding for preserved student records. */
export function RosterManager({
  initialStudents,
}: {
  initialStudents: Student[];
}) {
  const [students, setStudents] = useState(initialStudents);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [savingPassword, setSavingPassword] = useState<string | null>(null);
  const [invitingStudent, setInvitingStudent] = useState<string | null>(null);
  const [inviteCodes, setInviteCodes] = useState<Record<string, string>>({});

  const refresh = async () => {
    const res = await fetch("/api/roster");
    const data = await res.json();
    if (data?.success) setStudents(data.students);
  };

  const handleImport = async () => {
    setBusy(true);
    setMessage(null);
    setErrors([]);
    try {
      const res = await fetch("/api/roster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setMessage(data.error ?? "导入失败");
        if (data.details) setErrors(String(data.details).split("\n"));
        return;
      }
      setMessage(`新增 ${data.added} 人，更新 ${data.updated} 人`);
      setErrors(data.errors ?? []);
      setText("");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  // The response used to be discarded entirely, so a failure looked exactly
  // like a no-op: the row stayed and nothing was reported.
  const handleToggleDisabled = async (id: string, disabled: boolean) => {
    setMessage(null);
    const url = `/api/roster?id=${encodeURIComponent(id)}${disabled ? "&restore=1" : ""}`;
    try {
      const res = await fetch(url, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMessage(data?.error ?? (disabled ? "恢复失败" : "停用失败"));
        return;
      }
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePassword = async (studentId: string) => {
    const password = passwords[studentId] ?? "";
    if (!password) {
      setMessage("请输入密码");
      return;
    }
    setSavingPassword(studentId);
    setMessage(null);
    try {
      const res = await fetch("/api/roster", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMessage(data?.error ?? "密码设置失败");
        return;
      }
      setPasswords((current) => ({ ...current, [studentId]: "" }));
      setMessage("密码已保存");
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPassword(null);
    }
  };

  const handleInvite = async (studentId: string) => {
    setInvitingStudent(studentId);
    setMessage(null);
    try {
      const res = await fetch("/api/roster/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMessage(data?.error ?? "邀请码生成失败");
        return;
      }
      setInviteCodes((current) => ({ ...current, [studentId]: data.code }));
      setMessage("邀请码已生成，请只发送给对应学生");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setInvitingStudent(null);
    }
  };

  const copyInvite = async (code: string) => {
    await navigator.clipboard.writeText(code);
    setMessage("邀请码已复制");
  };

  const handleRevokeInvite = async (studentId: string) => {
    const res = await fetch(
      `/api/roster/invite?studentId=${encodeURIComponent(studentId)}`,
      { method: "DELETE" },
    );
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      setMessage(data?.error ?? "邀请码撤销失败");
      return;
    }
    setInviteCodes((current) => {
      const next = { ...current };
      delete next[studentId];
      return next;
    });
    setMessage("邀请码已撤销");
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 sm:p-10">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">花名册</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            共 {students.filter((s) => !s.disabledAt).length} 人在册（
            {students.length} 条记录）。学生可用原学号和邀请码绑定历史学习记录，密码遗失后由教师重置。
          </p>
        </div>
        <Link href="/teach/class">
          <Button variant="outline" size="sm">
            查看学情
          </Button>
        </Link>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border p-4">
        <Label htmlFor="roster">粘贴名单（每行一个：学号,姓名）</Label>
        <Textarea
          id="roster"
          className="min-h-40 font-mono text-sm"
          placeholder={"2024010101,张三\n2024010102,李四"}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex items-center gap-3">
          <Button onClick={handleImport} disabled={busy || !text.trim()}>
            {busy ? "导入中…" : "导入"}
          </Button>
          {message && (
            <span className="text-sm text-muted-foreground">{message}</span>
          )}
        </div>
        {errors.length > 0 && (
          <ul className="mt-1 list-disc pl-5 text-xs text-amber-600">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          重复导入不会产生重复学生：已存在的学号只更新姓名，学生已有的答题和提交记录保持不变。
        </p>
      </div>

      {students.length > 0 && (
        <div className="overflow-hidden rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">学号</th>
                <th className="px-4 py-2.5 font-medium">姓名</th>
                <th className="px-4 py-2.5 font-medium">账号绑定</th>
                <th className="px-4 py-2.5 font-medium">最近登录</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr
                  key={s.id}
                  className={cn(
                    "border-t",
                    s.disabledAt && "text-muted-foreground",
                  )}
                >
                  <td className="px-4 py-2 font-mono text-xs">{s.studentNo}</td>
                  <td className="px-4 py-2">
                    {s.displayName}
                    {s.disabledAt && (
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px]">
                        已停用
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    {s.disabledAt ? (
                      <span className="text-xs text-muted-foreground">
                        账号已停用
                      </span>
                    ) : (
                      <div className="flex min-w-52 items-center gap-2">
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {s.hasPassword ? "已绑定" : "待绑定"}
                        </span>
                        <input
                          type="password"
                          value={passwords[s.id] ?? ""}
                          onChange={(e) =>
                            setPasswords((current) => ({
                              ...current,
                              [s.id]: e.target.value,
                            }))
                          }
                          placeholder={s.hasPassword ? "重置密码" : "设置密码"}
                          aria-label={`${s.displayName}的登录密码`}
                          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-sm"
                          aria-label={
                            s.hasPassword
                              ? `重置 ${s.displayName} 的密码`
                              : `设置 ${s.displayName} 的密码`
                          }
                          disabled={
                            savingPassword === s.id || !(passwords[s.id] ?? "")
                          }
                          onClick={() => handlePassword(s.id)}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </Button>
                        {!s.hasPassword && (
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            aria-label={`生成 ${s.displayName} 的注册邀请码`}
                            disabled={invitingStudent === s.id}
                            onClick={() => handleInvite(s.id)}
                            title="生成一次性注册邀请码"
                          >
                            <Ticket className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                    {inviteCodes[s.id] && (
                      <div className="mt-1 flex items-center gap-1 text-xs text-amber-700">
                        <code className="max-w-48 truncate rounded bg-amber-50 px-1.5 py-0.5">
                          {inviteCodes[s.id]}
                        </code>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="复制邀请码"
                          onClick={() => copyInvite(inviteCodes[s.id])}
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="撤销邀请码"
                          onClick={() => handleRevokeInvite(s.id)}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">
                    {s.lastSeenAt
                      ? new Date(s.lastSeenAt).toLocaleString("zh-CN", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })
                      : "未登录"}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Button
                      variant="ghost"
                      size={s.disabledAt ? "sm" : "icon-sm"}
                      aria-label={
                        s.disabledAt
                          ? `恢复 ${s.displayName}`
                          : `停用 ${s.displayName}`
                      }
                      onClick={() => handleToggleDisabled(s.id, !!s.disabledAt)}
                    >
                      {s.disabledAt ? (
                        <>
                          <RotateCcw className="h-4 w-4" /> 恢复
                        </>
                      ) : (
                        <X className="h-4 w-4" />
                      )}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
