"""The :class:`Datafor` and :class:`AsyncDatafor` clients."""

from __future__ import annotations

import asyncio
import builtins
import os
import time
import urllib.parse
from collections.abc import Mapping
from datetime import datetime
from types import TracebackType
from typing import Any, Literal, overload

from ._exceptions import APITimeoutError, DataforError, RunFailedError
from ._generated import AsyncScriptMethods, ScriptMethods, ScriptName
from ._transport import DEFAULT_BASE_URL, DEFAULT_MAX_RETRIES, DEFAULT_TIMEOUT, Transport
from ._types import RunAccepted, RunResult, RunStatus, ScriptDefinition

__all__ = ["Datafor", "AsyncDatafor"]

API_KEYS_URL = "https://app.datafor.dev/api-keys"


class Datafor(ScriptMethods):
    """Client for the datafor.dev API.

    Args:
        api_key: Your API key (``sk_...``). Defaults to the ``DATAFOR_API_KEY``
            environment variable. Create one at https://app.datafor.dev/api-keys.
        base_url: API root. Defaults to ``DATAFOR_BASE_URL`` or https://api.datafor.dev.
        timeout: Seconds to wait for the connection and for each read of a
            response. A synchronous run holds the request open until the
            scraper finishes, so keep this above the longest run you expect.
        max_retries: How many times to retry a failed request. ``POST /v1/run``
            is only retried when that cannot charge you twice; see the README.

    Every scraper has a typed method (``client.google_serp(query=...)``).
    ``client.run(name, params)`` runs any script by name, including scripts
    added to the API after this version of the package.
    """

    scripts: Scripts
    """List scripts and read their parameters and costs."""
    runs: Runs
    """Check and wait for runs."""

    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str | None = None,
        timeout: float = DEFAULT_TIMEOUT,
        max_retries: int = DEFAULT_MAX_RETRIES,
    ) -> None:
        self._transport = _make_transport(api_key, base_url, timeout, max_retries)
        self.scripts = Scripts(self)
        self.runs = Runs(self)

    @property
    def base_url(self) -> str:
        return self._transport.base_url

    @property
    def timeout(self) -> float:
        return self._transport.timeout

    @property
    def max_retries(self) -> int:
        return self._transport.max_retries

    @overload
    def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: Literal[False] = False,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunResult: ...

    @overload
    def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: Literal[True],
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunAccepted: ...

    @overload
    def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: bool,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunResult | RunAccepted: ...

    def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: bool = False,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunResult | RunAccepted:
        """Run a script by name: ``POST /v1/run``.

        Args:
            script_name: Script to run, e.g. ``"google_serp"``. Any name the API
                knows works, even one this package has no typed method for yet.
            params: The script's parameters, sent as given.
            run_async: Return at once with a ``correlation_id`` (HTTP 202)
                instead of waiting for the result. Then call ``client.runs.wait()``.
            timeout: Seconds to wait for the response. Defaults to the client's.
            max_retries: Retries for this call. Defaults to the client's.

        Returns:
            The full run (:class:`RunResult`); ``result`` holds the data. With
            ``run_async=True``, a :class:`RunAccepted`.
        """
        result: RunResult | RunAccepted = self.post(
            "/v1/run",
            _run_body(script_name, params, run_async),
            timeout=timeout,
            max_retries=max_retries,
        )
        return result

    def get(
        self,
        path: str,
        *,
        query: Mapping[str, str] | None = None,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> Any:
        """Send an authenticated GET to any API path and return the decoded JSON."""
        return self._transport.request("GET", path, query=query, timeout=timeout, max_retries=max_retries)

    def post(
        self,
        path: str,
        body: Any = None,
        *,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> Any:
        """Send an authenticated JSON POST to any API path and return the decoded JSON.

        POST requests follow the no-double-charge retry rules described in the README.
        """
        return self._transport.request("POST", path, body=body, timeout=timeout, max_retries=max_retries)

    def _run_script(
        self,
        script_name: str,
        params: dict[str, object],
        *,
        timeout: float | None,
        max_retries: int | None,
    ) -> RunResult:
        return self.run(script_name, params, timeout=timeout, max_retries=max_retries)

    def close(self) -> None:
        """Release resources. Requests open and close their own connection, so this is a no-op."""

    def __enter__(self) -> Datafor:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()

    def __repr__(self) -> str:
        return f"Datafor(base_url={self.base_url!r})"


class AsyncDatafor(AsyncScriptMethods):
    """Async client for the datafor.dev API. Same methods as :class:`Datafor`, awaited.

    Requests run in a worker thread (``asyncio.to_thread``), so the event loop
    stays free while a scraper works. ``runs.wait`` sleeps with ``asyncio.sleep``.

    Args:
        api_key: Your API key (``sk_...``). Defaults to the ``DATAFOR_API_KEY``
            environment variable. Create one at https://app.datafor.dev/api-keys.
        base_url: API root. Defaults to ``DATAFOR_BASE_URL`` or https://api.datafor.dev.
        timeout: Seconds to wait for the connection and for each read of a response.
        max_retries: How many times to retry a failed request.
    """

    scripts: AsyncScripts
    """List scripts and read their parameters and costs."""
    runs: AsyncRuns
    """Check and wait for runs."""

    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str | None = None,
        timeout: float = DEFAULT_TIMEOUT,
        max_retries: int = DEFAULT_MAX_RETRIES,
    ) -> None:
        self._transport = _make_transport(api_key, base_url, timeout, max_retries)
        self.scripts = AsyncScripts(self)
        self.runs = AsyncRuns(self)

    @property
    def base_url(self) -> str:
        return self._transport.base_url

    @property
    def timeout(self) -> float:
        return self._transport.timeout

    @property
    def max_retries(self) -> int:
        return self._transport.max_retries

    @overload
    async def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: Literal[False] = False,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunResult: ...

    @overload
    async def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: Literal[True],
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunAccepted: ...

    @overload
    async def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: bool,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunResult | RunAccepted: ...

    async def run(
        self,
        script_name: ScriptName | str,
        params: Mapping[str, object] | None = None,
        *,
        run_async: bool = False,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunResult | RunAccepted:
        """Run a script by name: ``POST /v1/run``. See :meth:`Datafor.run`."""
        result: RunResult | RunAccepted = await self.post(
            "/v1/run",
            _run_body(script_name, params, run_async),
            timeout=timeout,
            max_retries=max_retries,
        )
        return result

    async def get(
        self,
        path: str,
        *,
        query: Mapping[str, str] | None = None,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> Any:
        """Send an authenticated GET to any API path and return the decoded JSON."""
        return await asyncio.to_thread(
            self._transport.request, "GET", path, query=query, timeout=timeout, max_retries=max_retries
        )

    async def post(
        self,
        path: str,
        body: Any = None,
        *,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> Any:
        """Send an authenticated JSON POST to any API path and return the decoded JSON."""
        return await asyncio.to_thread(
            self._transport.request, "POST", path, body=body, timeout=timeout, max_retries=max_retries
        )

    async def _run_script(
        self,
        script_name: str,
        params: dict[str, object],
        *,
        timeout: float | None,
        max_retries: int | None,
    ) -> RunResult:
        return await self.run(script_name, params, timeout=timeout, max_retries=max_retries)

    async def close(self) -> None:
        """Release resources. Requests open and close their own connection, so this is a no-op."""

    async def __aenter__(self) -> AsyncDatafor:
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        await self.close()

    def __repr__(self) -> str:
        return f"AsyncDatafor(base_url={self.base_url!r})"


class Scripts:
    """``client.scripts``: the scripts the API offers."""

    def __init__(self, client: Datafor) -> None:
        self._client = client

    def list(self, *, timeout: float | None = None, max_retries: int | None = None) -> builtins.list[ScriptDefinition]:
        """Every script with its parameters and credit cost: ``GET /v1/scripts``."""
        data = self._client.get("/v1/scripts", timeout=timeout, max_retries=max_retries)
        return _items(data)

    def retrieve(
        self,
        name: ScriptName | str,
        *,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> ScriptDefinition:
        """One script with its parameters and credit cost: ``GET /v1/scripts/{name}``.

        Raises:
            NotFoundError: No script has that name.
        """
        data = self._client.get(_script_path(name), timeout=timeout, max_retries=max_retries)
        return _script(data)


class AsyncScripts:
    """``client.scripts`` on :class:`AsyncDatafor`."""

    def __init__(self, client: AsyncDatafor) -> None:
        self._client = client

    async def list(
        self, *, timeout: float | None = None, max_retries: int | None = None
    ) -> builtins.list[ScriptDefinition]:
        """Every script with its parameters and credit cost: ``GET /v1/scripts``."""
        data = await self._client.get("/v1/scripts", timeout=timeout, max_retries=max_retries)
        return _items(data)

    async def retrieve(
        self,
        name: ScriptName | str,
        *,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> ScriptDefinition:
        """One script with its parameters and credit cost: ``GET /v1/scripts/{name}``."""
        data = await self._client.get(_script_path(name), timeout=timeout, max_retries=max_retries)
        return _script(data)


class Runs:
    """``client.runs``: status and results of runs."""

    def __init__(self, client: Datafor) -> None:
        self._client = client

    def retrieve(
        self,
        correlation_id: str,
        *,
        logs: bool = True,
        since: str | datetime | None = None,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunStatus:
        """Status of a run, with its result once completed: ``GET /v1/runs/{correlation_id}``.

        Args:
            correlation_id: The ``correlation_id`` of the run.
            logs: Include the run's log lines. Pass False for a smaller response.
            since: Only log lines after this time (ISO 8601 string or datetime).
            timeout: Seconds to wait for the response. Defaults to the client's.
            max_retries: Retries for this call. Defaults to the client's.

        Raises:
            NotFoundError: No run with that ID belongs to your account.
        """
        status: RunStatus = self._client.get(
            _run_path(correlation_id),
            query=_run_query(logs, since),
            timeout=timeout,
            max_retries=max_retries,
        )
        return status

    def wait(
        self,
        correlation_id: str,
        *,
        poll_interval: float = 2.0,
        timeout: float | None = 600.0,
        max_retries: int | None = None,
    ) -> RunStatus:
        """Poll a run until it completes and return its final status (with ``result``).

        Args:
            correlation_id: The ``correlation_id`` from ``run(..., run_async=True)``.
            poll_interval: Seconds between checks.
            timeout: Seconds to wait in total, or None to wait without a limit.
            max_retries: Retries for each check. Defaults to the client's.

        Raises:
            RunFailedError: The run failed; ``error_message`` says why.
            APITimeoutError: The run did not finish within ``timeout`` seconds.
                It keeps running on the server; call ``wait`` again to keep waiting.
        """
        _check_wait_args(poll_interval, timeout)
        deadline = None if timeout is None else time.monotonic() + timeout
        while True:
            run = self.retrieve(
                correlation_id,
                logs=False,
                timeout=_poll_timeout(self._client.timeout, deadline),
                max_retries=max_retries,
            )
            if _finished(run):
                return run
            delay = _next_delay(poll_interval, deadline)
            if delay is None:
                raise _wait_timeout(correlation_id, run, timeout)
            time.sleep(delay)


class AsyncRuns:
    """``client.runs`` on :class:`AsyncDatafor`."""

    def __init__(self, client: AsyncDatafor) -> None:
        self._client = client

    async def retrieve(
        self,
        correlation_id: str,
        *,
        logs: bool = True,
        since: str | datetime | None = None,
        timeout: float | None = None,
        max_retries: int | None = None,
    ) -> RunStatus:
        """Status of a run, with its result once completed. See :meth:`Runs.retrieve`."""
        status: RunStatus = await self._client.get(
            _run_path(correlation_id),
            query=_run_query(logs, since),
            timeout=timeout,
            max_retries=max_retries,
        )
        return status

    async def wait(
        self,
        correlation_id: str,
        *,
        poll_interval: float = 2.0,
        timeout: float | None = 600.0,
        max_retries: int | None = None,
    ) -> RunStatus:
        """Poll a run until it completes, sleeping with ``asyncio.sleep``. See :meth:`Runs.wait`."""
        _check_wait_args(poll_interval, timeout)
        deadline = None if timeout is None else time.monotonic() + timeout
        while True:
            run = await self.retrieve(
                correlation_id,
                logs=False,
                timeout=_poll_timeout(self._client.timeout, deadline),
                max_retries=max_retries,
            )
            if _finished(run):
                return run
            delay = _next_delay(poll_interval, deadline)
            if delay is None:
                raise _wait_timeout(correlation_id, run, timeout)
            await asyncio.sleep(delay)


def _make_transport(api_key: str | None, base_url: str | None, timeout: float, max_retries: int) -> Transport:
    key = (api_key if api_key is not None else os.environ.get("DATAFOR_API_KEY", "")).strip()
    if not key:
        raise DataforError(
            "No datafor.dev API key. Pass Datafor(api_key='sk_...') or set the DATAFOR_API_KEY "
            f"environment variable. Create a key at {API_KEYS_URL}"
        )
    url = (base_url if base_url is not None else os.environ.get("DATAFOR_BASE_URL") or DEFAULT_BASE_URL).strip()
    url = url.rstrip("/")
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError(f"base_url must be an http:// or https:// URL, got {url!r}")
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or timeout <= 0:
        raise ValueError("timeout must be a positive number of seconds")
    if isinstance(max_retries, bool) or not isinstance(max_retries, int) or max_retries < 0:
        raise ValueError("max_retries must be an integer of 0 or more")
    return Transport(api_key=key, base_url=url, timeout=float(timeout), max_retries=max_retries)


def _run_body(script_name: str, params: Mapping[str, object] | None, run_async: bool) -> dict[str, Any]:
    body: dict[str, Any] = {"script_name": script_name, "params": dict(params) if params is not None else {}}
    if run_async:
        body["async"] = True
    return body


def _script_path(name: str) -> str:
    return "/v1/scripts/" + urllib.parse.quote(name, safe="")


def _run_path(correlation_id: str) -> str:
    return "/v1/runs/" + urllib.parse.quote(correlation_id, safe="")


def _run_query(logs: bool, since: str | datetime | None) -> dict[str, str]:
    query: dict[str, str] = {}
    if not logs:
        query["logs"] = "false"
    if since is not None:
        query["since"] = since.isoformat() if isinstance(since, datetime) else since
    return query


def _items(data: Any) -> list[ScriptDefinition]:
    items = data.get("items") if isinstance(data, Mapping) else None
    return list(items) if isinstance(items, builtins.list) else []


def _script(data: Any) -> ScriptDefinition:
    if isinstance(data, Mapping) and isinstance(data.get("script"), Mapping):
        script: ScriptDefinition = data["script"]
        return script
    raise DataforError(f"Unexpected response from GET /v1/scripts/{{name}}: {data!r}")


def _finished(run: RunStatus) -> bool:
    """True once completed; raises RunFailedError if failed; False otherwise (pending,
    running, or a status this version does not know yet)."""
    status = run.get("status") if isinstance(run, Mapping) else None
    if status == "completed":
        return True
    if status == "failed":
        raise RunFailedError(run)
    return False


def _check_wait_args(poll_interval: float, timeout: float | None) -> None:
    if poll_interval <= 0:
        raise ValueError("poll_interval must be a positive number of seconds")
    if timeout is not None and timeout <= 0:
        raise ValueError("timeout must be a positive number of seconds, or None")


def _poll_timeout(client_timeout: float, deadline: float | None) -> float:
    if deadline is None:
        return client_timeout
    return min(client_timeout, max(deadline - time.monotonic(), 1.0))


def _next_delay(poll_interval: float, deadline: float | None) -> float | None:
    if deadline is None:
        return poll_interval
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return None
    return min(poll_interval, remaining)


def _wait_timeout(correlation_id: str, run: RunStatus, timeout: float | None) -> APITimeoutError:
    status = run.get("status", "unknown") if isinstance(run, Mapping) else "unknown"
    return APITimeoutError(
        f"Run {correlation_id} is still {status} after {timeout:g}s. It keeps running on the "
        f"server: call client.runs.wait({correlation_id!r}) again or client.runs.retrieve() later.",
        timeout=timeout,
        correlation_id=correlation_id,
    )
