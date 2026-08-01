'use client';

import { useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { Student } from '@/lib/students/store';

/**
 * Roster import. A student can only sign in with a number that appears here
 * — self-enrolment is deliberately not offered, because an unrecognised
 * number is a typo or an outsider, and quietly accepting it would corrupt
 * the class data the teacher is about to rely on.
 */
export function RosterManager({ initialStudents }: { initialStudents: Student[] }) {
  const [students, setStudents] = useState(initialStudents);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const refresh = async () => {
    const res = await fetch('/api/roster');
    const data = await res.json();
    if (data?.success) setStudents(data.students);
  };

  const handleImport = async () => {
    setBusy(true);
    setMessage(null);
    setErrors([]);
    try {
      const res = await fetch('/api/roster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setMessage(data.error ?? '导入失败');
        if (data.details) setErrors(String(data.details).split('\n'));
        return;
      }
      setMessage(`新增 ${data.added} 人，更新 ${data.updated} 人`);
      setErrors(data.errors ?? []);
      setText('');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    await fetch(`/api/roster?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refresh();
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 sm:p-10">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">花名册</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            共 {students.length} 人。学生用这里的学号 + 班级码进入。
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
          placeholder={'2024010101,张三\n2024010102,李四'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex items-center gap-3">
          <Button onClick={handleImport} disabled={busy || !text.trim()}>
            {busy ? '导入中…' : '导入'}
          </Button>
          {message && <span className="text-sm text-muted-foreground">{message}</span>}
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
                <th className="px-4 py-2.5 font-medium">最近登录</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id} className="border-t">
                  <td className="px-4 py-2 font-mono text-xs">{s.studentNo}</td>
                  <td className="px-4 py-2">{s.displayName}</td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">
                    {s.lastSeenAt
                      ? new Date(s.lastSeenAt).toLocaleString('zh-CN', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })
                      : '未登录'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`移除 ${s.displayName}`}
                      onClick={() => handleRemove(s.id)}
                    >
                      <X className="h-4 w-4" />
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
