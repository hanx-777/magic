/**
 * Next's startup hook. Runs once, in the Node runtime, before any request.
 *
 * The session signing key lives in SQLite (see lib/auth/secret.ts) but the
 * gate runs in the Edge middleware, which cannot open a database. Priming it
 * into process.env here — both run in this one long-lived process — is what
 * lets the middleware verify with the same key. Without this, the first
 * request would race the first database touch and the gate would fail closed
 * with a 503.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { anyEntryCodeConfigured } = await import("@/lib/auth/session");
  // Nothing to sign when the deployment is ungated, and touching the database
  // here would create data/magic.db as a side effect of merely booting.
  if (!anyEntryCodeConfigured()) return;

  const { primeSessionSecret } = await import("@/lib/auth/secret");
  primeSessionSecret();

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
