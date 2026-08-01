'use client';

import { TeachPreview } from '@/components/teach/TeachPreview';
import type { KnowledgePoint } from '@/lib/kp/types';

export function TeachPreviewDemoClient({ draft }: { draft: KnowledgePoint }) {
  return <TeachPreview draft={draft} onRegenerate={() => {}} onPublish={() => {}} />;
}
