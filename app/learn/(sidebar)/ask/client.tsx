"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Code2, ImagePlus, Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { getModelRequestHeaders } from "@/lib/client/model-headers";

interface UploadedAttachment {
  id: string;
  url: string;
  expiresAt: number;
}

export function AskWorkspace({
  kpId,
  history,
}: {
  kpId?: string;
  history: Array<{ id: string; question: string; createdAt: number }>;
}) {
  const router = useRouter();
  const [clientId] = useState(() => crypto.randomUUID());
  const [question, setQuestion] = useState("");
  const [myAttempt, setMyAttempt] = useState("");
  const [initialCode, setInitialCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [image, setImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!image) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const uploadImage = async (): Promise<UploadedAttachment | null> => {
    if (!image) return null;
    const response = await fetch("/api/learn/ask/upload", {
      method: "POST",
      headers: { "Content-Type": image.type },
      body: image,
    });
    const data = await response.json();
    if (!response.ok || !data.success)
      throw new Error(data.error ?? "题目截图上传失败");
    return data.attachment;
  };

  const submit = async () => {
    if (!question.trim() && !image) return;
    setBusy(true);
    setError(null);
    try {
      const attachment = await uploadImage();
      const response = await fetch("/api/learn/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getModelRequestHeaders(),
        },
        body: JSON.stringify({
          action: "new",
          mode: "studio",
          question,
          myAttempt: myAttempt || undefined,
          initialCode: initialCode || undefined,
          attachmentId: attachment?.id,
          kpId,
          clientId,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "讲题会话创建失败");
      router.push(`/learn/ask/${encodeURIComponent(data.askId)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 p-5 sm:p-10">
      <div>
        <h1 className="text-xl font-semibold">习题讲解</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          贴入计算机学科题目，Agent 会按题型编排讲解、演算、动画或代码运行。
        </p>
      </div>

      <section className="flex flex-col gap-5 border-y py-6">
        <div className="flex flex-col gap-2">
          <Label htmlFor="question">题目</Label>
          <Textarea
            id="question"
            className="min-h-36 text-base"
            maxLength={4000}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="输入题目文字，也可以只上传清晰截图"
          />
        </div>

        {previewUrl && (
          <div className="relative w-fit max-w-full border bg-muted/20 p-2">
            {/* Object URLs are local previews and do not need Next Image optimization. */}
            <img
              src={previewUrl}
              alt="题目截图预览"
              className="max-h-56 max-w-full object-contain"
            />
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              className="absolute right-2 top-2 bg-background"
              onClick={() => setImage(null)}
              aria-label="移除截图"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 border px-3 py-2 text-sm transition-colors hover:bg-muted">
            <ImagePlus className="h-4 w-4" />
            {image ? "更换截图" : "上传截图"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(event) => setImage(event.target.files?.[0] ?? null)}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowCode((value) => !value)}
          >
            <Code2 className="h-4 w-4" />
            {showCode ? "收起已有代码" : "添加已有代码"}
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="attempt">我已经想到的（可选）</Label>
          <Textarea
            id="attempt"
            className="min-h-20"
            maxLength={2000}
            value={myAttempt}
            onChange={(event) => setMyAttempt(event.target.value)}
            placeholder="写下已经尝试过的方法、计算或卡住的位置"
          />
        </div>

        {showCode && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="initial-code">已有 Python 代码</Label>
            <Textarea
              id="initial-code"
              className="min-h-40 font-mono text-sm"
              maxLength={50000}
              value={initialCode}
              onChange={(event) => setInitialCode(event.target.value)}
              spellCheck={false}
              placeholder="def solve(...):"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => void submit()}
            disabled={busy || (!question.trim() && !image)}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            {busy ? "正在创建学习路径…" : "开始讲解"}
          </Button>
          <span className="text-xs text-muted-foreground">
            截图保留 30 天；提问和学习结果对班级老师可见。
          </span>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </section>

      {history.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">继续以前的题目</h2>
          <div className="divide-y border-y">
            {history.map((item) => (
              <Link
                key={item.id}
                href={`/learn/ask/${item.id}`}
                className="flex items-center justify-between gap-4 px-2 py-3 text-sm hover:bg-muted/40"
              >
                <span className="min-w-0 truncate">{item.question}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {new Date(item.createdAt).toLocaleDateString("zh-CN")}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
