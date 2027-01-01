"""The studio's JSON API, between the browser and the services: it holds no state and runs nothing.

Every call goes to the registry or /ogc as the user (their Keycloak token), and the answer comes back as
the service gave it. Pipelines run where the backend runs them (Argo now, an HPC adapter later): the studio
only publishes, starts, reads and dismisses. Tethys-free, so it's tested without a portal; controllers.py
is the Tethys glue.

What a failure becomes for the browser (always {"error": <text>}):
- BadRequest (a body the browser shouldn't send): 400
- ConfigTextError (config text that isn't a config's value): 422, as the registry refuses a config
- Unauthorized: 401 ({"login": <url>} is added by the controller)
- Refused: the service's own status (400, 403, 404, 409, 413, 422)
- Unavailable: 503; OutcomeUnknown: 502 with "outcome": "unknown"; any other ServiceError: 502
"""
import json
import re
from contextlib import contextmanager
from typing import Any, Callable

from hydrowf import images
from hydrowf.ogc import OgcClient
from hydrowf_core.config_text import ConfigTextError, load_config_text
from hydrowf.registry import RegistryClient
from hydrowf.service import OutcomeUnknown, Refused, ServiceError, Unauthorized, Unavailable, problem_text
from pydantic import ValidationError


class BadRequest(Exception):
    """A request body this API doesn't take; `str()` says why."""


class Clients:
    def __init__(self, ogc: OgcClient, registry: RegistryClient):
        self.ogc, self.registry = ogc, registry


@contextmanager
def clients(ogc_url: str, registry_url: str, token: Callable[[], str]):
    """Both services' clients for one request, with the user's token; closed afterwards."""
    with OgcClient(ogc_url, token) as ogc, RegistryClient(registry_url, token) as registry:
        yield Clients(ogc, registry)


def answer(call: Callable[[], Any], ok: int = 200) -> tuple[int, Any]:
    """(HTTP status, JSON body) for one call: its result, or what its failure becomes (see the module)."""
    try:
        return ok, call()
    except BadRequest as err:
        return 400, {"error": str(err)}
    except ConfigTextError as err:
        return 422, {"error": str(err)}
    except ValidationError as err:          # hydrowf-core refused the entry here, before the registry saw it
        return 422, {"error": "; ".join(problem_text(e) for e in err.errors())}     # as the registry's 422 reads
    except Unauthorized as err:
        return 401, {"error": str(err)}
    except Refused as err:
        return err.status, {"error": str(err)}
    except Unavailable as err:
        return 503, {"error": str(err)}
    except OutcomeUnknown as err:
        return 502, {"error": str(err), "outcome": "unknown"}
    except ServiceError as err:
        return 502, {"error": str(err)}


def json_body(raw: bytes) -> Any:
    try:
        return json.loads(raw or b"null")
    except (ValueError, UnicodeDecodeError):
        raise BadRequest("the body isn't JSON") from None


def entry_body(raw: bytes) -> dict:
    """An entry to publish: a JSON object. hydrowf-core's models check it (422), then the registry."""
    return object_body(raw, "publish an entry")


MAX_KEEP = 64                                 # /ogc's limit on outputs kept by one run


def execute_body(raw: bytes) -> tuple[dict, list[str]]:
    """An execute body: {"inputs": {name: value}, "keep"?: ["<step>/<output>", ...]}, as (inputs, keep). Whether
    they fit the pipeline is /ogc's to say; the shape is checked here."""
    return execute_fields(json_body(raw))


def draft_body(raw: bytes) -> dict:
    """A draft to describe: {"pipeline": {...}}, its pipeline. Whether it can run is /ogc's to say (422)."""
    body = json_body(raw)
    if not isinstance(body, dict) or set(body) != {"pipeline"} or not isinstance(body["pipeline"], dict):
        raise BadRequest('describe a draft with {"pipeline": {...}}')
    return body["pipeline"]


def draft_execute_body(raw: bytes) -> tuple[dict, dict, list[str]]:
    """A draft's execute body: an execute body with its {"pipeline": {...}}, as (pipeline, inputs, keep)."""
    body = json_body(raw)
    if not isinstance(body, dict) or not isinstance(body.get("pipeline"), dict):
        raise BadRequest('run a draft with {"pipeline": {...}, "inputs": {<name>: <value>, ...}, "keep": [...]}')
    return (body["pipeline"], *execute_fields({k: v for k, v in body.items() if k != "pipeline"}))


def execute_fields(body: Any) -> tuple[dict, list[str]]:
    if not isinstance(body, dict) or not isinstance(body.get("inputs"), dict) or not set(body) <= {"inputs", "keep"}:
        raise BadRequest('run a pipeline with {"inputs": {<name>: <value>, ...}, "keep": ["<step>/<output>", ...]}')
    keep = body.get("keep", [])
    if not isinstance(keep, list) or len(keep) > MAX_KEEP or not all(
            isinstance(ref, str) and ref.count("/") == 1 and all(ref.split("/")) for ref in keep):
        raise BadRequest(f'keep is a list of at most {MAX_KEEP} "<step>/<output>" names')
    return body["inputs"], keep


def object_body(raw: bytes, what: str) -> dict:
    body = json_body(raw)
    if not isinstance(body, dict):
        raise BadRequest(f"{what} as a JSON object")
    return body


def respond(method: str, methods: dict[str, Callable[[Clients], Any]], authenticated: bool,
            open_clients: Callable[[], Any], login_url: str, ok: int = 200) -> tuple[int, Any, dict]:
    """(status, JSON body, headers) for one request to an api/ route. `methods` maps each HTTP method the
    route takes to its call; `open_clients()` gives the context manager of the user's clients. A user who
    isn't logged in, or whose login is over, gets 401 with `login_url`; never a redirect to an HTML page."""
    call = methods.get(method)
    if call is None:
        return 405, {"error": f"use {' or '.join(methods)}"}, {"Allow": ", ".join(methods)}
    if not authenticated:
        return 401, {"error": "log in to use the studio", "login": login_url}, {}
    with open_clients() as c:
        status, body = answer(lambda: call(c), ok=ok if method == "POST" else 200)
    if status == 401:
        body["login"] = login_url
    return status, body, {}


# ---- the calls, by route: (clients, request body) -> the answer

def entries(c: Clients, kind: str | None) -> list:
    return c.registry.entries(kind or None)


def config_text(c: Clients, raw: bytes) -> dict:
    """{"value": <config value>} from {"text": <JSON or YAML>}, read as hydrowf-core reads a config upload (YAML
    also reads JSON). The registry still checks the value against its schema when the config is published."""
    text = object_body(raw, "send config text").get("text")
    if not isinstance(text, str):
        raise BadRequest('send config text as {"text": "<JSON or YAML>"}')
    return {"value": load_config_text(text)}


def edit_labels(c: Clients, namespace: str, name: str, raw: bytes) -> list:
    """Edit details: an entry's title, description and tags, in place on every version the user sees (hydrowf-core
    labels.md), from {"set": {...}, "was": {...}}; the registry checks both. The versions, as stored."""
    body = object_body(raw, "send the details")
    labels, was = body.get("set"), body.get("was")
    if not isinstance(labels, dict) or not isinstance(was, dict):
        raise BadRequest('send the details as {"set": {...}, "was": {...}}')
    return c.registry.edit(f"{namespace}/{name}", labels, was)


def withdraw(c: Clients, namespace: str, name: str, version: str) -> dict:
    """Withdraw one of the user's entry versions (a config): out of listings and new references, kept for past runs."""
    c.registry.withdraw(f"{namespace}/{name}", version)
    return {"withdrawn": f"{namespace}/{name}@{version}"}


def publish(c: Clients, raw: bytes) -> dict:
    return c.registry.publish(entry_body(raw)).model_dump(mode="json")


def process(c: Clients, process_id: str) -> dict:
    return c.ogc.describe(process_id)


def run(c: Clients, process_id: str, raw: bytes) -> dict:
    inputs, keep = execute_body(raw)
    return c.ogc.execute(process_id, inputs, keep)


def describe_draft(c: Clients, raw: bytes) -> dict:
    """A pipeline never published, described as /ogc would run it for the user: its inputs."""
    return c.ogc.describe_draft(draft_body(raw))


def run_draft(c: Clients, raw: bytes) -> dict:
    """A pipeline never published, run as the user's job (/ogc checks it as it checks a published one)."""
    pipeline, inputs, keep = draft_execute_body(raw)
    return c.ogc.execute_draft(pipeline, inputs, keep)


def publish_output(c: Clients, job_id: str, step: str, output: str, raw: bytes) -> dict:
    """A kept output of the user's job as a data source of theirs: {id, version, title, ...} (what /ogc takes)."""
    entry = object_body(raw, "publish an output")             # checked before /ogc is asked
    return c.ogc.publish_output(job_id, step, output, entry)


def save_output_as_config(c: Clients, job_id: str, step: str, output: str, raw: bytes) -> dict:
    """A file output of the user's job saved as a config of theirs: {id, version, title, schema, ...}."""
    body = object_body(raw, "save an output as a config")       # checked before /ogc is asked
    return c.ogc.save_output_as_config(job_id, step, output, body)


def delete_output(c: Clients, job_id: str, step: str, output: str) -> dict:
    return c.ogc.delete_output(job_id, step, output)


def data(c: Clients, owner: str | None) -> list:
    if owner not in (None, "", "me"):
        raise BadRequest("owner is me, or left out")
    return c.ogc.data(owner == "me")


def datum(c: Clients, namespace: str, name: str, version: str) -> dict:
    return c.ogc.datum(namespace, name, version)


def file_location(c: Clients, namespace: str, name: str, version: str, path: str | None) -> dict:
    if not path:
        raise BadRequest("name the file with ?path=")
    return {"location": c.ogc.file_location(namespace, name, version, path)}


def start_upload(c: Clients) -> dict:
    return c.ogc.start_upload()


def publish_upload(c: Clients, upload_id: str, raw: bytes) -> dict:
    body = object_body(raw, "publish an upload")             # checked before /ogc is asked
    return c.ogc.publish_upload(upload_id, body)


def usage(c: Clients) -> dict:
    return c.ogc.usage()


def delete_data(c: Clients, namespace: str, name: str, version: str) -> dict:
    return c.ogc.delete_data(namespace, name, version)


def jobs(c: Clients) -> list:
    return c.ogc.jobs()


def job(c: Clients, job_id: str) -> dict:
    return c.ogc.job(job_id)


def steps(c: Clients, job_id: str) -> dict:
    return c.ogc.steps(job_id)


def step_log(c: Clients, job_id: str, step: str, tail: str | None) -> dict:
    """The end of a step's log: `tail` lines (200 when left out; /ogc keeps it to 1..1000)."""
    if tail not in (None, "") and not tail.isdecimal():
        raise BadRequest("tail is a number of lines")
    return c.ogc.step_log(job_id, step, int(tail or 200))


def resume(c: Clients, job_id: str) -> dict:
    return c.ogc.resume(job_id)


def results(c: Clients, job_id: str) -> dict:
    return c.ogc.results(job_id)


def dismiss(c: Clients, job_id: str) -> dict:
    c.ogc.dismiss(job_id)
    return {"jobID": job_id, "status": "dismissed"}


TOOL_LABEL = "org.hydrowf.tool"
SET_BY_STUDIO = ("id", "image", "kind", "version", "visibility", "owner")   # never the label's (design library.md 6.2)
ABOUT = ("title", "description", "tags")                                    # the label's, as the About fields' defaults
SEMVER = re.compile(r"\d+\.\d+\.\d+")


def no_constant(name: str):
    raise ValueError(f"{name} isn't JSON")


def image(ref: str | None, dev_registry: str | None, may_add_tools: bool, read=images.read) -> dict:
    """What the Add dialog's Read shows for an image: its pin, the contract its label holds (null without one), the
    About fields' defaults and its entrypoint (the hint for an empty command). Only tool-authors: the portal makes
    requests to a host the user typed (hydrowf.images guards them)."""
    if not may_add_tools:
        raise Refused(403, "adding a tool needs the tool-authors group")
    if not isinstance(ref, str) or not ref.strip():
        raise BadRequest("name an image: ?ref=<image>")
    try:
        pinned, config = read(ref, dev_registry=dev_registry)
    except Refused as err:   # an image registry's status, never the studio's own (a 401 here means "log in again")
        status = 404 if err.status in (401, 403, 404) else err.status if err.status in (400, 413) else 502
        raise Refused(status, str(err)) from None
    labels = config.get("Labels") if isinstance(config.get("Labels"), dict) else {}
    contract, about, problem, ignored = None, {}, None, []
    if TOOL_LABEL in labels:
        try:
            value = json.loads(labels[TOOL_LABEL], parse_constant=no_constant)   # NaN isn't JSON a browser reads
        except (TypeError, ValueError, RecursionError):
            value = None
        if isinstance(value, dict):
            ignored = sorted(k for k in value if k in SET_BY_STUDIO)
            about = {k: value[k] for k in ABOUT if k in value}
            contract = {k: v for k, v in value.items() if k not in SET_BY_STUDIO + ABOUT}
        else:
            problem = f"the image's {TOOL_LABEL} label isn't a JSON object: describe the tool below instead"

    def text(value) -> str:
        return value if isinstance(value, str) else ""

    version = text(labels.get("org.opencontainers.image.version"))
    tags = about.get("tags")
    return {"image": pinned, "contract": contract, "label_problem": problem, "ignored": ignored,
            "title": text(about.get("title")) or text(labels.get("org.opencontainers.image.title")),
            "description": text(about.get("description")) or text(labels.get("org.opencontainers.image.description")),
            "tags": [t for t in tags if isinstance(t, str)] if isinstance(tags, list) else [],
            "version": version if SEMVER.fullmatch(version) else "",
            "entrypoint": config.get("Entrypoint"), "cmd": config.get("Cmd"), "workdir": text(config.get("WorkingDir"))}
