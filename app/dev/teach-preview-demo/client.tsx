'use client';

import { useCallback, useState } from 'react';
import { produce } from 'immer';
import { TeachPreview } from '@/components/teach/TeachPreview';
import type { KnowledgePoint } from '@/lib/kp/types';

/** No-LLM-call testbed for TeachPreview's editing UI — owns its own draft state the same way app/teach/page.tsx does. */
export function TeachPreviewDemoClient({ draft: initialDraft }: { draft: KnowledgePoint }) {
  const [draft, setDraft] = useState(initialDraft);
  const updateDraft = useCallback((recipe: (kp: KnowledgePoint) => void) => {
    setDraft((prev) => produce(prev, recipe));
  }, []);

  return <TeachPreview draft={draft} onDraftChange={updateDraft} onRegenerate={() => {}} onPublish={() => {}} />;
}
