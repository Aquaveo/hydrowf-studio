"""The studio page and its JSON API (api.py), as the logged-in user. Nothing is stored here.

The api/ routes answer JSON only: Tethys' login redirect is off for them (login_required=False), and
api.respond answers 401 with the login URL instead, which the page can follow.
"""
import json

from django.http import HttpResponseRedirect, JsonResponse
from django.urls import reverse
from django.views.decorators.csrf import ensure_csrf_cookie
from tethys_sdk.routing import controller

from . import api
from .assets import asset_version
from .app import App
from .tokens import PROVIDER, may_add_tools, page_namespaces, token_for

PROCESS_ID = r"[0-9A-Za-z._-]+(?::[0-9A-Za-z._-]+)?(?:@[0-9A-Za-z._-]+)?"   # [<ns>:]<name>[@<version>]: /ogc's ids


@controller(ensure_oauth2_provider=PROVIDER)
@ensure_csrf_cookie                                      # the page's POST, PATCH and DELETE send it back (X-CSRFToken)
def home(request):
    """The studio page: the editor talks to the api/ routes below. The user's namespaces prefill its id fields."""
    mine = page_namespaces(token_for(request.user))
    return App.render(request, "index.html", {"poll_seconds": App.get_custom_setting("poll_seconds"),
                                              "stac_browser_url": App.get_custom_setting("stac_browser_url") or "",
                                              "namespaces": " ".join(mine), "asset_version": asset_version()})


def respond(request, methods: dict, ok: int = 200) -> JsonResponse:
    """Run methods[request.method](clients) as the user and answer with JSON (api.respond)."""
    def open_clients():
        return api.clients(App.get_custom_setting("ogc_url"), App.get_custom_setting("registry_url"),
                           token_for(request.user))

    login = reverse("social:begin", args=[PROVIDER]) + "?next=" + reverse("hydrowf_studio:home")
    status, body, headers = api.respond(request.method, methods, request.user.is_authenticated, open_clients,
                                        login, ok)
    response = JsonResponse(body, status=status, safe=False)
    for key, value in headers.items():
        response[key] = value
    return response


@controller(url="api/entries", login_required=False)
def entries(request):
    return respond(request, {"GET": lambda c: api.entries(c, request.GET.get("kind")),
                             "POST": lambda c: api.publish(c, request.body)}, ok=201)


@controller(url="api/config-text", login_required=False)
def config_text(request):
    return respond(request, {"POST": lambda c: api.config_text(c, request.body)})


@controller(url="api/images", login_required=False)
def image(request):
    """Read an image's pin and tool label (the Add dialog's Tool). Tool-authors only, from the user's own access
    token, which the portal got from Keycloak (never from the browser)."""
    token = token_for(request.user)
    return respond(request, {"GET": lambda c: api.image(request.GET.get("ref"),
                                                        App.get_custom_setting("images_dev_registry") or None,
                                                        may_add_tools(token()))})


@controller(url="api/entries/{namespace}/{name}", login_required=False)
def entry(request, namespace, name):
    return respond(request, {"PATCH": lambda c: api.edit_labels(c, namespace, name, request.body)})


@controller(url="api/entries/{namespace}/{name}/{version}", login_required=False)
def entry_version(request, namespace, name, version):
    return respond(request, {"DELETE": lambda c: api.withdraw(c, namespace, name, version)})


@controller(url="api/processes/{process_id}", regex=PROCESS_ID, login_required=False)
def process(request, process_id):
    return respond(request, {"GET": lambda c: api.process(c, process_id)})


@controller(url="api/processes/{process_id}/execution", regex=PROCESS_ID, login_required=False)
def run(request, process_id):
    return respond(request, {"POST": lambda c: api.run(c, process_id, request.body)}, ok=201)


@controller(url="api/drafts", login_required=False)
def draft(request):
    return respond(request, {"POST": lambda c: api.describe_draft(c, request.body)})


@controller(url="api/drafts/execution", login_required=False)
def run_draft(request):
    return respond(request, {"POST": lambda c: api.run_draft(c, request.body)}, ok=201)


@controller(url="api/data", login_required=False)
def data(request):
    return respond(request, {"GET": lambda c: api.data(c, request.GET.get("owner"))})


@controller(url="api/data/usage", login_required=False)
def data_usage(request):
    return respond(request, {"GET": api.usage})


@controller(url="api/data/{namespace}/{name}/{version}", login_required=False)
def datum(request, namespace, name, version):
    return respond(request, {"GET": lambda c: api.datum(c, namespace, name, version),
                             "DELETE": lambda c: api.delete_data(c, namespace, name, version)})


@controller(url="api/data/{namespace}/{name}/{version}/file", login_required=False)
def datum_file(request, namespace, name, version):
    """A link the page opens: a redirect to the file's presigned address, found as the user (/ogc's file route,
    asked without a token, finds public data only). The address expires, so the redirect is never cached."""
    path = request.GET.get("path")
    response = respond(request, {"GET": lambda c: api.file_location(c, namespace, name, version, path)})
    if response.status_code != 200:
        return response
    redirect = HttpResponseRedirect(json.loads(response.content)["location"])
    redirect["Cache-Control"] = "no-store"
    return redirect


@controller(url="api/uploads", login_required=False)
def uploads(request):
    """A new upload and its write keys (the user's, for the page to write with): never cached."""
    response = respond(request, {"POST": api.start_upload}, ok=201)
    response["Cache-Control"] = "no-store"
    return response


@controller(url="api/uploads/{upload_id}/publish", login_required=False)
def upload_publish(request, upload_id):
    return respond(request, {"POST": lambda c: api.publish_upload(c, upload_id, request.body)}, ok=201)


@controller(url="api/jobs", login_required=False)
def jobs(request):
    return respond(request, {"GET": api.jobs})


@controller(url="api/jobs/{job_id}", login_required=False)
def job(request, job_id):
    return respond(request, {"GET": lambda c: api.job(c, job_id), "DELETE": lambda c: api.dismiss(c, job_id)})


@controller(url="api/jobs/{job_id}/steps", login_required=False)
def job_steps(request, job_id):
    """A job's step statuses and the values it ran with: never cached."""
    response = respond(request, {"GET": lambda c: api.steps(c, job_id)})
    response["Cache-Control"] = "no-store"
    return response


@controller(url="api/jobs/{job_id}/steps/{step}/log", login_required=False)
def job_step_log(request, job_id, step):
    """The end of a step's log, as /ogc gives it: never cached (it holds whatever the tool printed)."""
    response = respond(request, {"GET": lambda c: api.step_log(c, job_id, step, request.GET.get("tail"))})
    response["Cache-Control"] = "no-store"
    return response


@controller(url="api/jobs/{job_id}/resume", login_required=False)
def job_resume(request, job_id):
    return respond(request, {"POST": lambda c: api.resume(c, job_id)})


@controller(url="api/jobs/{job_id}/outputs/{step}/{output}/publish", login_required=False)
def job_output_publish(request, job_id, step, output):
    return respond(request, {"POST": lambda c: api.publish_output(c, job_id, step, output, request.body)}, ok=201)


@controller(url="api/jobs/{job_id}/outputs/{step}/{output}/config", login_required=False)
def job_output_config(request, job_id, step, output):
    return respond(request, {"POST": lambda c: api.save_output_as_config(c, job_id, step, output, request.body)},
                   ok=201)


@controller(url="api/jobs/{job_id}/outputs/{step}/{output}", login_required=False)
def job_output(request, job_id, step, output):
    return respond(request, {"DELETE": lambda c: api.delete_output(c, job_id, step, output)})


@controller(url="api/jobs/{job_id}/results", login_required=False)
def job_results(request, job_id):
    return respond(request, {"GET": lambda c: api.results(c, job_id)})
