"""Errors raised by the datafor SDK.

Every error derives from :class:`DataforError`. Errors the API answered with an
HTTP status derive from :class:`APIError` and carry the parsed response body.
"""

from __future__ import annotations

import email.utils
import time
from collections.abc import Mapping
from typing import Any

__all__ = [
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


class DataforError(Exception):
    """Base class for every error raised by this package."""

    message: str

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message

    def __str__(self) -> str:
        return self.message


class APIError(DataforError):
    """The API answered with an error status (4xx or 5xx).

    Attributes:
        status_code: HTTP status code.
        code: The ``error`` field of the response body, e.g. ``"payment_required"``.
        message: Human-readable message from the response body.
        correlation_id: ID of the run, when the error belongs to one.
        transaction_id: ID of the credit charge, when one was made.
        refunded: True when the API says the run's credits were given back.
        body: The parsed JSON body, or the raw text when it was not JSON.
        headers: Response headers (lower-case names).
    """

    status_code: int
    code: str | None
    correlation_id: str | None
    transaction_id: str | None
    refunded: bool
    body: Any
    headers: dict[str, str]

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        body: Any = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        data: Mapping[str, Any] = body if isinstance(body, Mapping) else {}
        self.status_code = status_code
        self.body = body
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self.code = _as_str(data.get("error"))
        self.correlation_id = _as_str(data.get("correlation_id"))
        self.transaction_id = _as_str(data.get("transaction_id"))
        self.refunded = data.get("refunded") is True

    def __str__(self) -> str:
        head = f"{self.status_code} {self.code}" if self.code else str(self.status_code)
        text = f"{head}: {self.message}"
        if self.refunded:
            text += " (credits refunded)"
        if self.correlation_id:
            text += f" [correlation_id={self.correlation_id}]"
        return text


class BadRequestError(APIError):
    """400: the request body or a parameter is invalid (``bad_request``)."""


class AuthenticationError(APIError):
    """401: the API key is missing, wrong or revoked."""


class InsufficientCreditsError(APIError):
    """402: not enough credits for this run (``payment_required``). Nothing was charged.

    Attributes:
        balance: Your credit balance.
        cost_per_run: Credits this run needs (the most it can cost).
    """

    balance: float | None
    cost_per_run: float | None

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        body: Any = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(message, status_code=status_code, body=body, headers=headers)
        data: Mapping[str, Any] = body if isinstance(body, Mapping) else {}
        self.balance = _as_number(data.get("balance"))
        self.cost_per_run = _as_number(data.get("cost_per_run"))

    def __str__(self) -> str:
        text = super().__str__()
        if self.balance is not None and self.cost_per_run is not None:
            text += (
                f" Balance: {_fmt(self.balance)} credits, this run needs up to "
                f"{_fmt(self.cost_per_run)}. Add credits at https://app.datafor.dev/billing"
            )
        return text


class NotFoundError(APIError):
    """404: unknown script, run or route (``not_found``)."""


class RateLimitError(APIError):
    """429: too many requests.

    Attributes:
        retry_after: Seconds the API asked you to wait, from the Retry-After header.
    """

    retry_after: float | None

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        body: Any = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(message, status_code=status_code, body=body, headers=headers)
        self.retry_after = parse_retry_after(self.headers.get("retry-after"))


class InternalServerError(APIError):
    """500 (and other 5xx without a more specific class).

    ``worker_error`` responses carry ``refunded=True``: the run failed and its
    credits were given back.
    """


class SiteBlockedError(APIError):
    """502: the target site blocked the request (``site_blocked``). Credits are refunded."""


class GatewayTimeoutError(APIError):
    """504: the worker did not finish in time (``gateway_timeout``). Credits are refunded."""


class APIConnectionError(DataforError):
    """The request could not reach the API, or the connection dropped before a response."""


class APITimeoutError(DataforError):
    """A client-side timeout.

    Raised when the API did not answer within ``timeout`` seconds, or when
    ``runs.wait`` gave up waiting for a run. In both cases the run may still be
    going on the server: check it with ``client.runs.retrieve(correlation_id)``
    rather than starting it again.

    Attributes:
        timeout: The timeout in seconds that ran out.
        correlation_id: The run that was being waited for (``runs.wait`` only).
    """

    timeout: float | None
    correlation_id: str | None

    def __init__(
        self,
        message: str,
        *,
        timeout: float | None = None,
        correlation_id: str | None = None,
    ) -> None:
        super().__init__(message)
        self.timeout = timeout
        self.correlation_id = correlation_id


class RunFailedError(DataforError):
    """``runs.wait`` found the run in the ``failed`` state.

    Attributes:
        correlation_id: The run.
        script_name: The script that ran.
        error_message: Why it failed, as reported by the API.
        run: The full run status the API returned.
    """

    correlation_id: str | None
    script_name: str | None
    error_message: str | None
    run: Mapping[str, Any]

    def __init__(self, run: Mapping[str, Any]) -> None:
        self.run = run
        self.correlation_id = _as_str(run.get("correlation_id"))
        self.script_name = _as_str(run.get("script_name"))
        self.error_message = _as_str(run.get("error_message"))
        what = f"Run {self.correlation_id}" if self.correlation_id else "Run"
        if self.script_name:
            what += f" ({self.script_name})"
        super().__init__(f"{what} failed: {self.error_message or 'no error message'}")


_STATUS_CLASSES: dict[int, type[APIError]] = {
    400: BadRequestError,
    401: AuthenticationError,
    402: InsufficientCreditsError,
    404: NotFoundError,
    429: RateLimitError,
    500: InternalServerError,
    502: SiteBlockedError,
    504: GatewayTimeoutError,
}


def make_api_error(status_code: int, body: Any, headers: Mapping[str, str] | None = None) -> APIError:
    """Build the right :class:`APIError` subclass for an error response."""
    cls = _STATUS_CLASSES.get(status_code)
    if cls is None:
        cls = InternalServerError if status_code >= 500 else APIError
    return cls(_error_message(status_code, body), status_code=status_code, body=body, headers=headers)


def _error_message(status_code: int, body: Any) -> str:
    if isinstance(body, Mapping):
        for key in ("message", "error"):
            value = body.get(key)
            if isinstance(value, str) and value:
                return value
    if isinstance(body, str) and body.strip():
        text = " ".join(body.split())
        return text if len(text) <= 200 else text[:197] + "..."
    return f"HTTP {status_code}"


def parse_retry_after(value: str | None) -> float | None:
    """Parse a Retry-After header given in seconds or as an HTTP date."""
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    try:
        return max(float(value), 0.0)
    except ValueError:
        pass
    try:
        parsed = email.utils.parsedate_tz(value)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return None
    if parsed is None:
        return None
    return max(email.utils.mktime_tz(parsed) - time.time(), 0.0)


def _as_str(value: Any) -> str | None:
    return value if isinstance(value, str) else None


def _as_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value


def _fmt(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)
