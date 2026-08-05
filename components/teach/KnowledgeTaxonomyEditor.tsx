"use client";

import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { KnowledgePoint } from "@/lib/kp/types";
import type {
  AssessmentTag,
  EvidenceType,
  KnowledgeConcept,
} from "@/lib/knowledge/types";
import { cn } from "@/lib/utils";

const EVIDENCE_LABEL: Record<EvidenceType, string> = {
  recall: "记忆",
  comprehension: "理解",
  application: "应用",
  analysis: "分析",
  debugging: "调试",
};

export function summarizeRootConceptSelections(
  conceptIds: readonly string[],
  concepts: readonly KnowledgeConcept[],
): Array<{ id: string; title: string; unavailable: boolean }> {
  const byId = new Map(concepts.map((concept) => [concept.id, concept]));
  return conceptIds.map((id) => {
    const concept = byId.get(id);
    return {
      id,
      title: concept?.title ?? id,
      unavailable: !concept,
    };
  });
}

export function KnowledgeTaxonomyEditor({
  draft,
  concepts,
  onDraftChange,
}: {
  draft: KnowledgePoint;
  concepts: KnowledgeConcept[];
  onDraftChange: (recipe: (kp: KnowledgePoint) => void) => void;
}) {
  const [query, setQuery] = useState("");
  const conceptById = useMemo(
    () => new Map(concepts.map((concept) => [concept.id, concept])),
    [concepts],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return concepts.slice(0, 12);
    return concepts
      .filter((concept) =>
        [concept.id, concept.title, concept.moduleId, ...concept.aliases].some(
          (value) => value.toLowerCase().includes(q),
        ),
      )
      .slice(0, 12);
  }, [concepts, query]);
  const selected = summarizeRootConceptSelections(
    draft.conceptIds ?? [],
    concepts,
  );
  const selectedConcepts = (draft.conceptIds ?? [])
    .map((id) => conceptById.get(id))
    .filter((concept): concept is KnowledgeConcept => Boolean(concept));
  const prerequisiteIds = Array.from(
    new Set(selectedConcepts.flatMap((concept) => concept.prerequisites)),
  );
  const objectives = selectedConcepts.flatMap(
    (concept) => concept.learningObjectives,
  );

  const addRootConcept = (conceptId: string) => {
    onDraftChange((kp) => {
      const current = kp.conceptIds ?? [];
      if (!current.includes(conceptId)) kp.conceptIds = [...current, conceptId];
    });
  };
  const removeRootConcept = (conceptId: string) => {
    onDraftChange((kp) => {
      kp.conceptIds = (kp.conceptIds ?? []).filter((id) => id !== conceptId);
    });
  };

  return (
    <section className="rounded-lg border border-dashed p-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">知识体系</h2>
        <p className="text-xs text-muted-foreground">
          发布前确认主知识点、题目标签和前置能力。
        </p>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="taxonomy-search">搜索知识点</Label>
            <Input
              id="taxonomy-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="输入名称、ID 或别名"
            />
            <div className="grid gap-2 sm:grid-cols-2">
              {filtered.map((concept) => (
                <button
                  key={concept.id}
                  type="button"
                  onClick={() => addRootConcept(concept.id)}
                  className="flex min-w-0 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/40"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {concept.title}
                    </span>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">
                      {concept.id}
                    </span>
                  </span>
                  <Plus
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                </button>
              ))}
            </div>
          </div>

          <TagEditor
            title="编程练习标签"
            tags={draft.exercise.assessmentTags ?? []}
            concepts={concepts}
            onChange={(tags) =>
              onDraftChange((kp) => void (kp.exercise.assessmentTags = tags))
            }
          />
          {draft.conceptCheck.map((question, index) => (
            <TagEditor
              key={question.id}
              title={`概念题 ${index + 1} 标签`}
              tags={question.assessmentTags ?? []}
              concepts={concepts}
              onChange={(tags) =>
                onDraftChange((kp) => {
                  kp.conceptCheck[index].assessmentTags = tags;
                })
              }
            />
          ))}
        </div>

        <aside className="flex flex-col gap-4">
          <div>
            <p className="text-xs font-medium text-muted-foreground">
              主知识点
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {selected.length === 0 && (
                <Badge variant="secondary">未映射</Badge>
              )}
              {selected.map((concept) => (
                <Badge
                  key={concept.id}
                  variant={concept.unavailable ? "outline" : "secondary"}
                  className={cn("gap-1", concept.unavailable && "text-red-600")}
                >
                  {concept.title}
                  {concept.unavailable && "（不可用）"}
                  <button
                    type="button"
                    onClick={() => removeRootConcept(concept.id)}
                    aria-label={`移除 ${concept.title}`}
                  >
                    <X className="h-3 w-3" aria-hidden />
                  </button>
                </Badge>
              ))}
            </div>
          </div>
          <SummaryBlock
            title="前置知识"
            empty="选择主知识点后显示"
            items={prerequisiteIds.map(
              (id) => conceptById.get(id)?.title ?? id,
            )}
          />
          <SummaryBlock
            title="关联能力"
            empty="选择主知识点后显示"
            items={objectives}
          />
        </aside>
      </div>
    </section>
  );
}

function TagEditor({
  title,
  tags,
  concepts,
  onChange,
}: {
  title: string;
  tags: AssessmentTag[];
  concepts: KnowledgeConcept[];
  onChange: (tags: AssessmentTag[]) => void;
}) {
  const [selectedConceptId, setSelectedConceptId] = useState(
    concepts[0]?.id ?? "",
  );
  const total = tags.reduce((sum, tag) => sum + tag.weight, 0);
  const hasBadTotal = tags.length > 0 && Math.abs(total - 1) > 1e-6;

  const updateTag = (index: number, patch: Partial<AssessmentTag>) => {
    onChange(tags.map((tag, i) => (i === index ? { ...tag, ...patch } : tag)));
  };

  return (
    <div className="rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        <span
          className={cn(
            "text-xs",
            hasBadTotal ? "text-red-600" : "text-muted-foreground",
          )}
        >
          权重合计 {total.toFixed(2)}
        </span>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {tags.map((tag, index) => (
          <div
            key={`${tag.conceptId}-${index}`}
            className="grid gap-2 rounded-md bg-muted/30 p-2 sm:grid-cols-[minmax(0,1fr)_5rem_7rem_5rem_auto]"
          >
            <Select
              value={tag.conceptId}
              onValueChange={(value) => updateTag(index, { conceptId: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {concepts.map((concept) => (
                  <SelectItem key={concept.id} value={concept.id}>
                    {concept.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="number"
              min="0"
              step="0.1"
              value={tag.weight}
              aria-label="标签权重"
              onChange={(event) =>
                updateTag(index, { weight: Number(event.target.value) })
              }
            />
            <Select
              value={tag.evidenceType}
              onValueChange={(value) =>
                updateTag(index, { evidenceType: value as EvidenceType })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(EVIDENCE_LABEL).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="number"
              min="1"
              max="5"
              value={tag.expectedDifficulty}
              aria-label="预期难度"
              onChange={(event) =>
                updateTag(index, {
                  expectedDifficulty: Number(
                    event.target.value,
                  ) as AssessmentTag["expectedDifficulty"],
                })
              }
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => onChange(tags.filter((_, i) => i !== index))}
              aria-label="移除标签"
            >
              <X className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        ))}
        <div className="flex gap-2">
          <Select
            value={selectedConceptId}
            onValueChange={setSelectedConceptId}
          >
            <SelectTrigger className="min-w-0 flex-1">
              <SelectValue placeholder="选择知识点" />
            </SelectTrigger>
            <SelectContent>
              {concepts.map((concept) => (
                <SelectItem key={concept.id} value={concept.id}>
                  {concept.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (
                !selectedConceptId ||
                tags.some((tag) => tag.conceptId === selectedConceptId)
              )
                return;
              onChange([
                ...tags,
                {
                  conceptId: selectedConceptId,
                  weight: tags.length === 0 ? 1 : 0.5,
                  evidenceType: "application",
                  expectedDifficulty: 3,
                },
              ]);
            }}
          >
            添加标签
          </Button>
        </div>
      </div>
    </div>
  );
}

function SummaryBlock({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  items: string[];
}) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      {items.length === 0 ? (
        <p className="mt-2 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {items.map((item) => (
            <li key={item} className="rounded-md bg-muted/40 px-2 py-1">
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
