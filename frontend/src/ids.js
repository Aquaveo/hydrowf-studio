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
