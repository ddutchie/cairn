/**
 * Convert a string to a filesystem-safe slug.
 * Preserves spaces as hyphens, strips characters illegal on any major OS.
 */
export function toSlug(str: string): string {
  const slug = str
    .trim()
    .replace(/[/\\:*?"<>|]/g, "")   // strip filesystem-illegal chars
    .replace(/\s+/g, " ")           // normalise whitespace
    .slice(0, 100)                  // cap length
    .trim();
  // "." and ".." (or any run of dots) name the folder itself or its parent, never a child.
  return !slug || /^\.+$/.test(slug) ? "Untitled" : slug;
}

/**
 * The other project whose notes folder would be the same as `name`'s, if any.
 * Compared case-insensitively, since macOS and Windows folders are.
 */
export function findProjectNameClash<P extends { id: string; name: string }>(
  name: string,
  selfId: string,
  others: readonly P[],
): P | undefined {
  const key = toSlug(name).toLowerCase();
  return others.find((p) => p.id !== selfId && toSlug(p.name).toLowerCase() === key);
}

/**
 * The name a project-settings save should send, or undefined to leave the name
 * alone. Only a name the user changed from the one the dialog opened with is
 * sent (ignoring surrounding spaces, which stored names can carry), so a rename
 * made elsewhere while the dialog was open is not undone.
 */
export function editedProjectName(draft: string, openedName: string, currentName: string): string | undefined {
  const next = draft.trim();
  if (!next || next === openedName.trim() || next === currentName.trim()) return undefined;
  return next;
}
