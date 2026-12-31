// Registry ids are <namespace>/<name>; people think in names. The page knows the user's namespaces (a hint read
// from their login: data-namespaces) and asks for a name, with the namespace picked from those. Pure: main.js
// draws the fields.

/** A stored id as the field shows it: {ns, name, choices}. A namespace not among the user's (an imported draft,
 *  someone else's) is kept as a choice, never changed behind their back. */
export function splitId(id, namespaces) {
  const s = String(id ?? ""), at = s.indexOf("/");
  const ns = at >= 0 ? s.slice(0, at) : "";
  const choices = ns && !namespaces.includes(ns) ? [ns, ...namespaces] : [...namespaces];
  return { ns: ns || choices[0] || "", name: s.slice(at + 1), choices };
}

/** The id to store: <ns>/<name>; a name typed with its own namespace ("ns/name") wins, and no namespace at all
 *  leaves what was typed (the registry says what's wrong with it). */
export function composeId(ns, name) {
  const typed = String(name ?? "").trim();
  if (!typed) return "";
  return typed.includes("/") || !ns ? typed : `${ns}/${typed}`;
}

/** A name suggested from a title or an image: lower case, dashes between words, at most 63 characters, starting and
 *  ending with a letter or digit, as an entry id's name is. "" when nothing in it can be a name. */
export function nameFrom(text) {
  return String(text ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 63).replace(/-+$/, "");
}

/** `draft` titled `title`; an id with no name yet takes one from the title (nameFrom), in namespace `ns`. */
export function titled(draft, title, ns) {
  const named = !splitId(draft.id, []).name && nameFrom(title);
  return { ...draft, title, ...(named ? { id: composeId(ns, named) } : {}) };
}

/** `id@version` with `n` characters taken out of the middle of the id, an ellipsis in their place: the start (the
 *  namespace) and the `@version` always show. Without an @, the middle of the whole text. */
export function cutMiddle(text, n) {
  const at = text.lastIndexOf("@"), head = at > 0 ? text.slice(0, at) : text, tail = at > 0 ? text.slice(at) : "";
  if (n <= 0) return text;
  const keep = Math.max(0, head.length - n), left = Math.ceil(keep / 2);
  return `${head.slice(0, left)}…${head.slice(head.length - (keep - left))}${tail}`;
}

const TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;                 // hydrowf-core's Tag
export const MAX_TAGS = 10;

/** The tags typed in a field (commas or spaces between them), as hydrowf-core takes them: lower case, each once, in
 *  the order typed; `problem` says what core would refuse, else null. */
export function readTags(text) {
  const tags = [...new Set(String(text ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean))];
  const bad = tags.find((t) => !TAG.test(t) || t.length > 40);
  const problem = bad ? `the tag ${bad} isn't one: lower-case letters and digits, joined by single dashes, at most 40`
    : tags.length > MAX_TAGS ? `at most ${MAX_TAGS} tags` : null;
  return { tags, problem };
}
