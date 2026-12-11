/**
 * Gate for the app-wide shortcut handler in `src/app/page.tsx`.
 *
 * - The shortcut modifier is ⌘ on macOS and Ctrl elsewhere, never both. On
 *   macOS, Ctrl+letter keys belong to text fields (Ctrl+K deletes to the end
 *   of the line, Ctrl+A moves to its start), so treating Ctrl as ⌘ stole them.
 * - An event a focused control already handled (it called `preventDefault`)
 *   is left alone. CodeMirror does this for its own bindings, so ⌘/ in the
 *   code editor comments the line instead of also toggling the chat drawer.
 * - Keys pressed while an input method is composing text are never shortcuts.
 */

/** The subset of a KeyboardEvent the gate reads (so tests need no DOM). */
export interface ShortcutKeyEvent {
  metaKey: boolean;
  ctrlKey: boolean;
  defaultPrevented: boolean;
  isComposing?: boolean;
}

/** True when the platform's shortcut modifier, and only it, is held. */
export function hasShortcutModifier(e: ShortcutKeyEvent, isMac: boolean): boolean {
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** True when the global handler should act on this key press at all. */
export function isGlobalShortcutCandidate(e: ShortcutKeyEvent, isMac: boolean): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  return hasShortcutModifier(e, isMac);
}
