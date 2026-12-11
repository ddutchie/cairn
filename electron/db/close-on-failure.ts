/**
 * Run `setup` on a database handle that was just opened, and close the handle
 * if setup throws. Without this, a failed open leaves the file held open, so a
 * caller can't delete it and retry (Windows refuses to remove an open file).
 */
export function closeOnFailure<T>(db: { close(): unknown }, setup: () => T): T {
  try {
    return setup();
  } catch (err) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    throw err;
  }
}
