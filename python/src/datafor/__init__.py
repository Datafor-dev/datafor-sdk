"""Official Python SDK for datafor.dev, a web data API for AI agents.

Quick start::

    from datafor import Datafor

    client = Datafor()  # reads DATAFOR_API_KEY
    serp = client.google_serp(query="running shoes", country="de")
    print(serp["result"])

Docs: https://datafor.dev/docs
"""

from . import _generated
from ._client import AsyncDatafor, Datafor
from ._exceptions import (
    APIConnectionError,
    APIError,
    APITimeoutError,
    AuthenticationError,
    BadRequestError,
    DataforError,
    GatewayTimeoutError,
    InsufficientCreditsError,
    InternalServerError,
    NotFoundError,
    RateLimitError,
    RunFailedError,
    SiteBlockedError,
)
from ._generated import *  # noqa: F403  (ScriptName, SCRIPT_NAMES and one TypedDict per script)
from ._types import RunAccepted, RunResult, RunStatus, ScriptDefinition, ScriptParam
from ._version import __version__

__all__ = [
    "__version__",
    "Datafor",
    "AsyncDatafor",
    "RunResult",
    "RunAccepted",
    "RunStatus",
    "ScriptDefinition",
    "ScriptParam",
    "DataforError",
    "APIError",
    "BadRequestError",
    "AuthenticationError",
    "InsufficientCreditsError",
    "NotFoundError",
    "RateLimitError",
    "InternalServerError",
    "SiteBlockedError",
    "GatewayTimeoutError",
    "APIConnectionError",
    "APITimeoutError",
    "RunFailedError",
]
__all__ += _generated.__all__
