import { NextRequest } from "next/server";
import { createLogger } from "@/lib/logger";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { requireRole } from "@/lib/auth/server";
import { knowledgePointSchema } from "@/lib/kp/schema";
import {
  KnowledgePointExistsError,
  KnowledgePointNotFoundError,
  VersionConflictError,
  createKnowledgePoint,
  updateKnowledgePoint,
} from "@/lib/kp/store";
import { sanitizeLectureDeck } from "@/lib/lecture/sanitize";
import { KnowledgeTaxonomyValidationError } from "@/lib/knowledge/validation";
import { getDb } from "@/lib/db";
import { getGlobalLectureTTSConfig } from "@/lib/audio/settings-store";
import {
  generateLectureAudioAssets,
  stampLectureAudioIds,
} from "@/lib/audio/lecture";
import {
  parseLectureTTSRuntimeConfig,
  resolveLectureTTSBaseUrl,
} from "@/lib/audio/runtime-config";
import { validateUrlForSSRF } from "@/lib/server/ssrf-guard";

const log = createLogger("KpPublish");

/**
 * Publishing writes the knowledge_points row with status forced to
 * 'published' — the same row app/learn/[kpId]/page.tsx reads. The
 * client-submitted knowledge point is re-validated here regardless of
 * whether /api/kp/generate already validated it: this route must not trust
 * a teacher's browser to have not been tampered with, and (since P2) it is
 * routinely called with a hand-edited draft — slide text edits and re-edits
 * of already-published content — that never went through generate at all.
 *
 * `expectedVersion` in the body picks the branch:
 *  - absent  → createKnowledgePoint (first publish of a fresh draft). A
 *    colliding id is a real 409, not a silent overwrite — /api/kp/generate's
 *    id-collision check keeps this from firing in the common case, but a
 *    second teacher racing to the same id is still possible and must not be
 *    swallowed.
 *  - present → updateKnowledgePoint(expectedVersion) (re-edit from
 *    /teach/points or a slide-text edit of already-published content). A
 *    stale version is a 409 so two teachers editing the same point don't
 *    silently clobber each other.
 */
export async function POST(req: NextRequest) {
  // Second line of defence behind the middleware's prefix gate. These two
  // routes are the ones that spend real money and overwrite published
  // content, so they should not be the only ones relying on a single string
  // match in one file — the lower-value roster and export routes already
  // re-check, which had the protection exactly inverted.
  if (!(await requireRole(req, "teacher")))
    return apiError("INVALID_REQUEST", 403, "需要教师权限");

  try {
    const body = await req.json();
    const {
      expectedVersion,
      ttsConfig: rawTtsConfig,
      ...rest
    } = body as { expectedVersion?: unknown; ttsConfig?: unknown };
    const ttsConfig =
      rawTtsConfig === undefined
        ? getGlobalLectureTTSConfig(getDb())
        : rawTtsConfig === null
          ? null
          : parseLectureTTSRuntimeConfig(rawTtsConfig);
    const ttsBaseUrl = ttsConfig
      ? resolveLectureTTSBaseUrl(ttsConfig)
      : undefined;
    if (ttsBaseUrl) {
      const ssrfError = await validateUrlForSSRF(ttsBaseUrl);
      if (ssrfError) return apiError("INVALID_REQUEST", 403, ssrfError);
    }
    const result = knowledgePointSchema.safeParse(rest);
    if (!result.success) {
      return apiError(
        "INVALID_REQUEST",
        400,
        "Knowledge point failed schema validation",
        result.error.message,
      );
    }

    // Defense-in-depth for the new teacher-edit write path (SlideTextEditor):
    // assemble.ts sanitizes what IT generates, but a hand-edited draft never
    // goes through assemble.ts, so this is the last point before the content
    // is persisted and later rendered via dangerouslySetInnerHTML.
    const sanitized = {
      ...result.data,
      studentLecture: sanitizeLectureDeck(result.data.studentLecture),
      teacherLecture: sanitizeLectureDeck(result.data.teacherLecture),
    };
    const nextVersion =
      typeof expectedVersion === "number" ? expectedVersion + 1 : 1;
    const withAudioIds = {
      ...sanitized,
      studentLecture: stampLectureAudioIds(
        sanitized.studentLecture,
        "student",
        sanitized.id,
        nextVersion,
        ttsConfig,
      ),
      teacherLecture: stampLectureAudioIds(
        sanitized.teacherLecture,
        "teacher",
        sanitized.id,
        nextVersion,
        ttsConfig,
      ),
    };

    if (typeof expectedVersion === "number") {
      const record = await updateKnowledgePoint(withAudioIds, expectedVersion, {
        status: "published",
      });
      const tts = await generateLectureAudioAssets(
        getDb(),
        [
          { deck: record.kp.studentLecture, deckType: "student" },
          { deck: record.kp.teacherLecture, deckType: "teacher" },
        ],
        record.id,
        record.version,
        ttsConfig,
      );
      return apiSuccess({ id: record.id, version: record.version, tts });
    }

    const record = await createKnowledgePoint(withAudioIds, "published");
    const tts = await generateLectureAudioAssets(
      getDb(),
      [
        { deck: record.kp.studentLecture, deckType: "student" },
        { deck: record.kp.teacherLecture, deckType: "teacher" },
      ],
      record.id,
      record.version,
      ttsConfig,
    );
    return apiSuccess({ id: record.id, version: record.version, tts });
  } catch (error) {
    // A concurrent edit is an expected, recoverable outcome the store raises
    // a dedicated error for — it must not reach the teacher as a 500 telling
    // them the server broke.
    if (
      error instanceof VersionConflictError ||
      error instanceof KnowledgePointExistsError
    ) {
      return apiError("INVALID_REQUEST", 409, error.message);
    }
    if (error instanceof KnowledgePointNotFoundError) {
      return apiError("INVALID_REQUEST", 404, error.message);
    }
    if (error instanceof KnowledgeTaxonomyValidationError) {
      return apiError("INVALID_REQUEST", 400, error.message);
    }
    if (error instanceof Error && error.message.includes("TTS")) {
      return apiError("INVALID_REQUEST", 400, error.message);
    }
    log.error("Knowledge point publish failed:", error);
    return apiError(
      "INTERNAL_ERROR",
      500,
      error instanceof Error ? error.message : String(error),
    );
  }
}
