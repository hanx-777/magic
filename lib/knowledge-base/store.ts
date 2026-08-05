import type Database from "better-sqlite3";
import { createHash, randomUUID } from "crypto";
import { getDb } from "@/lib/db";
import { listCourseModules } from "@/lib/knowledge/store";
import type {
  EvidenceBundle,
  ExecutionEvidence,
  ImportSourceDocumentInput,
  ImportSourceDocumentResult,
  KnowledgeChunk,
  RetrieveKnowledgeOptions,
  SourceEvidence,
  SourceMetadataInput,
  SourceRecord,
  SourceRevision,
} from "./types";
import { createEphemeralEvidenceBundle } from "./evidence";

const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_TOP_K = 8;
const DEFAULT_TOP_K = 5;

export class KnowledgeBaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KnowledgeBaseError";
  }
}

function now(): number {
  return Date.now();
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function makeId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

function parseJsonArray(value: string): string[] {
  const parsed = JSON.parse(value) as unknown;
  return Array.isArray(parsed)
    ? parsed.filter((item): item is string => typeof item === "string")
    : [];
}

function sourceFromRow(row: {
  id: string;
  title: string;
  author_or_organization: string | null;
  edition: string | null;
  publisher: string | null;
  year: number | null;
  chapter: string | null;
  section: string | null;
  page_start: number | null;
  page_end: number | null;
  source_type: SourceRecord["sourceType"];
  copyright_status: SourceRecord["copyrightStatus"];
  review_status: SourceRecord["reviewStatus"];
  reviewer: string | null;
  imported_at: number;
  updated_at: number;
  version: number;
  current_revision_id: string | null;
  published_revision_id: string | null;
  archived_at: number | null;
  document_checksum: string;
}): SourceRecord {
  return {
    id: row.id,
    title: row.title,
    authorOrOrganization: row.author_or_organization ?? "",
    edition: row.edition ?? "",
    publisher: row.publisher ?? "",
    year: row.year ?? 0,
    chapter: row.chapter ?? "",
    section: row.section ?? "",
    pageStart: row.page_start,
    pageEnd: row.page_end,
    sourceType: row.source_type,
    copyrightStatus: row.copyright_status,
    reviewStatus: row.review_status,
    reviewer: row.reviewer,
    importedAt: row.imported_at,
    updatedAt: row.updated_at,
    version: row.version,
    currentRevisionId: row.current_revision_id,
    publishedRevisionId: row.published_revision_id,
    archivedAt: row.archived_at,
    documentChecksum: row.document_checksum,
  };
}

function revisionFromRow(row: {
  id: string;
  source_id: string;
  version: number;
  content: string;
  content_checksum: string;
  status: SourceRevision["status"];
  created_at: number;
  reviewed_at: number | null;
  published_at: number | null;
}): SourceRevision {
  return {
    id: row.id,
    sourceId: row.source_id,
    version: row.version,
    content: row.content,
    contentChecksum: row.content_checksum,
    status: row.status,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    publishedAt: row.published_at,
  };
}

function getSource(db: Database.Database, sourceId: string): SourceRecord {
  const row = db
    .prepare("SELECT * FROM source_records WHERE id = ?")
    .get(sourceId) as Parameters<typeof sourceFromRow>[0] | undefined;
  if (!row) throw new KnowledgeBaseError(`Source not found: ${sourceId}`);
  return sourceFromRow(row);
}

function getRevision(
  db: Database.Database,
  revisionId: string,
): SourceRevision {
  const row = db
    .prepare("SELECT * FROM source_revisions WHERE id = ?")
    .get(revisionId) as Parameters<typeof revisionFromRow>[0] | undefined;
  if (!row)
    throw new KnowledgeBaseError(`Source revision not found: ${revisionId}`);
  return revisionFromRow(row);
}

function validateTextContent(content: string): void {
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes === 0 || content.trim().length === 0) {
    throw new KnowledgeBaseError("Source content cannot be empty");
  }
  if (bytes > MAX_SOURCE_BYTES) {
    throw new KnowledgeBaseError("Source content exceeds the 2MB limit");
  }
  if (content.includes("\u0000")) {
    throw new KnowledgeBaseError("Binary source content is not supported");
  }
}

function validateConceptIds(db: Database.Database, conceptIds: string[]): void {
  if (conceptIds.length === 0) {
    throw new KnowledgeBaseError("At least one conceptId is required");
  }
  const unique = new Set(conceptIds);
  if (unique.size !== conceptIds.length) {
    throw new KnowledgeBaseError("Duplicate conceptId values are not allowed");
  }
  const stmt = db.prepare("SELECT status FROM knowledge_concepts WHERE id = ?");
  for (const conceptId of conceptIds) {
    const row = stmt.get(conceptId) as { status: string } | undefined;
    if (!row || row.status !== "published") {
      throw new KnowledgeBaseError(`Unknown conceptId: ${conceptId}`);
    }
  }
}

function normalizedMetadata(input: SourceMetadataInput): SourceMetadataInput {
  return {
    ...input,
    title: input.title.trim(),
    authorOrOrganization: input.authorOrOrganization?.trim(),
    edition: input.edition?.trim(),
    publisher: input.publisher?.trim(),
    chapter: input.chapter?.trim(),
    section: input.section?.trim(),
    pageStart: input.pageStart ?? null,
    pageEnd: input.pageEnd ?? null,
  };
}

function validateMetadataForPublish(source: SourceRecord): void {
  if (source.sourceType === "demo") {
    throw new KnowledgeBaseError("Demo sources cannot be published");
  }
  if (source.copyrightStatus === "unknown") {
    throw new KnowledgeBaseError(
      "Unknown copyright sources cannot be published",
    );
  }
  if (source.reviewStatus !== "approved") {
    throw new KnowledgeBaseError("Only approved sources can be published");
  }
  if (!source.title.trim())
    throw new KnowledgeBaseError("Source title is required");
  if (source.sourceType === "textbook_excerpt") {
    for (const [label, value] of [
      ["authorOrOrganization", source.authorOrOrganization],
      ["edition", source.edition],
      ["publisher", source.publisher],
      ["chapter", source.chapter],
    ]) {
      if (!String(value ?? "").trim()) {
        throw new KnowledgeBaseError(`Textbook source requires ${label}`);
      }
    }
    if (!source.year)
      throw new KnowledgeBaseError("Textbook source requires year");
  }
  if (
    [
      "teacher_material",
      "course_standard",
      "organization_material",
      "open_education_resource",
    ].includes(source.sourceType) &&
    !source.authorOrOrganization.trim()
  ) {
    throw new KnowledgeBaseError("Source organization is required");
  }
}

function estimateTokenCount(text: string): number {
  const asciiWords = text.match(/[A-Za-z0-9_]+/g)?.length ?? 0;
  const cjkChars = text.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  const other = Math.ceil(
    text.replace(/[A-Za-z0-9_\u3400-\u9fff\s]/g, "").length / 2,
  );
  return Math.max(1, asciiWords + cjkChars + other);
}

interface ParsedChunk {
  text: string;
  headingPath: string[];
}

function splitLongParagraph(
  text: string,
  headingPath: string[],
): ParsedChunk[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const chunks: ParsedChunk[] = [];
  let cursor = 0;
  while (cursor < trimmed.length) {
    chunks.push({
      text: trimmed.slice(cursor, cursor + 1200).trim(),
      headingPath,
    });
    cursor += 1200;
  }
  return chunks.filter((chunk) => chunk.text.length > 0);
}

function parseMarkdown(content: string): ParsedChunk[] {
  const chunks: ParsedChunk[] = [];
  const headings: string[] = [];
  let buffer: string[] = [];
  let inCode = false;

  const flush = () => {
    const text = buffer.join("\n").trim();
    buffer = [];
    chunks.push(...splitLongParagraph(text, [...headings]));
  };

  for (const line of content.split(/\r?\n/)) {
    if (/^```/.test(line.trim())) inCode = !inCode;
    const heading = !inCode ? /^(#{1,6})\s+(.+)$/.exec(line) : null;
    if (heading) {
      flush();
      headings.splice(heading[1].length - 1);
      headings[heading[1].length - 1] = heading[2].trim();
      continue;
    }
    if (!inCode && line.trim() === "") {
      flush();
      continue;
    }
    buffer.push(line);
  }
  flush();
  return chunks;
}

function parseTxt(content: string): ParsedChunk[] {
  return content
    .split(/\n\s*\n/g)
    .flatMap((paragraph) => splitLongParagraph(paragraph, []));
}

function parseJson(content: string): ParsedChunk[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content) as unknown;
  } catch (error) {
    throw new KnowledgeBaseError(
      `Invalid JSON source: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  const sections =
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { sections?: unknown }).sections)
      ? (parsed as { sections: unknown[] }).sections
      : null;
  if (!sections) {
    throw new KnowledgeBaseError("JSON source must contain a sections array");
  }
  return sections.flatMap((section) => {
    if (!section || typeof section !== "object") return [];
    const typed = section as { headingPath?: unknown; text?: unknown };
    if (typeof typed.text !== "string") return [];
    const headingPath = Array.isArray(typed.headingPath)
      ? typed.headingPath.filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    return splitLongParagraph(typed.text, headingPath);
  });
}

function parseChunks(input: ImportSourceDocumentInput): ParsedChunk[] {
  if (input.format === "markdown") return parseMarkdown(input.content);
  if (input.format === "txt") return parseTxt(input.content);
  return parseJson(input.content);
}

function insertChunks(
  db: Database.Database,
  sourceId: string,
  revisionId: string,
  revisionVersion: number,
  chunks: ParsedChunk[],
  conceptIds: string[],
): number {
  const uniqueByChecksum = new Map<string, ParsedChunk>();
  for (const chunk of chunks) {
    uniqueByChecksum.set(sha256(chunk.text), chunk);
  }
  const insertChunk = db.prepare(
    `INSERT INTO knowledge_chunks
      (id, source_id, revision_id, text, heading_path, token_count, checksum,
       embedding_status, version, is_current, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'not_requested', ?, 0, ?)`,
  );
  const insertConcept = db.prepare(
    `INSERT OR IGNORE INTO knowledge_chunk_concepts (chunk_id, concept_id)
     VALUES (?, ?)`,
  );
  let count = 0;
  for (const [checksum, chunk] of uniqueByChecksum) {
    const chunkId = `chunk_${sha256(`${sourceId}:${revisionId}:${checksum}`).slice(0, 24)}`;
    insertChunk.run(
      chunkId,
      sourceId,
      revisionId,
      chunk.text,
      JSON.stringify(chunk.headingPath),
      estimateTokenCount(chunk.text),
      checksum,
      revisionVersion,
      now(),
    );
    for (const conceptId of conceptIds) insertConcept.run(chunkId, conceptId);
    count += 1;
  }
  return count;
}

export function importSourceDocument(
  db: Database.Database = getDb(),
  input: ImportSourceDocumentInput,
): ImportSourceDocumentResult {
  validateTextContent(input.content);
  validateConceptIds(db, input.conceptIds);
  const metadata = normalizedMetadata(input.metadata);
  const documentChecksum = sha256(
    JSON.stringify({
      format: input.format,
      content: input.content,
      metadata,
      conceptIds: [...input.conceptIds].sort(),
    }),
  );
  const existing = db
    .prepare("SELECT * FROM source_records WHERE document_checksum = ?")
    .get(documentChecksum) as Parameters<typeof sourceFromRow>[0] | undefined;
  if (existing) {
    const source = sourceFromRow(existing);
    const countRow = db
      .prepare("SELECT COUNT(*) AS c FROM knowledge_chunks WHERE source_id = ?")
      .get(source.id) as { c: number };
    return {
      source,
      revision: getRevision(db, source.currentRevisionId ?? ""),
      chunkCount: countRow.c,
      duplicate: true,
    };
  }

  const chunks = parseChunks(input);
  if (chunks.length === 0) throw new KnowledgeBaseError("No chunks parsed");

  return db.transaction(() => {
    const createdAt = now();
    const sourceId = makeId("src");
    const revisionId = makeId("rev");
    db.prepare(
      `INSERT INTO source_records
        (id, title, author_or_organization, edition, publisher, year, chapter,
         section, page_start, page_end, source_type, copyright_status, review_status,
         reviewer, imported_at, updated_at, version, current_revision_id,
         published_revision_id, archived_at, document_checksum)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?, 1, ?, NULL, NULL, ?)`,
    ).run(
      sourceId,
      metadata.title,
      metadata.authorOrOrganization ?? null,
      metadata.edition ?? null,
      metadata.publisher ?? null,
      metadata.year ?? null,
      metadata.chapter ?? null,
      metadata.section ?? null,
      metadata.pageStart ?? null,
      metadata.pageEnd ?? null,
      metadata.sourceType,
      metadata.copyrightStatus,
      createdAt,
      createdAt,
      revisionId,
      documentChecksum,
    );
    db.prepare(
      `INSERT INTO source_revisions
        (id, source_id, version, content, content_checksum, status, created_at)
       VALUES (?, ?, 1, ?, ?, 'draft', ?)`,
    ).run(
      revisionId,
      sourceId,
      input.content,
      sha256(input.content),
      createdAt,
    );
    const chunkCount = insertChunks(
      db,
      sourceId,
      revisionId,
      1,
      chunks,
      input.conceptIds,
    );
    return {
      source: getSource(db, sourceId),
      revision: getRevision(db, revisionId),
      chunkCount,
      duplicate: false,
    };
  })();
}

export function importKnowledgeBaseDemoSeed(
  db: Database.Database = getDb(),
): void {
  const existing = db
    .prepare("SELECT id FROM source_records WHERE source_type = 'demo' LIMIT 1")
    .get();
  if (existing) return;
  importSourceDocument(db, {
    format: "json",
    content: JSON.stringify({
      sections: [
        {
          headingPath: ["导入演示"],
          text: "这是一段非权威导入演示文本，只用于展示 Markdown、TXT 与 JSON 导入工作流，不作为课程教学结论。",
        },
      ],
    }),
    conceptIds: ["stack-lifo"],
    metadata: {
      title: "非权威导入演示",
      sourceType: "demo",
      copyrightStatus: "unknown",
    },
  });
}

export function reviewSourceRevision(
  db: Database.Database = getDb(),
  input: {
    sourceId: string;
    reviewer: string;
    action: "submit_review" | "approve";
    expectedVersion: number;
  },
): SourceRecord {
  return db.transaction(() => {
    const source = getSource(db, input.sourceId);
    if (source.version !== input.expectedVersion) {
      throw new KnowledgeBaseError("Source version conflict");
    }
    const nextStatus =
      input.action === "submit_review" ? "pending_review" : "approved";
    if (input.action === "approve" && source.sourceType === "demo") {
      throw new KnowledgeBaseError("Demo sources cannot be approved");
    }
    if (
      input.action === "approve" &&
      source.reviewStatus !== "pending_review" &&
      source.reviewStatus !== "draft"
    ) {
      throw new KnowledgeBaseError(
        "Only draft or pending sources can be approved",
      );
    }
    const nextVersion = source.version + 1;
    const updatedAt = now();
    db.prepare(
      `UPDATE source_records
          SET review_status = ?, reviewer = ?, version = ?, updated_at = ?
        WHERE id = ?`,
    ).run(nextStatus, input.reviewer, nextVersion, updatedAt, source.id);
    db.prepare(
      `UPDATE source_revisions
          SET status = ?, reviewed_at = ?
        WHERE id = ?`,
    ).run(
      nextStatus === "approved" ? "approved" : "pending_review",
      nextStatus === "approved" ? updatedAt : null,
      source.currentRevisionId,
    );
    return getSource(db, source.id);
  })();
}

export function publishSourceRevision(
  db: Database.Database = getDb(),
  input: { sourceId: string; expectedVersion: number },
): SourceRecord {
  return db.transaction(() => {
    const source = getSource(db, input.sourceId);
    if (source.version !== input.expectedVersion) {
      throw new KnowledgeBaseError("Source version conflict");
    }
    validateMetadataForPublish(source);
    const revisionId = source.currentRevisionId;
    if (!revisionId) throw new KnowledgeBaseError("Source has no revision");
    const publishedAt = now();
    db.prepare(
      "UPDATE source_revisions SET status = 'superseded' WHERE source_id = ? AND status = 'published'",
    ).run(source.id);
    db.prepare(
      "UPDATE source_revisions SET status = 'published', published_at = ? WHERE id = ?",
    ).run(publishedAt, revisionId);
    db.prepare(
      "UPDATE knowledge_chunks SET is_current = 0 WHERE source_id = ?",
    ).run(source.id);
    db.prepare(
      "UPDATE knowledge_chunks SET is_current = 1 WHERE revision_id = ?",
    ).run(revisionId);
    db.prepare("DELETE FROM knowledge_chunk_fts WHERE source_id = ?").run(
      source.id,
    );
    const chunks = db
      .prepare(
        "SELECT id, source_id, revision_id, text, heading_path FROM knowledge_chunks WHERE revision_id = ?",
      )
      .all(revisionId) as Array<{
      id: string;
      source_id: string;
      revision_id: string;
      text: string;
      heading_path: string;
    }>;
    const insertFts = db.prepare(
      "INSERT INTO knowledge_chunk_fts (chunk_id, source_id, revision_id, text, heading_path) VALUES (?, ?, ?, ?, ?)",
    );
    for (const chunk of chunks) {
      insertFts.run(
        chunk.id,
        chunk.source_id,
        chunk.revision_id,
        chunk.text,
        chunk.heading_path,
      );
    }
    db.prepare(
      `UPDATE source_records
          SET review_status = 'published',
              version = ?,
              updated_at = ?,
              published_revision_id = ?,
              archived_at = NULL
        WHERE id = ?`,
    ).run(source.version + 1, publishedAt, revisionId, source.id);
    return getSource(db, source.id);
  })();
}

export function archiveSource(
  db: Database.Database = getDb(),
  input: { sourceId: string; expectedVersion: number },
): SourceRecord {
  return db.transaction(() => {
    const source = getSource(db, input.sourceId);
    if (source.version !== input.expectedVersion) {
      throw new KnowledgeBaseError("Source version conflict");
    }
    const updatedAt = now();
    db.prepare(
      `UPDATE source_records
          SET review_status = 'archived',
              archived_at = ?,
              updated_at = ?,
              version = ?
        WHERE id = ?`,
    ).run(updatedAt, updatedAt, source.version + 1, source.id);
    db.prepare("DELETE FROM knowledge_chunk_fts WHERE source_id = ?").run(
      source.id,
    );
    return getSource(db, source.id);
  })();
}

export function restoreSource(
  db: Database.Database = getDb(),
  input: { sourceId: string; expectedVersion: number },
): SourceRecord {
  return db.transaction(() => {
    const source = getSource(db, input.sourceId);
    if (source.version !== input.expectedVersion) {
      throw new KnowledgeBaseError("Source version conflict");
    }
    if (!source.publishedRevisionId) {
      throw new KnowledgeBaseError(
        "Only previously published sources can be restored",
      );
    }
    const updatedAt = now();
    db.prepare(
      `UPDATE source_records
          SET review_status = 'published',
              archived_at = NULL,
              updated_at = ?,
              version = ?
        WHERE id = ?`,
    ).run(updatedAt, source.version + 1, source.id);
    db.prepare(
      "UPDATE knowledge_chunks SET is_current = CASE WHEN revision_id = ? THEN 1 ELSE 0 END WHERE source_id = ?",
    ).run(source.publishedRevisionId, source.id);
    db.prepare("DELETE FROM knowledge_chunk_fts WHERE source_id = ?").run(
      source.id,
    );
    const chunks = db
      .prepare(
        "SELECT id, source_id, revision_id, text, heading_path FROM knowledge_chunks WHERE revision_id = ?",
      )
      .all(source.publishedRevisionId) as Array<{
      id: string;
      source_id: string;
      revision_id: string;
      text: string;
      heading_path: string;
    }>;
    const insertFts = db.prepare(
      "INSERT INTO knowledge_chunk_fts (chunk_id, source_id, revision_id, text, heading_path) VALUES (?, ?, ?, ?, ?)",
    );
    for (const chunk of chunks) {
      insertFts.run(
        chunk.id,
        chunk.source_id,
        chunk.revision_id,
        chunk.text,
        chunk.heading_path,
      );
    }
    return getSource(db, source.id);
  })();
}

function sourceMetadataFromRow(row: {
  title: string;
  author_or_organization: string | null;
  edition: string | null;
  publisher: string | null;
  year: number | null;
  chapter: string | null;
  section: string | null;
  page_start: number | null;
  page_end: number | null;
}): SourceEvidence["source"] {
  return {
    title: row.title,
    authorOrOrganization: row.author_or_organization,
    edition: row.edition,
    publisher: row.publisher,
    year: row.year,
    chapter: row.chapter,
    section: row.section,
    pageStart: row.page_start,
    pageEnd: row.page_end,
  };
}

function conceptFilterSql(conceptIds: string[]): string {
  if (conceptIds.length === 0) return "";
  return `EXISTS (
    SELECT 1 FROM knowledge_chunk_concepts kcc_filter
     WHERE kcc_filter.chunk_id = kc.id
       AND kcc_filter.concept_id IN (${conceptIds.map(() => "?").join(",")})
  )`;
}

function moduleFilterSql(moduleIds: string[]): string {
  if (moduleIds.length === 0) return "";
  return `EXISTS (
    SELECT 1
      FROM knowledge_chunk_concepts kcc_module
      JOIN knowledge_concepts concept_module ON concept_module.id = kcc_module.concept_id
     WHERE kcc_module.chunk_id = kc.id
       AND concept_module.module_id IN (${moduleIds.map(() => "?").join(",")})
  )`;
}

function toFtsQuery(query: string): string {
  const normalized = query.normalize("NFKC");
  const terms: string[] = [];
  const addTerm = (term: string) => {
    if (term.length < 3 || terms.includes(term) || terms.length >= 24) return;
    terms.push(term);
  };

  for (const word of normalized.match(/[A-Za-z0-9_]+/g) ?? []) addTerm(word);
  for (const run of normalized.match(/[\u3400-\u9fff]+/g) ?? []) {
    for (let index = 0; index <= run.length - 3; index += 1)
      addTerm(run.slice(index, index + 3));
  }

  return terms
    .map((term) => `"${term.replace(/"/g, '""')}"`)
    .join(" OR ");
}

function rowsToEvidence(
  rows: Array<Record<string, unknown>>,
): SourceEvidence[] {
  return rows.map((row) => ({
    chunkId: String(row.chunk_id),
    sourceId: String(row.source_id),
    score: Number(row.score),
    excerpt: String(row.text),
    headingPath: parseJsonArray(String(row.heading_path)),
    conceptIds: parseJsonArray(String(row.concept_ids)),
    source: sourceMetadataFromRow(
      row as Parameters<typeof sourceMetadataFromRow>[0],
    ),
  }));
}

export function retrieveKnowledge(
  db: Database.Database = getDb(),
  options: RetrieveKnowledgeOptions,
): SourceEvidence[] {
  const query = options.query.trim();
  if (!query) return [];
  const topK = Math.min(MAX_TOP_K, Math.max(1, options.topK ?? DEFAULT_TOP_K));
  const conceptIds = options.conceptIds ?? [];
  const moduleIds = options.moduleIds ?? [];
  const filters = [
    "sr.review_status = 'published'",
    "sr.archived_at IS NULL",
    "kc.is_current = 1",
    conceptFilterSql(conceptIds),
    moduleFilterSql(moduleIds),
  ]
    .filter(Boolean)
    .join("\n                AND ");
  const params = [...conceptIds, ...moduleIds];
  const conceptBoost = conceptIds.length
    ? `CASE WHEN EXISTS (
        SELECT 1 FROM knowledge_chunk_concepts kcc_rank
         WHERE kcc_rank.chunk_id = kc.id
           AND kcc_rank.concept_id IN (${conceptIds.map(() => "?").join(",")})
      ) THEN 0.15 ELSE 0 END`
    : "0";
  const moduleBoost = moduleIds.length
    ? `CASE WHEN EXISTS (
        SELECT 1
          FROM knowledge_chunk_concepts kcc_rank_module
          JOIN knowledge_concepts concept_rank_module
            ON concept_rank_module.id = kcc_rank_module.concept_id
         WHERE kcc_rank_module.chunk_id = kc.id
           AND concept_rank_module.module_id IN (${moduleIds.map(() => "?").join(",")})
      ) THEN 0.1 ELSE 0 END`
    : "0";
  const sourceWeightCase = `CASE sr.source_type
    WHEN 'teacher_material' THEN ?
    WHEN 'textbook_excerpt' THEN ?
    WHEN 'course_standard' THEN ?
    WHEN 'organization_material' THEN ?
    WHEN 'open_education_resource' THEN ?
    ELSE 0
  END`;
  const weights = options.sourceWeights ?? {};
  const weightParams = [
    weights.teacher_material ?? 1.2,
    weights.textbook_excerpt ?? 1.15,
    weights.course_standard ?? 1.1,
    weights.organization_material ?? 1,
    weights.open_education_resource ?? 1,
  ];

  const ftsQuery = toFtsQuery(query);
  const ftsScores = new Map<string, number>();
  if (ftsQuery) {
    const matched = db
      .prepare(
        `SELECT chunk_id, -bm25(knowledge_chunk_fts) AS lexical_score
           FROM knowledge_chunk_fts
          WHERE knowledge_chunk_fts MATCH ?
          ORDER BY lexical_score DESC, chunk_id ASC
          LIMIT ?`,
      )
      .all(ftsQuery, topK * 2) as Array<{
      chunk_id: string;
      lexical_score: number;
    }>;
    for (const row of matched) ftsScores.set(row.chunk_id, row.lexical_score);
  }
  const searchRows =
    ftsQuery
      ? (db
          .prepare(
            `SELECT kc.id AS chunk_id,
                    kc.source_id,
                    kc.text,
                    kc.heading_path,
                    sr.title,
                    sr.author_or_organization,
                    sr.edition,
                    sr.publisher,
                    sr.year,
                    sr.chapter,
                    sr.section,
                    sr.page_start,
                    sr.page_end,
                    COALESCE(json_group_array(kcc.concept_id) FILTER (WHERE kcc.concept_id IS NOT NULL), '[]') AS concept_ids,
                    ((1.0 * ${sourceWeightCase}) + ${conceptBoost} + ${moduleBoost}) AS score
               FROM knowledge_chunk_fts
               JOIN knowledge_chunks kc ON kc.id = knowledge_chunk_fts.chunk_id
               JOIN source_records sr ON sr.id = kc.source_id
               LEFT JOIN knowledge_chunk_concepts kcc ON kcc.chunk_id = kc.id
              WHERE knowledge_chunk_fts MATCH ?
                AND ${filters}
              GROUP BY kc.id
              ORDER BY score DESC, kc.id ASC
              LIMIT ?`,
          )
          .all(
            ...weightParams,
            ...conceptIds,
            ...moduleIds,
            ftsQuery,
            ...params,
            topK * 2,
          ) as Array<Record<string, unknown>>)
      : [];

  const fallbackRows = db
    .prepare(
      `SELECT kc.id AS chunk_id,
              kc.source_id,
              kc.text,
              kc.heading_path,
              sr.title,
              sr.author_or_organization,
              sr.edition,
              sr.publisher,
              sr.year,
              sr.chapter,
              sr.section,
              sr.page_start,
              sr.page_end,
              COALESCE(json_group_array(kcc.concept_id) FILTER (WHERE kcc.concept_id IS NOT NULL), '[]') AS concept_ids,
              ((CASE WHEN instr(kc.text, ?) > 0 THEN 0.8 ELSE 0.1 END) * ${sourceWeightCase}) AS score
         FROM knowledge_chunks kc
         JOIN source_records sr ON sr.id = kc.source_id
         LEFT JOIN knowledge_chunk_concepts kcc ON kcc.chunk_id = kc.id
        WHERE instr(kc.text, ?) > 0
          AND ${filters}
        GROUP BY kc.id
        ORDER BY score DESC, kc.id ASC
        LIMIT ?`,
    )
    .all(query, ...weightParams, query, ...params, topK * 2) as Array<
    Record<string, unknown>
  >;

  const dedup = new Map<string, SourceEvidence>();
  for (const evidence of [
    ...rowsToEvidence(searchRows).map((item) => ({
      ...item,
      score:
        item.score *
        (1 + Math.min(1, Math.max(0, ftsScores.get(item.chunkId) ?? 0) * 1_000_000)),
    })),
    ...rowsToEvidence(fallbackRows),
  ]) {
    const checksum = sha256(evidence.excerpt);
    const current = dedup.get(checksum);
    if (!current || evidence.score > current.score)
      dedup.set(checksum, evidence);
  }
  return Array.from(dedup.values())
    .sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId))
    .slice(0, topK);
}

export function createEvidenceBundle(
  db: Database.Database = getDb(),
  input: {
    purpose: EvidenceBundle["purpose"];
    query: string;
    sources: SourceEvidence[];
    executions?: ExecutionEvidence[];
  },
): EvidenceBundle {
  const bundle = createEphemeralEvidenceBundle({
    purpose: input.purpose,
    query: input.query,
    sources: input.sources,
    executions: input.executions ?? [],
  });
  db.transaction(() => {
    db.prepare(
      "INSERT INTO evidence_bundles (id, purpose, query, status, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run(
      bundle.id,
      bundle.purpose,
      bundle.query,
      bundle.status,
      bundle.createdAt,
    );
    const insertSource = db.prepare(
      `INSERT INTO evidence_source_items
        (bundle_id, label, chunk_id, source_id, score, excerpt, metadata, concept_ids, heading_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const source of bundle.sources) {
      insertSource.run(
        bundle.id,
        source.label,
        source.chunkId,
        source.sourceId,
        source.score,
        source.excerpt,
        JSON.stringify(source.source),
        JSON.stringify(source.conceptIds),
        JSON.stringify(source.headingPath),
      );
    }
    const insertExecution = db.prepare(
      `INSERT INTO evidence_execution_items
        (bundle_id, label, summary, payload, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const execution of bundle.executions) {
      insertExecution.run(
        bundle.id,
        execution.label,
        execution.summary,
        JSON.stringify(execution.payload),
        bundle.createdAt,
      );
    }
  })();
  return bundle;
}

export function getEvidenceBundle(
  db: Database.Database = getDb(),
  id: string,
): EvidenceBundle | null {
  const row = db
    .prepare("SELECT * FROM evidence_bundles WHERE id = ?")
    .get(id) as
    | {
        id: string;
        purpose: EvidenceBundle["purpose"];
        query: string;
        status: EvidenceBundle["status"];
        created_at: number;
      }
    | undefined;
  if (!row) return null;
  const sources = db
    .prepare(
      `SELECT label, chunk_id, source_id, score, excerpt, metadata, concept_ids, heading_path
         FROM evidence_source_items
        WHERE bundle_id = ?
        ORDER BY CAST(substr(label, 2) AS INTEGER)`,
    )
    .all(id) as Array<{
    label: EvidenceBundle["sources"][number]["label"];
    chunk_id: string;
    source_id: string;
    score: number;
    excerpt: string;
    metadata: string;
    concept_ids: string;
    heading_path: string;
  }>;
  const executions = db
    .prepare(
      `SELECT label, summary, payload
         FROM evidence_execution_items
        WHERE bundle_id = ?
        ORDER BY CAST(substr(label, 2) AS INTEGER)`,
    )
    .all(id) as Array<{
    label: EvidenceBundle["executions"][number]["label"];
    summary: string;
    payload: string;
  }>;
  return {
    id: row.id,
    purpose: row.purpose,
    query: row.query,
    status: row.status,
    createdAt: row.created_at,
    sources: sources.map((source) => ({
      label: source.label,
      chunkId: source.chunk_id,
      sourceId: source.source_id,
      score: source.score,
      excerpt: source.excerpt,
      headingPath: parseJsonArray(source.heading_path),
      conceptIds: parseJsonArray(source.concept_ids),
      source: JSON.parse(
        source.metadata,
      ) as EvidenceBundle["sources"][number]["source"],
    })),
    executions: executions.map((execution) => ({
      label: execution.label,
      summary: execution.summary,
      payload: JSON.parse(execution.payload) as unknown,
    })),
  };
}

export function createRetrievedEvidenceBundle(
  db: Database.Database = getDb(),
  input: {
    purpose: EvidenceBundle["purpose"];
    query: string;
    conceptIds?: string[];
    moduleIds?: string[];
    topK?: number;
    executions?: ExecutionEvidence[];
  },
): EvidenceBundle {
  return createEvidenceBundle(db, {
    purpose: input.purpose,
    query: input.query,
    sources: retrieveKnowledge(db, input),
    executions: input.executions,
  });
}

export function toPublicEvidenceBundle(bundle: EvidenceBundle): EvidenceBundle {
  return bundle;
}

export function listSourceRecords(
  db: Database.Database = getDb(),
  status?: SourceRecord["reviewStatus"],
): SourceRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM source_records
        ${status ? "WHERE review_status = ?" : ""}
        ORDER BY updated_at DESC`,
    )
    .all(...(status ? [status] : [])) as Parameters<typeof sourceFromRow>[0][];
  return rows.map(sourceFromRow);
}

export function getSourceChunks(
  db: Database.Database = getDb(),
  sourceId: string,
): KnowledgeChunk[] {
  const rows = db
    .prepare(
      `SELECT kc.*,
              COALESCE(json_group_array(kcc.concept_id) FILTER (WHERE kcc.concept_id IS NOT NULL), '[]') AS concept_ids
         FROM knowledge_chunks kc
         LEFT JOIN knowledge_chunk_concepts kcc ON kcc.chunk_id = kc.id
        WHERE kc.source_id = ?
        GROUP BY kc.id
        ORDER BY kc.version, kc.id`,
    )
    .all(sourceId) as Array<{
    id: string;
    source_id: string;
    revision_id: string;
    text: string;
    heading_path: string;
    token_count: number;
    checksum: string;
    embedding_status: KnowledgeChunk["embeddingStatus"];
    version: number;
    is_current: number;
    created_at: number;
    concept_ids: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    sourceId: row.source_id,
    revisionId: row.revision_id,
    text: row.text,
    headingPath: parseJsonArray(row.heading_path),
    tokenCount: row.token_count,
    checksum: row.checksum,
    embeddingStatus: row.embedding_status,
    version: row.version,
    isCurrent: row.is_current === 1,
    createdAt: row.created_at,
    conceptIds: parseJsonArray(row.concept_ids),
  }));
}

export function listKnowledgeBaseModules() {
  return listCourseModules();
}
