"""The studio's JSON API without Tethys: what each failure becomes for the browser, and the bodies it takes."""
import json
from contextlib import contextmanager

import pytest

from hydrowf.registry import ENTRY
from hydrowf.service import OutcomeUnknown, Refused, ServiceError, Unauthorized, Unavailable
from hydrowf_core.models.entries import DataType

from tethysapp.hydrowf_studio import api

TEXT = DataType.model_validate({"kind": "datatype", "id": "me/text", "version": "1.0.0", "title": "A text file",
                                "storage": {"driver": "stac", "format": "other", "item_from": "manifest.json"}})


def failing(error):
    def call():
        raise error
    return call


@pytest.mark.parametrize("error, status, extra", [
    (api.BadRequest("the body isn't JSON"), 400, {}),
    (Unauthorized("your login has expired: log in again"), 401, {}),
    (Refused(409, "my-flow@0.1.0 exists"), 409, {}),
    (Refused(422, "steps.0.tool: no tool"), 422, {}),
    (Unavailable("/ogc can't answer right now (503)"), 503, {}),
    (OutcomeUnknown("/ogc failed (500): it may have done it anyway; check first"), 502, {"outcome": "unknown"}),
    (ServiceError("/ogc answered 200 with something that isn't JSON"), 502, {}),
])
def test_each_failure_becomes_a_status_and_its_message(error, status, extra):
    assert api.answer(failing(error)) == (status, {"error": str(error), **extra})


def test_a_success_is_its_result_with_the_given_status():
    assert api.answer(lambda: {"jobID": "j"}, ok=201) == (201, {"jobID": "j"})


def test_anything_else_is_left_to_the_portal():
    with pytest.raises(KeyError):                      # a bug: logged and a 500 by Django, never hidden
        api.answer(failing(KeyError("x")))


@pytest.mark.parametrize("raw", [b"", b"not json", b"\xff", b"[]", b'"x"', b'{"inputs": []}',
                                 b'{"inputs": {}, "x": 1}', b'{"inputs": {}, "keep": "run/out"}',
                                 b'{"inputs": {}, "keep": ["run"]}', b'{"inputs": {}, "keep": ["run/out/x"]}',
                                 b'{"inputs": {}, "keep": ["/out"]}', b'{"inputs": {}, "keep": [3]}',
                                 b'{"inputs": {}, "keep": [' + b", ".join([b'"s/o"'] * 65) + b']}'])
def test_an_execute_body_is_inputs_and_what_to_keep(raw):
    with pytest.raises(api.BadRequest):
        api.execute_body(raw)


def test_an_execute_body_gives_its_inputs_and_keep():
    assert api.execute_body(b'{"inputs": {"feature": "gage-01031510"}}') == ({"feature": "gage-01031510"}, [])
    assert api.execute_body(b'{"inputs": {}, "keep": ["to-cng/cng", "run/ngen_run"]}') == (
        {}, ["to-cng/cng", "run/ngen_run"])


@pytest.mark.parametrize("raw", [b"", b"[]", b'"x"', b"{"])
def test_an_output_to_publish_is_an_object(raw):
    with pytest.raises(api.BadRequest):
        api.publish_output(api.Clients(None, None), "j", "run", "out", raw)
    with pytest.raises(api.BadRequest):
        api.save_output_as_config(api.Clients(None, None), "j", "run", "out", raw)


@pytest.mark.parametrize("raw", [b"", b"[]", b"3", b"{"])
def test_an_entry_to_publish_is_an_object(raw):
    with pytest.raises(api.BadRequest):
        api.entry_body(raw)


@pytest.mark.parametrize("raw", [b"", b"[]", b"{", b'{"text": 3}', b'{"value": {}}'])
def test_config_text_is_sent_as_text(raw):
    with pytest.raises(api.BadRequest):
        api.config_text(api.Clients(None, None), raw)


def test_config_text_in_yaml_or_json_is_read_as_a_config_upload():
    yaml_text = b'{"text": "start: 2018-01-01\\nmodules: [cfe, lstm]\\nfast: yes"}'
    assert api.config_text(api.Clients(None, None), yaml_text) == {
        "value": {"start": "2018-01-01", "modules": ["cfe", "lstm"], "fast": "yes"}}   # dates and yes stay text
    assert api.config_text(api.Clients(None, None), b'{"text": "{\\"a\\": 1}"}') == {"value": {"a": 1}}


@pytest.mark.parametrize("text", ["- a list", "a: &x 1\nb: *x", "a: [1"])
def test_config_text_that_isnt_a_config_is_a_422_saying_why(text):
    status, body = api.answer(lambda: api.config_text(api.Clients(None, None), json.dumps({"text": text}).encode()))
    assert status == 422 and body["error"]


class Recorder:
    """Both clients in one: records each call, answers what the test set."""

    def __init__(self, **answers):
        self.calls, self.answers = [], answers

    def __getattr__(self, name):
        def call(*args):
            self.calls.append((name, *args))
            return self.answers.get(name)
        return call


def test_the_calls_reach_the_right_service():
    ogc, registry = Recorder(execute={"jobID": "j"}), Recorder(publish=TEXT)
    clients = api.Clients(ogc, registry)
    assert api.run(clients, "my-flow@0.1.0", b'{"inputs": {"a": 1}}') == {"jobID": "j"}
    api.run(clients, "my-flow@0.1.0", b'{"inputs": {}, "keep": ["to-cng/cng"]}')
    api.publish_output(clients, "j", "to-cng", "cng", b'{"id": "alice/my-run"}')
    api.save_output_as_config(clients, "j", "run-1", "realization", b'{"id": "alice/lstm"}')
    api.delete_output(clients, "j", "to-cng", "cng")
    api.data(clients, "me")
    api.data(clients, None)
    api.datum(clients, "alice", "my-run", "1.0.0")
    api.usage(clients)
    assert api.file_location(clients, "alice", "my-run", "1.0.0", "a.tif") == {"location": None}
    api.start_upload(clients)
    api.publish_upload(clients, "up1", b'{"id": "alice/region"}')
    api.delete_data(clients, "alice", "my-run", "1.0.0")
    assert api.publish(clients, b'{"id": "my-flow"}') == TEXT.model_dump(mode="json")      # the SDK's model, as JSON
    assert api.dismiss(clients, "j") == {"jobID": "j", "status": "dismissed"}
    api.resume(clients, "j")
    api.step_log(clients, "j", "sim", None)
    api.step_log(clients, "j", "sim", "50")
    api.entries(clients, "")
    assert api.withdraw(clients, "alice", "basin", "0.1.0") == {"withdrawn": "alice/basin@0.1.0"}
    assert ogc.calls == [("execute", "my-flow@0.1.0", {"a": 1}, []), ("execute", "my-flow@0.1.0", {}, ["to-cng/cng"]),
                         ("publish_output", "j", "to-cng", "cng", {"id": "alice/my-run"}),
                         ("save_output_as_config", "j", "run-1", "realization", {"id": "alice/lstm"}),
                         ("delete_output", "j", "to-cng", "cng"), ("data", True), ("data", False),
                         ("datum", "alice", "my-run", "1.0.0"), ("usage",),
                         ("file_location", "alice", "my-run", "1.0.0", "a.tif"), ("start_upload",),
                         ("publish_upload", "up1", {"id": "alice/region"}),
                         ("delete_data", "alice", "my-run", "1.0.0"),
                         ("dismiss", "j"), ("resume", "j"), ("step_log", "j", "sim", 200), ("step_log", "j", "sim", 50)]
    assert registry.calls == [("publish", {"id": "my-flow"}), ("entries", None), ("withdraw", "alice/basin", "0.1.0")]


@pytest.mark.parametrize("raw", [b"", b"[]", b'"x"'])
def test_an_upload_to_publish_is_an_object(raw):
    with pytest.raises(api.BadRequest):
        api.publish_upload(api.Clients(None, None), "up1", raw)


@pytest.mark.parametrize("tail", ["lots", "-5", "1.5", "²"])
def test_a_log_tail_is_a_number_of_lines(tail):
    with pytest.raises(api.BadRequest, match="tail"):
        api.step_log(api.Clients(None, None), "j", "sim", tail)


def test_a_file_is_named_by_path():
    with pytest.raises(api.BadRequest, match="path="):
        api.file_location(api.Clients(None, None), "alice", "my-run", "1.0.0", None)


def test_data_is_mine_or_everything_i_may_use_and_nothing_else():
    with pytest.raises(api.BadRequest, match="owner is me"):
        api.data(api.Clients(None, None), "bob")


# ---- respond: one api/ request

LOGIN = "/oauth2/login/keycloak/?next=/apps/hydrowf-studio/"


class Opened:
    """open_clients for respond: records whether the user's clients were opened."""

    def __init__(self):
        self.count = 0

    @contextmanager
    def __call__(self):
        self.count += 1
        yield "clients"


def test_a_method_the_route_doesnt_take_is_405_with_allow():
    opened = Opened()
    assert api.respond("PUT", {"GET": len, "DELETE": len}, True, opened, LOGIN) == (
        405, {"error": "use GET or DELETE"}, {"Allow": "GET, DELETE"})
    assert opened.count == 0


def test_a_user_who_isnt_logged_in_gets_401_with_the_login_url_and_nothing_is_called():
    opened = Opened()
    assert api.respond("GET", {"GET": len}, False, opened, LOGIN) == (
        401, {"error": "log in to use the studio", "login": LOGIN}, {})
    assert opened.count == 0


def test_a_login_that_is_over_gets_the_login_url_too():
    expired = failing(Unauthorized("your login has expired: log in again"))
    status, body, _ = api.respond("GET", {"GET": lambda c: expired()},
                                  True, Opened(), LOGIN)
    assert (status, body) == (401, {"error": "your login has expired: log in again", "login": LOGIN})


@pytest.mark.parametrize("method, status", [("POST", 201), ("GET", 200), ("DELETE", 200)])
def test_only_a_post_answers_with_the_routes_created_status(method, status):
    assert api.respond(method, {method: lambda c: {"got": c}}, True, Opened(), LOGIN, ok=201) == (
        status, {"got": "clients"}, {})


def test_an_entry_hydrowf_core_refuses_is_a_422_naming_each_problem():
    def refused():
        DataType.model_validate({"kind": "datatype", "id": "me/text", "version": "one"})

    status, body = api.answer(refused)
    assert status == 422 and "version" in body["error"] and "storage" in body["error"]


def test_an_entry_without_a_kind_is_a_422_that_says_so():
    status, body = api.answer(lambda: ENTRY.validate_python({"id": "me/x"}))      # no kind: pydantic's loc is ()
    assert status == 422 and body["error"].startswith("Unable to extract tag")
