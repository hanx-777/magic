/**
 * Next's startup hook. Runs once, in the Node runtime, before any request.
 *
 * Next's startup hook. Runtime cleanup belongs here; session signing no
 * longer does. When entry codes are configured, SESSION_SECRET must be set
 * explicitly so middleware, route handlers and migrated deployments all use
 * the same key without depending on process-local mutation.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { cleanupExpiredAttachments } =
    await import("@/lib/explain/attachments");
  cleanupExpiredAttachments();
  const cleanupGlobal = globalThis as typeof globalThis & {
    __explainAttachmentCleanup?: ReturnType<typeof setInterval>;
  };
  if (!cleanupGlobal.__explainAttachmentCleanup) {
    cleanupGlobal.__explainAttachmentCleanup = setInterval(
      cleanupExpiredAttachments,
      6 * 60 * 60 * 1000,
    );
    cleanupGlobal.__explainAttachmentCleanup.unref();
  }
}
