"""What a failed Keycloak refresh means: log in again (Unauthorized) or try again later (Unavailable)."""
import pytest
import requests
from social_core import exceptions as social_errors
from social_core.exceptions import AuthException

from hydrowf.service import Unauthorized, Unavailable
import base64
import json

from tethysapp.hydrowf_studio.tokens import may_add_tools, namespaces, page_namespaces, refreshed


class Social:
    """A social-auth row: get_access_token answers `access` or raises `error`."""

    def __init__(self, access="access-1", error=None):
        self.access, self.error, self.strategies = access, error, []

    def get_access_token(self, strategy):
        self.strategies.append(strategy)
        if self.error:
            raise self.error
        return self.access


def http_error(status):
    response = requests.Response()
    response.status_code = status
    return requests.HTTPError(f"{status} from keycloak", response=response)


def test_a_token_is_refreshed_with_the_portals_strategy():
    social = Social()
    assert refreshed(social, lambda: "strategy") == "access-1"
    assert social.strategies == ["strategy"]


def version_errors():
    """The errors only one social-auth-core version raises: 5.x's AuthConnectionError, 7.x's coded
    AuthProviderError."""
    if hasattr(social_errors, "AuthConnectionError"):
        yield social_errors.AuthConnectionError(None, "keycloak unreachable"), Unavailable
    if hasattr(social_errors, "AuthProviderError"):
        for code in ("connection_failed", "timeout", "tls_error", "unavailable", "rate_limited"):
            yield social_errors.AuthProviderError(None, code=code), Unavailable
        yield social_errors.AuthProviderError(None, code="http_error", status_code=400), Unauthorized


@pytest.mark.parametrize("error, expected", [
    (http_error(400), Unauthorized),                         # invalid_grant: the refresh token is over
    (http_error(401), Unauthorized),
    (http_error(500), Unavailable),                          # Keycloak's trouble, not the user's login
    (http_error(503), Unavailable),
    (requests.HTTPError("no response"), Unauthorized),
    (requests.ConnectionError("refused"), Unavailable),
    (requests.ReadTimeout("slow"), Unavailable),
    (AuthException(None, "denied"), Unauthorized),
    *version_errors(),
])
def test_a_failed_refresh_says_whether_to_log_in_again_or_wait(error, expected):
    with pytest.raises(expected) as err:
        refreshed(Social(error=error), lambda: None)
    assert err.value.__cause__ is None                       # nothing from the refresh rides along


@pytest.mark.parametrize("access", ["", None])
def test_no_token_means_logging_in_again(access):
    with pytest.raises(Unauthorized):
        refreshed(Social(access=access), lambda: None)


def jwt(claims) -> str:
    """An unsigned access token carrying `claims` (namespaces() reads them unverified)."""
    part = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
    return f"header.{part}.signature"


@pytest.mark.parametrize("claims, expected", [
    ({"preferred_username": "Alice", "groups": ["studio-a", "/nested/team", "tool-authors"]},
     ["alice", "studio-a", "hydrowf"]),                                        # own, top-level groups, the platform
    ({"preferred_username": "studio-a", "groups": ["/tool-authors", "/usu-hydrology", "/usu-hydrology/lab"]},
     ["studio-a", "usu-hydrology", "hydrowf"]),                                # Keycloak's full group paths
    ({"preferred_username": "bob", "groups": ["hydrowf", "users", "team"]}, ["bob", "team"]),   # the registry refuses
    ({"preferred_username": "alice@example.org", "groups": ["studio-a"]}, ["studio-a"]),   # an e-mail is no namespace
    ({"preferred_username": "users"}, []),                                     # reserved
    ({"preferred_username": "hydrowf"}, []),                                   # the platform's, by group only
    ({"preferred_username": "bob", "groups": "not-a-list"}, ["bob"]),
    ({}, []),
])
def test_namespaces_are_read_from_the_token_as_the_registry_reads_them(claims, expected):
    assert namespaces(jwt(claims)) == expected


@pytest.mark.parametrize("token, may", [
    (jwt({"groups": ["/tool-authors"]}), True), (jwt({"groups": ["tool-authors"]}), True),
    (jwt({"groups": ["/other/tool-authors", "hydrowf"]}), False), (jwt({}), False), ("no-dots", False), (None, False),
])
def test_only_the_tool_authors_group_may_add_tools(token, may):
    assert may_add_tools(token) is may


@pytest.mark.parametrize("token", ["", "no-dots", "a.!!!.c", jwt(["a", "list"]), None])
def test_a_token_that_cant_be_read_gives_no_namespaces(token):
    assert namespaces(token) == []


def test_the_page_gets_the_namespaces_of_the_users_token():
    assert page_namespaces(lambda: jwt({"preferred_username": "studio-a"})) == ["studio-a"]


@pytest.mark.parametrize("error", [Unauthorized("log in again"), Unavailable("keycloak is down")])
def test_the_page_opens_with_no_namespaces_when_the_login_cant_be_read(error):
    def token():
        raise error
    assert page_namespaces(token) == []
