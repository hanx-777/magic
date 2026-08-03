export const MAX_TRACE_FRAMES = 200;
export const MAX_TRACE_DEPTH = 3;
export const MAX_TRACE_STDOUT = 64 * 1024;
const MAX_COLLECTION_ITEMS = 100;
const MAX_STRING_LENGTH = 1000;

const STRUCTURE_TYPES = new Set([
  "array",
  "stack",
  "queue",
  "linkedList",
  "pointer",
  "generic",
]);

export interface CodeTraceFrame {
  index: number;
  line?: number;
  event: "line" | "call" | "return";
  caption: string;
  variables: Record<string, unknown>;
  structures: Array<{
    id: string;
    type: "array" | "stack" | "queue" | "linkedList" | "pointer" | "generic";
    label: string;
    values: unknown[];
    activeIndices?: number[];
  }>;
  callStack: Array<{ function: string; line: number }>;
  stdout?: string;
}

export interface CodeTraceResult {
  frames: CodeTraceFrame[];
  stdout: string;
  errorMessage?: string;
  errorType?: string;
  truncated: boolean;
}

function sanitizeValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  if (value === null || typeof value === "number" || typeof value === "boolean")
    return value;
  if (typeof value === "string") return value.slice(0, MAX_STRING_LENGTH);
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object")
    return String(value).slice(0, MAX_STRING_LENGTH);
  if (seen.has(value)) return "[Circular]";
  if (depth > MAX_TRACE_DEPTH) return `[Depth>${MAX_TRACE_DEPTH}]`;
  seen.add(value);
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_COLLECTION_ITEMS)
      .map((item) => sanitizeValue(item, depth + 1, seen));
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, MAX_COLLECTION_ITEMS)
      .map(([key, item]) => [key, sanitizeValue(item, depth + 1, seen)]),
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function normalizeTraceResult(raw: unknown): CodeTraceResult {
  const input = asRecord(raw);
  const rawFrames = Array.isArray(input.frames) ? input.frames : [];
  const frames = rawFrames
    .slice(0, MAX_TRACE_FRAMES)
    .map((rawFrame, index): CodeTraceFrame => {
      const frame = asRecord(rawFrame);
      const event =
        frame.event === "call" || frame.event === "return"
          ? frame.event
          : "line";
      const line =
        typeof frame.line === "number" &&
        Number.isInteger(frame.line) &&
        frame.line > 0
          ? frame.line
          : undefined;
      const variables = sanitizeValue(asRecord(frame.variables)) as Record<
        string,
        unknown
      >;
      const structures = (
        Array.isArray(frame.structures) ? frame.structures : []
      )
        .map(asRecord)
        .filter(
          (structure) =>
            typeof structure.id === "string" &&
            typeof structure.label === "string" &&
            typeof structure.type === "string" &&
            STRUCTURE_TYPES.has(structure.type) &&
            Array.isArray(structure.values),
        )
        .slice(0, 12)
        .map((structure) => ({
          id: structure.id as string,
          type: structure.type as CodeTraceFrame["structures"][number]["type"],
          label: structure.label as string,
          values: (sanitizeValue(structure.values) as unknown[]).slice(
            0,
            MAX_COLLECTION_ITEMS,
          ),
          activeIndices: Array.isArray(structure.activeIndices)
            ? structure.activeIndices
                .filter(
                  (item): item is number =>
                    Number.isInteger(item) && (item as number) >= 0,
                )
                .slice(0, 20)
            : undefined,
        }));
      const callStack = (Array.isArray(frame.callStack) ? frame.callStack : [])
        .map(asRecord)
        .filter(
          (item) =>
            typeof item.function === "string" &&
            typeof item.line === "number" &&
            Number.isInteger(item.line) &&
            item.line > 0,
        )
        .slice(0, 20)
        .map((item) => ({
          function: item.function as string,
          line: item.line as number,
        }));
      const stdout =
        typeof frame.stdout === "string"
          ? frame.stdout.slice(0, MAX_TRACE_STDOUT)
          : undefined;
      return {
        index,
        line,
        event,
        caption:
          typeof frame.caption === "string" && frame.caption
            ? frame.caption.slice(0, MAX_STRING_LENGTH)
            : `${event === "call" ? "进入函数" : event === "return" ? "返回" : "执行"}${line ? `第 ${line} 行` : ""}`,
        variables,
        structures,
        callStack,
        stdout,
      };
    });
  return {
    frames,
    stdout:
      typeof input.stdout === "string"
        ? input.stdout.slice(0, MAX_TRACE_STDOUT)
        : "",
    errorMessage:
      typeof input.errorMessage === "string"
        ? input.errorMessage.slice(0, 4000)
        : undefined,
    errorType:
      typeof input.errorType === "string"
        ? input.errorType.slice(0, 120)
        : undefined,
    truncated: input.truncated === true || rawFrames.length > MAX_TRACE_FRAMES,
  };
}
