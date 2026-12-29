"""The user's Keycloak access token, as the portal's social login stored it (social_django).

refreshed() decides what a failed refresh means; it needs no portal, so it's tested on its own. Two refreshes
at once with one refresh token (two api/ calls near expiry) are harmless while the realm doesn't rotate refresh
tokens ("Revoke Refresh Token" off); with rotation on, the second would log the user out.
"""
import base64
import json
import re

import requests
from hydrowf_core.models.entries import NAMESPACE, RESERVED_NAMESPACES
from hydrowf_core.auth import groups_from
from social_core import exceptions as social_errors
from social_core.exceptions import AuthException

from hydrowf.service import Unauthorized, Unavailable

try:  # Django's error reports leave these locals out of this module's frames: defence in depth, not a reason to
    # run a portal with DEBUG=True where real tokens flow (the SDK's own frames keep no token)
    from django.views.decorators.debug import sensitive_variables
except ImportError:                           # outside a portal (the tests): nothing to hide from
    def sensitive_variables(*names):
        return lambda function: function

PROVIDER = "keycloak"
PLATFORM_NAMESPACE, TOOL_AUTHORS = "hydrowf", "tool-authors"       # as the registry has them (store.py)
NAMESPACE_RULE = re.compile(NAMESPACE)
# Keycloak couldn't answer, whatever social-auth-core's version calls it: up to 5.x an AuthConnectionError
# (other request failures are raised as they are); from 7.x an AuthProviderError with one of these codes.
NOT_REACHED = tuple(c for c in [getattr(social_errors, "AuthConnectionError", None)] if c)
WAIT_CODES = {"connection_failed", "timeout", "tls_error", "unavailable", "rate_limited"}


def token_for(user):
    """A callable giving the user's access token, refreshed when it's about to expire (social_core)."""
    def token() -> str:
        from social_django.models import UserSocialAuth     # needs a configured portal: imported when asked
        from social_django.utils import load_strategy
        social = UserSocialAuth.objects.filter(user=user, provider=PROVIDER).order_by("-pk").first()
        if social is None:
            raise Unauthorized("log in with your CIROH account to use the studio")
        return refreshed(social, load_strategy)
    return token


@sensitive_variables("access")
def refreshed(social, load_strategy) -> str:
    """social.get_access_token(), its failures as the service errors: Unauthorized when the login is over
    (Keycloak refused the refresh), Unavailable when Keycloak couldn't answer (try again later)."""
    try:
        access = social.get_access_token(load_strategy())
    except requests.HTTPError as err:            # 4xx: Keycloak refused the refresh token, the session ended
        if err.response is not None and err.response.status_code >= 500:
            raise Unavailable("the login service can't answer right now") from None
        raise Unauthorized("your login has expired: log in again") from None
    except (*NOT_REACHED, requests.RequestException):            # Keycloak not reached (or timed out)
        raise Unavailable("the login service can't be reached") from None
    except AuthException as err:
        if getattr(err, "code", None) in WAIT_CODES:             # 7.x: Keycloak's trouble, not the login's
            raise Unavailable("the login service can't answer right now") from None
        raise Unauthorized("your login has expired: log in again") from None
    if not access:
        raise Unauthorized("your login has expired: log in again")
    return access


@sensitive_variables("access")
def claims_of(access: str) -> dict:
    """An access token's claims, unverified: the portal got the token from Keycloak's token endpoint itself, never
    from the browser. {} when it can't be read."""
    try:
        payload = access.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (AttributeError, IndexError, ValueError):
        return {}
    return claims if isinstance(claims, dict) else {}


@sensitive_variables("access")
def may_add_tools(access: str) -> bool:
    """Whether the user is a tool-author: the studio's own gate on reading images, which makes the portal call a
    host the user typed (the registry still checks every tool published)."""
    return TOOL_AUTHORS in groups_from(claims_of(access))


@sensitive_variables("access")
def namespaces(access: str) -> list[str]:
    """The namespaces the user may publish under, read from their access token's claims as the registry reads
    them (hydrowf-registry store.Publisher): their username when it can be a namespace, their top-level groups,
    and the platform's for tool-authors. A hint that prefills the page's id fields, never a permission (the
    registry checks every publish; may_add_tools is the image reader's gate). [] when the token can't be read."""
    claims = claims_of(access)
    if not claims:
        return []
    username = claims.get("preferred_username")
    name = username.lower() if isinstance(username, str) and username.isascii() else ""
    ok = NAMESPACE_RULE.fullmatch(name) and name not in RESERVED_NAMESPACES and name != PLATFORM_NAMESPACE
    own = [name] if ok else []
    groups = groups_from(claims)            # as the registry reads them: "/tool-authors" (full path) is tool-authors
    # the registry also accepts a "tool-authors/" namespace; offered as the platform's instead, which is what's meant
    refused = {*own, *RESERVED_NAMESPACES, PLATFORM_NAMESPACE, TOOL_AUTHORS}
    top = sorted(g for g in groups if "/" not in g and NAMESPACE_RULE.fullmatch(g) and g not in refused)
    return own + top + ([PLATFORM_NAMESPACE] if TOOL_AUTHORS in groups else [])


def page_namespaces(token) -> list[str]:
    """namespaces() of the token `token()` gives; [] when there is none to read (the login is over, or Keycloak
    can't answer): the page still opens, and its api/ calls say what's wrong."""
    try:
        return namespaces(token())
    except (Unauthorized, Unavailable):
        return []
