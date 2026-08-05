import type {
  NextLearningAction,
  RecommendationActivity,
  RecommendationInput,
  NextLearningActionSet,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEW_GAP_MS = 14 * DAY_MS;

function activityKey(kpId: string, module: string): string {
  return `${kpId}:${module}`;
}

function hrefFor(activity: RecommendationActivity, module: string): string {
  return `/learn/${encodeURIComponent(activity.kpId)}?module=${encodeURIComponent(module)}`;
}

function firstActivity(
  activities: RecommendationActivity[],
  predicate: (activity: RecommendationActivity) => boolean,
): RecommendationActivity | null {
  return (
    [...activities]
      .sort((a, b) => a.kpId.localeCompare(b.kpId))
      .find(predicate) ?? null
  );
}

function action(
  type: NextLearningAction["type"],
  activity: RecommendationActivity | null,
  conceptId: string | null,
  reasonCode: string,
  why: string,
  module: "lecture" | "concept-check" | "exercise",
): NextLearningAction {
  return {
    type,
    targetModule: module,
    targetKpId: activity?.kpId ?? null,
    targetConceptId: conceptId,
    reasonCode,
    why,
    href: activity ? hrefFor(activity, module) : null,
  };
}

function hasActivity(
  input: RecommendationInput,
  activity: RecommendationActivity | null,
  module: string,
): boolean {
  return (
    !!activity &&
    !input.completedActivities.has(activityKey(activity.kpId, module))
  );
}

export function buildNextLearningActions(
  input: RecommendationInput,
): NextLearningActionSet {
  const candidates: NextLearningAction[] = [];
  const current = input.currentConceptId;
  const prerequisite = input.prerequisites.find(
    (item) => item.state.mastery < 60 || item.state.confidence < 0.4,
  );
  if (prerequisite) {
    const target = firstActivity(input.activities, (activity) =>
      activity.conceptIds.includes(prerequisite.conceptId),
    );
    if (hasActivity(input, target, "lecture")) {
      candidates.push(
        action(
          "prerequisite-review",
          target,
          prerequisite.conceptId,
          "weak-prerequisite",
          "前置知识掌握度或置信度偏低，先复习它能减少当前题目的额外负担。",
          "lecture",
        ),
      );
    }
  }

  const recent = input.recentErrors.filter(
    (item) => input.now - item.occurredAt <= 14 * DAY_MS,
  );
  const repeatedBoundary =
    recent.filter((item) =>
      ["boundary-condition", "off-by-one", "incorrect-update"].includes(
        item.errorCode,
      ),
    ).length >= 2;
  if (repeatedBoundary) {
    const easier = firstActivity(
      input.activities,
      (activity) =>
        activity.kpId !== input.currentKpId &&
        activity.difficulty < (input.currentDifficulty ?? 99) &&
        activity.hasExercise &&
        activity.conceptIds.includes(current ?? ""),
    );
    const similar = firstActivity(
      input.activities,
      (activity) =>
        activity.hasExercise && activity.conceptIds.includes(current ?? ""),
    );
    if (hasActivity(input, easier, "exercise")) {
      candidates.push(
        action(
          "easier-code-task",
          easier,
          current,
          "repeated-boundary-error",
          "最近多次失败都集中在边界或状态更新，先用更简单的代码题练习这一类判断。",
          "exercise",
        ),
      );
    } else if (hasActivity(input, similar, "exercise")) {
      candidates.push(
        action(
          "similar-code-task",
          similar,
          current,
          "repeated-boundary-error",
          "最近多次失败都集中在边界或状态更新，再做一道同类代码题验证修改是否稳定。",
          "exercise",
        ),
      );
    }
  }

  if (input.solutionExposed && input.recentCodeFailed) {
    const target = firstActivity(
      input.activities,
      (activity) =>
        activity.hasLecture && activity.conceptIds.includes(current ?? ""),
    );
    if (hasActivity(input, target, "lecture")) {
      candidates.push(
        action(
          "guided-example",
          target,
          current,
          "solution-exposed-still-failed",
          "看过完整解答后仍未通过，先回到带示例的讲解重新建立操作步骤。",
          "lecture",
        ),
      );
    }
  }

  if (
    input.currentMastery.mastery < 60 &&
    input.currentMastery.confidence < 0.5
  ) {
    const target = firstActivity(
      input.activities,
      (activity) =>
        activity.hasConceptCheck && activity.conceptIds.includes(current ?? ""),
    );
    if (hasActivity(input, target, "concept-check")) {
      candidates.push(
        action(
          "concept-check",
          target,
          current,
          "low-mastery-low-confidence",
          "当前掌握度和置信度都偏低，先做概念检查确认卡点。",
          "concept-check",
        ),
      );
    }
  }

  if (
    input.currentMastery.lastEvidenceAt !== null &&
    input.now - input.currentMastery.lastEvidenceAt >= REVIEW_GAP_MS &&
    (input.currentMastery.status === "proficient" ||
      input.currentMastery.status === "mastered")
  ) {
    const target = firstActivity(
      input.activities,
      (activity) =>
        activity.conceptIds.includes(current ?? "") &&
        (activity.hasLecture || activity.hasConceptCheck),
    );
    const targetModule = target?.hasConceptCheck ? "concept-check" : "lecture";
    if (hasActivity(input, target, targetModule)) {
      candidates.push(
        action(
          "spaced-review",
          target,
          current,
          "long-review-gap",
          "距离上次有效学习已经较久，用一次间隔复习保持稳定性。",
          targetModule,
        ),
      );
    }
  }

  if (candidates.length === 0) {
    candidates.push(
      action(
        "ask-teacher",
        null,
        current,
        "no-reachable-activity",
        "当前没有合适的已发布活动，建议把这次执行结果带给老师一起核对。",
        "lecture",
      ),
    );
  }

  const unique: NextLearningAction[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    const key = `${item.type}:${item.targetKpId ?? ""}:${item.targetConceptId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return { primary: unique[0] ?? null, alternatives: unique.slice(1, 3) };
}
