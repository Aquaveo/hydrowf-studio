// Uploads: the page writes the user's files straight to S3 with the scoped keys /ogc hands it (POST /data/uploads),
// then asks /ogc to publish them (hydrowf-ogc docs/ogc.md "Uploads"). The bucket answers this page's preflights
// (hydrowf-deploy s3-writer.sh, CORS rule studio-uploads). Requests are signed by aws4fetch's AwsClient, passed in
// so the tests use a fake: for s3 it signs UNSIGNED-PAYLOAD, so a large file is never read whole to hash it.

import { newest } from "./api.js";

/** A request to S3 that got no answer (offline, or the bucket's CORS rule doesn't name this page's origin). */
export class StorageUnreachable extends Error {}

/** S3 (or /ogc's storage settings) refused or answered something unusable; the message says what and why. */
export class StorageRefused extends Error {}

export const PART_SIZE = 64 * 2 ** 20;                     // a multipart part; files above it go in parts
export const MAX_PARTS = 10000;                             // S3's limit on one multipart upload
export const MAX_OBJECTS = 10000;                           // /ogc's limit on one publish (uploads.py MAX_OBJECTS)
const PLAIN = /^[A-Za-z0-9._/-]+$/;                         // hydrowf-core PLAIN_KEY

/** Why `name` can't be an object of an upload (/ogc refuses the publish otherwise), or null. */
export function objectNameProblem(name) {
  if (typeof name !== "string" || !PLAIN.test(name)) return `${JSON.stringify(name)}: letters, digits, - _ . and / only`;
  if (name.split("/").some((part) => part === "" || part === "." || part === "..")) return `${name}: no empty, . or .. part`;
  return null;
}

/** The objects to write for `files` ([{name, size}]: a name is the path inside the upload, a folder's own
 *  relative path), or the first reason why not. */
export function uploadPlan(files) {
  if (!files.length) return { problem: "choose a file or a folder" };
  if (files.length > MAX_OBJECTS) return { problem: `an upload holds at most ${MAX_OBJECTS} files` };
  const seen = new Set();
  for (const file of files) {
    const problem = objectNameProblem(file.name);
    if (problem) return { problem };
    if (seen.has(file.name)) return { problem: `${file.name} is chosen twice` };
    seen.add(file.name);
    if (file.size > PART_SIZE * MAX_PARTS) return { problem: `${file.name} is larger than one upload can hold` };
  }
  return { items: files.map((f) => ({ name: f.name, size: f.size, multipart: f.size > PART_SIZE })) };
}

/** A file's parts: [{number, start, end}] (end exclusive), numbered from 1. */
export function partRanges(size, partSize = PART_SIZE) {
  const parts = [];
  for (let start = 0, number = 1; start < size; start += partSize, number += 1) {
    parts.push({ number, start, end: Math.min(start + partSize, size) });
  }
  return parts;
}

/** The object's address, path-style: <endpoint>/<bucket>/<key>, each key part escaped. */
export function objectUrl(endpoint, bucket, key) {
  return `${endpoint.replace(/\/+$/, "")}/${encodeURIComponent(bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

const tag = (xml, name) => (new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml) ?? [])[1] ?? null;
const escapeXml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function ok(response, what) {
  if (response.ok) return response;
  const body = await response.text().catch(() => "");
  throw new StorageRefused(`${what}: S3 answered ${response.status}${tag(body, "Code") ? ` (${tag(body, "Code")})` : ""}`);
}

/** Write every planned item: `blobOf(name)` gives its bytes, `onProgress(sentBytes, totalBytes)` follows along.
 *  A multipart upload that fails is aborted (best effort: the bucket's rule aborts what is left after a day). A
 *  request with no answer is a StorageUnreachable; S3's refusals are Errors naming its code. */
export async function writeAll({ client, endpoint, bucket, prefix, items, blobOf, onProgress = () => {} }) {
  if (typeof endpoint !== "string" || !/^https?:\/\//.test(endpoint)) {
    throw new StorageRefused("/ogc gave no storage address to write to (its uploads endpoint isn't set)");
  }
  const total = items.reduce((sum, item) => sum + item.size, 0);
  let sent = 0;
  const send = async (url, init, what) => {
    try {
      return await client.fetch(url, init);
    } catch (err) {
      if (err instanceof TypeError) throw new StorageUnreachable(`${what}: storage can't be reached from this page`);
      throw err;
    }
  };
  for (const item of items) {
    const url = objectUrl(endpoint, bucket, prefix + item.name);
    const blob = blobOf(item.name);
    if (!item.multipart) {
      await ok(await send(url, { method: "PUT", body: blob }, `writing ${item.name}`), `writing ${item.name}`);
      sent += item.size;
      onProgress(sent, total);
      continue;
    }
    const created = await ok(await send(`${url}?uploads`, { method: "POST" }, `starting ${item.name}`), `starting ${item.name}`);
    const uploadId = tag(await created.text(), "UploadId");
    if (!uploadId) throw new StorageRefused(`starting ${item.name}: S3 gave no upload id`);
    const at = `${url}?uploadId=${encodeURIComponent(uploadId)}`;
    try {
      const etags = [];
      for (const part of partRanges(item.size)) {
        const what = `writing ${item.name}, part ${part.number}`;
        const answer = await ok(await send(`${url}?partNumber=${part.number}&uploadId=${encodeURIComponent(uploadId)}`,
                                           { method: "PUT", body: blob.slice(part.start, part.end) }, what), what);
        const etag = answer.headers.get("ETag");
        if (!etag) throw new StorageRefused(`writing ${item.name}: S3 gave no ETag (is ETag exposed by the bucket's CORS rule?)`);
        etags.push(`<Part><PartNumber>${part.number}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`);
        sent += part.end - part.start;
        onProgress(sent, total);
      }
      const done = await ok(await send(at, { method: "POST", body: `<CompleteMultipartUpload>${etags.join("")}</CompleteMultipartUpload>`,
                                             headers: { "Content-Type": "application/xml" } }, `finishing ${item.name}`),
                            `finishing ${item.name}`);
      const result = await done.text();                     // S3 may answer 200 with an <Error> in the body
      if (!result.includes("<CompleteMultipartUploadResult") || tag(result, "Code")) {
        throw new StorageRefused(`finishing ${item.name}: S3 answered ${tag(result, "Code") ?? "something else than a finished upload"}`);
      }
    } catch (err) {
      await client.fetch(at, { method: "DELETE" }).catch(() => {});
      throw err;
    }
  }
}

/** The publish body for an upload: what /ogc takes (UPLOAD_FIELDS), from the publish form's checked fields plus the
 *  datatype and, when one file (not a folder) was chosen, that file: a folder is published whole, even of one file. */
export function uploadPublishBody(body, type, items, folder) {
  const one = !folder && items.length === 1;
  return { ...body, type: { id: type.id, version: type.version }, ...(one ? { file: items[0].name } : {}) };
}

/** The datatypes an upload can be: stac ones (a place in the bucket), the newest version of each, by id. */
export function uploadTypes(entries) {
  return newest(entries.filter((entry) => entry.kind === "datatype" && entry.storage?.driver === "stac"))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** What identifies a selection of files: an upload already written for the same one is published again, not
 *  written again (/ogc keeps an upload whose publish it refused, until the bucket's rule removes it). */
export const selectionKey = (files, folder) => JSON.stringify([folder, files.map((f) => [f.name, f.size, f.file?.lastModified ?? null])]);

/** A selection from an input's File objects: each {name, size, file}, named by its path below the folder chosen for
 *  a folder (the browser's webkitRelativePath holds the folder's own name first), else by its name. Called once per
 *  input change, on Files only: the entries it gives are never selected again. */
export function selection(files, folder) {
  const entries = files.map((f) => ({ name: folder ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name, size: f.size, file: f }));
  return { files: entries, folder };
}

/** What a submit does with `chosen` ({files, folder}) given `written` (an upload already written, or null): write a
 *  new upload, or only publish the one written for the same selection. */
export function nextStep(chosen, written) {
  const key = selectionKey(chosen.files, chosen.folder);
  return written && written.key === key ? { write: false, key } : { write: true, key };
}

/** What a refused or lost answer from /ogc means for the upload already written: {keep, hint}. `phase` is "start" or
 *  "publish". A publish's 404: the upload is gone (published by a request whose answer was lost, or past its day). */
export function uploadFailure(phase, status, outcome) {
  if (phase === "start") return { keep: false, hint: "start again: no files were written" };
  if (status === 404) return { keep: false, hint: "the upload is gone: it may have been published (look under Yours in the library's Data); otherwise upload again" };
  if (outcome === "unknown") return { keep: true, hint: "try again: it publishes the files already uploaded, or says the data exists if it went through" };
  return { keep: true, hint: "" };
}
