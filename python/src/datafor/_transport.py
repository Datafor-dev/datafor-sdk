"""HTTP transport: one blocking ``urllib`` request at a time, with retries.

Retry rules
-----------
GET (and any method other than POST) is retried on connection errors, client
timeouts, 408, 409, 429 and every 5xx.

POST (``/v1/run`` starts a paid run) is retried only when a retry cannot charge
you twice:

* 408, 409 and 429: the API did not start the run;
* a 5xx whose body says ``"refunded": true``: the run failed and was refunded;
* a connection error raised before the request was sent (DNS failure, refused
  connection, TLS failure, connect timeout).

POST is never retried after a client-side read timeout or a connection that
dropped after the request went out: the run may still be running and charging
on the server. Check it with ``client.runs.retrieve(correlation_id)``, or use
``run_async=True`` with ``client.runs.wait()`` for long runs.

Backoff is exponential with jitter (about 0.5s, 1s, 2s, ... capped at 8s). A
``Retry-After`` header (seconds or HTTP date) is honoured up to 60 seconds;
a longer one stops the retries and the error is raised.
"""

from __future__ import annotations

import http.client
import json
import random
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Mapping
from typing import Any

from ._exceptions import APIConnectionError, APIError, APITimeoutError, make_api_error, parse_retry_after
from ._version import __version__

DEFAULT_BASE_URL = "https://api.datafor.dev"
DEFAULT_TIMEOUT = 300.0
DEFAULT_MAX_RETRIES = 2
INITIAL_RETRY_DELAY = 0.5
MAX_RETRY_DELAY = 8.0
MAX_RETRY_AFTER = 60.0
USER_AGENT = f"datafor-python/{__version__}"

_RETRYABLE_STATUSES = frozenset({408, 409, 429})


def _sleep(seconds: float) -> None:
    """Sleep between retries. A module-level hook so tests can replace it."""
    time.sleep(seconds)


class _NotSent(Exception):
    """The request failed before it was fully sent: safe to retry any method."""


class _ReadTimeout(Exception):
    """The request was sent but no response arrived in time."""


class _ResponseLost(Exception):
    """The request was sent but the connection failed before a full response."""


class Transport:
    """Sends authenticated JSON requests with retries. Thread-safe."""

    def __init__(self, *, api_key: str, base_url: str, timeout: float, max_retries: int) -> None:
        self.api_key = api_key
        self.base_url = base_url
        self.timeout = timeout
        self.max_retries = max_retries
        self._opener = urllib.request.build_opener()

    def request(
        self,
        method: str,
        path: str,
        *,
        body: Any = None,
        query: Mapping[str, str] | None = None,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> Any:
        """Send a request and return the decoded JSON body, or raise a DataforError."""
        method = method.upper()
        url = self._build_url(path, query)
        data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers = {
            "x-api-key": self.api_key,
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"
        timeout = self.timeout if timeout is None else timeout
        retries = self.max_retries if max_retries is None else max_retries
        if timeout <= 0:
            raise ValueError("timeout must be a positive number of seconds")
        if retries < 0:
            raise ValueError("max_retries must be 0 or more")
        repeatable = method != "POST"

        attempt = 0
        while True:
            can_retry = attempt < retries
            try:
                status, resp_headers, raw = self._send(method, url, data, headers, timeout)
            except _NotSent as exc:
                if can_retry and not isinstance(exc.__cause__, ssl.SSLCertVerificationError):
                    _sleep(backoff_delay(attempt))
                    attempt += 1
                    continue
                raise _connection_error(exc.__cause__, url, timeout, sent=False) from exc.__cause__
            except (_ReadTimeout, _ResponseLost) as exc:
                if repeatable and can_retry:
                    _sleep(backoff_delay(attempt))
                    attempt += 1
                    continue
                raise _connection_error(exc.__cause__, url, timeout, sent=True) from exc.__cause__

            if 200 <= status < 300:
                return _decode_success(status, raw, resp_headers)

            parsed = _decode_error_body(raw)
            error = make_api_error(status, parsed, resp_headers)
            if can_retry and _should_retry(status, error, repeatable):
                delay = retry_delay(attempt, error.headers.get("retry-after"))
                if delay is not None:
                    _sleep(delay)
                    attempt += 1
                    continue
            raise error

    def _build_url(self, path: str, query: Mapping[str, str] | None) -> str:
        if "://" in path:
            raise ValueError(f"Pass a path such as '/v1/scripts', not a full URL: {path!r}")
        if not path.startswith("/"):
            path = "/" + path
        url = self.base_url + path
        if query:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(query)
        return url

    def _send(
        self,
        method: str,
        url: str,
        data: bytes | None,
        headers: Mapping[str, str],
        timeout: float,
    ) -> tuple[int, dict[str, str], bytes]:
        request = urllib.request.Request(url, data=data, headers=dict(headers), method=method)
        try:
            response = self._opener.open(request, timeout=timeout)
        except urllib.error.HTTPError as exc:
            # A response arrived with a non-2xx status.
            try:
                raw = exc.read()
            except (OSError, http.client.HTTPException):
                raw = b""
            finally:
                exc.close()
            return exc.code, _header_dict(exc.headers), raw
        except urllib.error.URLError as exc:
            # urllib wraps errors raised while connecting and sending the request
            # in URLError; errors while waiting for the response are not wrapped.
            reason = exc.reason if isinstance(exc.reason, BaseException) else exc
            raise _NotSent() from reason
        except TimeoutError as exc:
            raise _ReadTimeout() from exc
        except (OSError, http.client.HTTPException) as exc:
            raise _ResponseLost() from exc

        with response:
            try:
                raw = response.read()
            except TimeoutError as exc:
                raise _ReadTimeout() from exc
            except (OSError, http.client.HTTPException) as exc:
                raise _ResponseLost() from exc
            return response.status, _header_dict(response.headers), raw


def _should_retry(status: int, error: APIError, repeatable: bool) -> bool:
    if status in _RETRYABLE_STATUSES:
        return True
    if status >= 500:
        return repeatable or error.refunded
    return False


def backoff_delay(retries_done: int) -> float:
    """Exponential backoff with jitter: about 0.5s, 1s, 2s, 4s, then 8s at most."""
    delay = min(INITIAL_RETRY_DELAY * 2.0**retries_done, MAX_RETRY_DELAY)
    return delay * (1 - 0.25 * random.random())


def retry_delay(retries_done: int, retry_after: str | None) -> float | None:
    """Seconds to wait before the next retry, or None to stop retrying."""
    seconds = parse_retry_after(retry_after)
    if seconds is None:
        return backoff_delay(retries_done)
    if seconds > MAX_RETRY_AFTER:
        return None
    return seconds


def _decode_success(status: int, raw: bytes, headers: Mapping[str, str]) -> Any:
    if not raw.strip():
        return None
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        text = raw.decode("utf-8", errors="replace")
        raise APIError(
            "The API returned a response that is not valid JSON",
            status_code=status,
            body=text,
            headers=headers,
        ) from None


def _decode_error_body(raw: bytes) -> Any:
    text = raw.decode("utf-8", errors="replace")
    if not text.strip():
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return text


def _header_dict(headers: Any) -> dict[str, str]:
    if headers is None:
        return {}
    return {str(k).lower(): str(v) for k, v in headers.items()}


def _connection_error(
    cause: BaseException | None,
    url: str,
    timeout: float,
    *,
    sent: bool,
) -> APIConnectionError | APITimeoutError:
    target = urllib.parse.urlsplit(url)
    where = f"{target.scheme}://{target.netloc}{target.path}"
    if isinstance(cause, TimeoutError):
        if sent:
            return APITimeoutError(
                f"No response from {where} within {timeout:g}s. The run may still be going on "
                "the server; check it with client.runs.retrieve(correlation_id) before running "
                "it again, or pass run_async=True and use client.runs.wait().",
                timeout=timeout,
            )
        return APITimeoutError(f"Timed out connecting to {where} after {timeout:g}s", timeout=timeout)
    if isinstance(cause, ssl.SSLCertVerificationError):
        return APIConnectionError(f"TLS certificate check failed for {where}: {cause}")
    detail = f"{type(cause).__name__}: {cause}" if cause is not None else "unknown error"
    if sent:
        return APIConnectionError(f"Connection to {where} dropped before a response arrived ({detail})")
    return APIConnectionError(f"Could not connect to {where} ({detail})")
