import { runBody } from "./outputs.js";

// The studio's JSON API (controllers.py, api.py): every call runs on the server as the logged-in user.
// A failure is an ApiError with the server's status and message; `login` (a 401) is where to log in again,
// and outcome "unknown" means a run or dismiss may have happened anyway.

/** What a status means to the user, with what to do, when the answer says nothing itself. */
export function statusText(status) {
  if (status === 404) return "not found: it may have been deleted, or not be published yet; refresh the list";
  if (status === 403) return "you can't open this: it belongs to someone else";
  if (status === 409) return "that already exists: change the version and try again";
  if (status >= 500) return "the service isn't answering right now; try again in a minute";
  return `the request was refused (${status})`;
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? statusText(status));
    Object.assign(this, { status, login: body?.login ?? null, outcome: body?.outcome ?? null });
  }
}

export function csrfToken(cookie) {
  const found = cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("csrftoken="));
  return found ? decodeURIComponent(found.slice("csrftoken=".length)) : "";
}

const part = (value) => encodeURIComponent(value).replace(/%40/g, "@");     // ids keep their <id>@<version>

export class Api {
  constructor(base, { fetch: get = globalThis.fetch.bind(globalThis), cookie = () => document.cookie } = {}) {
    Object.assign(this, { base, get, cookie });
  }

  async call(method, path, body) {
    const headers = { Accept: "application/json" };
    if (method !== "GET") Object.assign(headers, { "Content-Type": "application/json", "X-CSRFToken": csrfToken(this.cookie()) });
    let response;
    try {
      response = await this.get(this.base + path, { method, headers, credentials: "same-origin",
                                                    body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError(0, { error: "the studio can't be reached" });
    }
    let answer = null;
    try { answer = await response.json(); } catch { /* not JSON: a proxy's page, Django's CSRF 403 */ }
    if (!response.ok) {
      if (response.status === 403 && answer === null) throw new ApiError(403, { error: "the page is out of date: reload it" });
      throw new ApiError(response.status, answer);
    }
    if (answer === null) throw new ApiError(response.status, { error: "the studio answered something that isn't JSON" });
    return answer;
  }

  tools() { return this.call("GET", "entries/?kind=tool"); }
  dataSources() { return this.call("GET", "entries/?kind=data"); }
  datatypes() { return this.call("GET", "entries/?kind=datatype"); }
  configs() { return this.call("GET", "entries/?kind=config"); }
  schemas() { return this.call("GET", "entries/?kind=schema"); }
  /** A config's value from JSON or YAML text, read as hydrowf-core reads an upload: {value}, or a 422 saying why not. */
  configText(text) { return this.call("POST", "config-text/", { text }); }
  /** An image's pin, its tool label's contract (null without one) and the About fields' defaults (tool-authors only). */
  image(ref) { return this.call("GET", `images/?ref=${encodeURIComponent(ref)}`); }
  pipelines() { return this.call("GET", "entries/?kind=pipeline"); }
  publish(pipeline) { return this.call("POST", "entries/", pipeline); }
  process(id) { return this.call("GET", `processes/${part(id)}/`); }
  run(id, inputs, keep = []) { return this.call("POST", `processes/${part(id)}/execution/`, runBody(inputs, keep)); }
  /** A pipeline never published (hydrowf-core's JSON, as toPipeline makes it): described, or run, as a draft. */
  describeDraft(pipeline) { return this.call("POST", "drafts/", { pipeline }); }
  runDraft(pipeline, inputs, keep = []) { return this.call("POST", "drafts/execution/", { pipeline, ...runBody(inputs, keep) }); }
  publishOutput(job, step, output, body) {
    return this.call("POST", `jobs/${part(job)}/outputs/${part(step)}/${part(output)}/publish/`, body);
  }
  deleteOutput(job, step, output) { return this.call("DELETE", `jobs/${part(job)}/outputs/${part(step)}/${part(output)}/`); }
  data(mine = false) { return this.call("GET", mine ? "data/?owner=me" : "data/"); }
  datum([namespace, name], version) { return this.call("GET", `data/${part(namespace)}/${part(name)}/${part(version)}/`); }
  deleteData([namespace, name], version) {
    return this.call("DELETE", `data/${part(namespace)}/${part(name)}/${part(version)}/`);
  }
  /** Withdraws one of the user's entry versions (a config): out of listings and new references, kept for past runs. */
  withdraw([namespace, name], version) {
    return this.call("DELETE", `entries/${part(namespace)}/${part(name)}/${part(version)}/`);
  }
  /** Edit details: an entry's labels (title, description, tags) on every version the user sees; `was` is what the form
   *  opened with. The versions, as stored; 409 when someone changed them since. */
  editDetails([namespace, name], set, was) {
    return this.call("PATCH", `entries/${part(namespace)}/${part(name)}/`, { set, was });
  }
  usage() { return this.call("GET", "data/usage/"); }
  startUpload() { return this.call("POST", "uploads/"); }
  saveOutputAsConfig(job, step, output, body) {
    return this.call("POST", `jobs/${part(job)}/outputs/${part(step)}/${part(output)}/config/`, body);
  }
  publishUpload(id, body) { return this.call("POST", `uploads/${part(id)}/publish/`, body); }
  /** A link the page opens (not a fetch): the studio redirects to the file's presigned address, as the user. */
  fileHref([namespace, name], version, path) {
    return `${this.base}data/${part(namespace)}/${part(name)}/${part(version)}/file/?path=${encodeURIComponent(path)}`;
  }
  jobs() { return this.call("GET", "jobs/"); }
  job(id) { return this.call("GET", `jobs/${part(id)}/`); }
  steps(id) { return this.call("GET", `jobs/${part(id)}/steps/`); }
  stepLog(id, step, tail = 200) { return this.call("GET", `jobs/${part(id)}/steps/${part(step)}/log/?tail=${tail}`); }
  results(id) { return this.call("GET", `jobs/${part(id)}/results/`); }
  resume(id) { return this.call("POST", `jobs/${part(id)}/resume/`); }
  dismiss(id) { return this.call("DELETE", `jobs/${part(id)}/`); }
}

/** The newest version of each id, from a registry list (by id, then version oldest first). */
export function newest(entries) {
  const byId = new Map();
  for (const entry of entries) {
    const seen = byId.get(entry.id);
    if (!seen || semver(entry.version) > semver(seen.version)) byId.set(entry.id, entry);
  }
  return [...byId.values()];
}

const semver = (v) => v.split(".").map((n) => n.padStart(8, "0")).join(".");
