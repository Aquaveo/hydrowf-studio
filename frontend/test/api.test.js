import { test } from "node:test";
import assert from "node:assert/strict";
import { Api, ApiError, csrfToken, newest, statusText } from "../src/api.js";

function fakeFetch(status, body, { json = true } = {}) {
  const calls = [];
  const get = async (url, init) => {
    calls.push({ url, ...init });
    return { ok: status < 400, status, json: async () => { if (!json) throw new SyntaxError("html"); return body; } };
  };
  return { get, calls };
}

test("a GET asks for JSON; a POST sends JSON with the CSRF token", async () => {
  const { get, calls } = fakeFetch(201, { jobID: "j" });
  const api = new Api("/apps/hydrowf-studio/api/", { fetch: get, cookie: () => "a=1; csrftoken=t%2Bk; b=2" });
  assert.deepEqual(await api.run("my-flow@0.1.0", { feature: "gage-1" }), { jobID: "j" });
  assert.equal(calls[0].url, "/apps/hydrowf-studio/api/processes/my-flow@0.1.0/execution/");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers["X-CSRFToken"], "t+k");
  assert.equal(calls[0].body, JSON.stringify({ inputs: { feature: "gage-1" } }));
  await api.jobs();
  assert.equal(calls[1].headers["X-CSRFToken"], undefined);
  assert.equal(calls[1].body, undefined);
});

test("a namespaced process id (ns:name) is one path segment", async () => {
  const { get, calls } = fakeFetch(200, {});
  await new Api("/apps/hydrowf-studio/api/", { fetch: get, cookie: () => "" }).process("studio-a:demo@0.1.0");
  assert.equal(calls[0].url, "/apps/hydrowf-studio/api/processes/studio-a%3Ademo@0.1.0/");
});

test("ids are escaped in the path, keeping @", async () => {
  const { get, calls } = fakeFetch(200, {});
  await new Api("/api/", { fetch: get, cookie: () => "" }).job("../x y");
  assert.equal(calls[0].url, "/api/jobs/..%2Fx%20y/");
});

test("a failure carries the server's message, login and outcome", async () => {
  const login = "/oauth2/login/keycloak/?next=/apps/hydrowf-studio/";
  const expired = fakeFetch(401, { error: "your login has expired: log in again", login });
  await assert.rejects(new Api("/api/", { fetch: expired.get, cookie: () => "" }).jobs(),
                       (err) => err instanceof ApiError && err.status === 401 && err.login === login);
  const unknown = fakeFetch(502, { error: "may have done it anyway", outcome: "unknown" });
  await assert.rejects(new Api("/api/", { fetch: unknown.get, cookie: () => "" }).run("p", {}),
                       (err) => err.outcome === "unknown" && err.message === "may have done it anyway");
});

test("Django's HTML 403 (a stale CSRF token) asks for a reload; other non-JSON is an error", async () => {
  const csrf = fakeFetch(403, null, { json: false });
  await assert.rejects(new Api("/api/", { fetch: csrf.get, cookie: () => "" }).dismiss("j"), /reload/);
  const html = fakeFetch(200, null, { json: false });
  await assert.rejects(new Api("/api/", { fetch: html.get, cookie: () => "" }).jobs(), /isn't JSON/);
  const down = async () => { throw new TypeError("network"); };
  await assert.rejects(new Api("/api/", { fetch: down, cookie: () => "" }).jobs(), (err) => err.status === 0);
});

test("the newest version of each entry, by version order", () => {
  const entries = [{ id: "a", version: "0.9.0" }, { id: "a", version: "0.10.0" }, { id: "b", version: "1.0.0" }];
  assert.deepEqual(newest(entries).map((l) => `${l.id}@${l.version}`), ["a@0.10.0", "b@1.0.0"]);
});

test("a draft is described and run by sending its pipeline", async () => {
  const { get, calls } = fakeFetch(201, { jobID: "j" });
  const api = new Api("/api/", { fetch: get, cookie: () => "csrftoken=t" });
  const pipeline = { kind: "pipeline", id: "alice/flow", version: "0.1.0", steps: [] };
  await api.describeDraft(pipeline);
  assert.deepEqual([calls[0].url, calls[0].method, calls[0].body], ["/api/drafts/", "POST", JSON.stringify({ pipeline })]);
  await api.runDraft(pipeline, { a: 1 }, ["run/out"]);
  assert.equal(calls[1].url, "/api/drafts/execution/");
  assert.equal(calls[1].body, JSON.stringify({ pipeline, inputs: { a: 1 }, keep: ["run/out"] }));
  await api.runDraft(pipeline, {});
  assert.equal(calls[2].body, JSON.stringify({ pipeline, inputs: {} }));
});

test("csrfToken reads the cookie", () => {
  assert.equal(csrfToken("csrftoken=abc"), "abc");
  assert.equal(csrfToken("other=1"), "");
});

test("a run sends what to keep; a kept output is published or deleted at its own escaped address", async () => {
  const { get, calls } = fakeFetch(201, { id: "alice/my-run" });
  const api = new Api("/api/", { fetch: get, cookie: () => "csrftoken=t" });
  await api.run("alice/flow@0.1.0", { a: 1 }, ["to-cng/cng"]);
  assert.equal(calls[0].body, JSON.stringify({ inputs: { a: 1 }, keep: ["to-cng/cng"] }));
  await api.publishOutput("j 1", "to-cng", "cng", { id: "alice/my-run" });
  assert.equal(calls[1].url, "/api/jobs/j%201/outputs/to-cng/cng/publish/");
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[1].body, JSON.stringify({ id: "alice/my-run" }));
  await api.deleteOutput("j", "../run", "ngen_run");
  assert.equal(calls[2].url, "/api/jobs/j/outputs/..%2Frun/ngen_run/");
  assert.equal(calls[2].method, "DELETE");
  assert.equal(calls[2].headers["X-CSRFToken"], "t");
});

test("data is listed whole or as mine, read and deleted by its two escaped id parts, and usage has its route", async () => {
  const { get, calls } = fakeFetch(200, {});
  const api = new Api("/api/", { fetch: get, cookie: () => "csrftoken=t" });
  await api.data();
  await api.data(true);
  await api.datum(["alice", "my run"], "1.0.0");
  await api.deleteData(["alice", "my-run"], "1.0.0");
  await api.usage();
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [
    ["GET", "/api/data/"], ["GET", "/api/data/?owner=me"], ["GET", "/api/data/alice/my%20run/1.0.0/"],
    ["DELETE", "/api/data/alice/my-run/1.0.0/"], ["GET", "/api/data/usage/"]]);
});

test("resume posts to the job's resume route", async () => {
  const { get, calls } = fakeFetch(200, { jobID: "j 1", status: "running" });
  const api = new Api("/api/", { fetch: get, cookie: () => "csrftoken=t" });
  assert.deepEqual(await api.resume("j 1"), { jobID: "j 1", status: "running" });
  assert.equal(calls[0].url, "/api/jobs/j%201/resume/");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers["X-CSRFToken"], "t");
});

test("a step's log is read at its escaped address with a tail", async () => {
  const { get, calls } = fakeFetch(200, { log: "" });
  const api = new Api("/api/", { fetch: get, cookie: () => "csrftoken=t" });
  await api.stepLog("j 1", "to-cng");
  await api.stepLog("j", "a b", 50);
  assert.deepEqual(calls.map((c) => c.url), ["/api/jobs/j%201/steps/to-cng/log/?tail=200", "/api/jobs/j/steps/a%20b/log/?tail=50"]);
});

test("an output is saved as a config at its own escaped address", async () => {
  const { get, calls } = fakeFetch(201, { id: "alice/lstm" });
  const api = new Api("/api/", { fetch: get, cookie: () => "csrftoken=t" });
  await api.saveOutputAsConfig("j 1", "run-1", "realization", { id: "alice/lstm" });
  assert.equal(calls[0].url, "/api/jobs/j%201/outputs/run-1/realization/config/");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].body, JSON.stringify({ id: "alice/lstm" }));
});

test("a failure that says nothing itself says what its status means, and what to do", () => {
  assert.match(new ApiError(404, {}).message, /not found.*refresh/);
  assert.match(new ApiError(503, null).message, /try again in a minute/);
  assert.equal(new ApiError(404, { error: "no such job" }).message, "no such job");   // the server's own words win
  assert.equal(statusText(418), "the request was refused (418)");
});

test("Edit details patches the entry at its two escaped id parts, with the labels and what the form opened with", async () => {
  const { get, calls } = fakeFetch(200, [{ id: "alice/my basin", version: "1.0.0", title: "Basin" }]);
  const api = new Api("/api/", { fetch: get, cookie: () => "csrftoken=t" });
  await api.editDetails(["alice", "my basin"], { title: "Basin" }, { title: "Basn" });
  assert.deepEqual([calls[0].method, calls[0].url, calls[0].headers["X-CSRFToken"]], ["PATCH", "/api/entries/alice/my%20basin/", "t"]);
  assert.equal(calls[0].body, JSON.stringify({ set: { title: "Basin" }, was: { title: "Basn" } }));
});
