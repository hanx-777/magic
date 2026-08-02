'use client';

import { useState } from 'react';
import Link from 'next/link';
import { LanguageSwitcher } from '@/components/language-switcher';
import { Button } from '@/components/ui/button';
import { Settings, Sparkles, GraduationCap, NotebookPen } from 'lucide-react';
import { SettingsDialog } from '@/components/settings';
import { cn } from '@/lib/utils';

export default function Home() {
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center gap-10 bg-background px-6 py-16">
      <div className="absolute top-6 right-6 flex items-center gap-2">
        <LanguageSwitcher />
        <Button variant="outline" size="icon" onClick={() => setSettingsOpen(true)}>
          <Settings className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex flex-col items-center gap-2 text-center">
        <div className="flex items-center gap-2">
          <Sparkles className="h-8 w-8 text-primary sm:h-9 sm:w-9" />
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">MAGIC</h1>
        </div>
        <p className="text-sm text-muted-foreground">数据结构与算法 · 可验证的编程学习平台</p>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row">
        <EntryCard
          href="/learn"
          icon={<GraduationCap className="h-5 w-5" />}
          title="学生端"
          subtitle="知识点学习"
          description="讲解演示 · 概念检查 · 编程练习 · 习题讲解"
          primary
        />
        <EntryCard
          href="/teach"
          icon={<NotebookPen className="h-5 w-5" />}
          title="教师端"
          subtitle="备课助手"
          description="AI 生成讲解草稿，预览后一键发布"
        />
      </div>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

function EntryCard({
  href,
  icon,
  title,
  subtitle,
  description,
  primary = false,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  description: string;
  primary?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'flex w-72 flex-col gap-3 rounded-2xl border p-6 text-left shadow-sm transition-colors',
        primary
          ? 'border-primary/40 bg-primary/5 hover:border-primary/60 hover:bg-primary/10'
          : 'border-border bg-card hover:border-primary/30 hover:bg-muted/50',
      )}
    >
      <span
        className={cn(
          'flex h-10 w-10 items-center justify-center rounded-full',
          primary ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground',
        )}
      >
        {icon}
      </span>
      <div className="flex flex-col gap-0.5">
        <p className="text-base font-semibold">
          {title} <span className="font-normal text-muted-foreground">· {subtitle}</span>
        </p>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </Link>
  );
}
