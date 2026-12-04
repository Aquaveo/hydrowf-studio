// The data panel's rules (hydrowf-ogc docs/ogc.md "Data sources", "Storage quota", "The STAC catalog"). Pure: main.js
// draws the panel.

const UNITS = [["GB", 1e9], ["MB", 1e6], ["KB", 1e3]];
const web = (href) => typeof href === "string" && /^https?:\/\//.test(href);   // never javascript: or data:

/** Bytes as people read them: 1.2 GB, 340 MB, 5 KB, 12 B. */
export function size(bytes) {
  const n = Number(bytes) || 0;
  for (const [unit, scale] of UNITS) if (n >= scale) return `${(n / scale).toFixed(n >= 10 * scale ? 0 : 1)} ${unit}`;
  return `${n} B`;
}

/** The usage line: the total against the quota, then by part (/ogc's GET /data/usage). */
export function usageText(usage) {
  const parts = ["runs", "data", "uploads", "other"].filter((p) => usage[p]).map((p) => `${p} ${size(usage[p])}`);
  const total = usage.quota != null ? `${size(usage.total)} of ${size(usage.quota)} used` : `${size(usage.total)} used`;
  return parts.length ? `${total} (${parts.join(", ")})` : total;
}

/** Whether the user is at or past their quota: new runs and uploads are refused there. */
export const atQuota = (usage) => usage.quota != null && usage.total >= usage.quota;

/** An entry's catalog links: its STAC Item (/ogc's `rel: item`, public data only), and the STAC Browser the portal
 *  points at, when one is set. Only http(s) addresses. */
export function catalogLinks(entry, stacBrowserUrl = "") {
  const links = [];
  const item = (entry.links ?? []).find((link) => link.rel === "item" && web(link.href));
  if (item) links.push({ label: "STAC Item", href: item.href });
  if (item && web(stacBrowserUrl)) links.push({ label: "Browse the catalog", href: stacBrowserUrl });
  return links;
}

/** The files of an entry kept here, each linked through `hrefFor(path)` (the studio's own route, which asks /ogc as
 *  the user: /ogc's file links, opened by the browser without a token, find public data only), and whether the
 *  list was cut short or the bucket couldn't be read. */
export function fileLinks(detail, hrefFor) {
  const files = Array.isArray(detail.files) ? detail.files.filter((f) => typeof f?.path === "string") : [];
  return { files: files.map((f) => ({ path: f.path, size: f.size, href: hrefFor(f.path) })),
           truncated: detail.truncated === true, unreadable: detail.hosted === true && detail.files === null };
}

/** The data a tab shows: Mine is /data?owner=me as it is; Shared & public is all group and public data the user
 *  may use, their own included (the page doesn't know their id; their own opens without Delete there). */
export const sharedOrPublic = (entries) => entries.filter((entry) => entry.visibility === "public" || entry.visibility === "group");

/** What deleting said: the files deleted, or kept because other data of the user's still uses them. */
export function deletedText(id, version, answer) {
  const kept = Array.isArray(answer?.kept_for) ? answer.kept_for : [];
  if (kept.length) return `withdrew ${id}@${version}; its files stay, since ${kept.join(", ")} still use them`;
  return `deleted ${id}@${version} (${answer?.deleted ?? 0} files)`;
}

/** An entry id's two path parts: alice/my-run -> ["alice", "my-run"]; null for anything else, "." and ".." included
 *  (a browser resolves them in a URL before it is sent, so the request would name another route). */
export function idParts(id) {
  const parts = String(id).split("/");
  return parts.length === 2 && parts.every((p) => p && p !== "." && p !== "..") ? parts : null;
}
