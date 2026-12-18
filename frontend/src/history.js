// Undo and redo for one draft: the drafts before the open one (past, oldest first) and after it (future, nearest
// first). Pure: an edit makes a new draft and never changes the old one, so the old draft itself is the snapshot.

export const LIMIT = 100;                                    // undo steps kept per draft

export const empty = () => ({ past: [], future: [] });

/** The history after an edit replaced `before`: it can be undone, and what was undone can't be redone any more. */
export function record(history, before) {
  return { past: [...history.past, before].slice(-LIMIT), future: [] };
}

/** {history, draft}: the draft before `current`, or null when there is none. */
export function undo(history, current) {
  if (!history.past.length) return null;
  return { history: { past: history.past.slice(0, -1), future: [current, ...history.future] }, draft: history.past.at(-1) };
}

/** {history, draft}: the draft `current` was undone from, or null when there is none. */
export function redo(history, current) {
  if (!history.future.length) return null;
  return { history: { past: [...history.past, current], future: history.future.slice(1) }, draft: history.future[0] };
}
