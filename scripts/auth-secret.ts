import { closeDb, databasePath } from "../lib/db";
import { ensureStoredSessionSecretForMigration } from "../lib/auth/secret";

try {
  const secret = ensureStoredSessionSecretForMigration();
  console.log(`# Database: ${databasePath()}`);
  console.log("# Add this line to .env.local or your deployment environment:");
  console.log(`SESSION_SECRET=${secret}`);
} finally {
  closeDb();
}
