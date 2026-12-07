from __future__ import annotations

import email.utils
import socket
import time

import pytest
from conftest import API_KEY, FakeAPI, run_result

from datafor import (
    APIConnectionError,
    APITimeoutError,
    BadRequestError,
    Datafor,
    GatewayTimeoutError,
    InternalServerError,
    RateLimitError,
    SiteBlockedError,
)
from datafor._transport import backoff_delay, retry_delay

RATE_LIMITED = {"error": "rate_limited", "message": "Slow down"}
REFUNDED_500 = {"error": "worker_error", "message": "boom", "correlation_id": "c", "refunded": True}
UNREFUNDED_500 = {"error": "internal_error", "message": "Internal server error"}


def closed_port_url() -> str:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return f"http://127.0.0.1:{port}"


# ------------------------------------------------------------------ Retry-After


def test_retries_429_and_honours_retry_after_seconds(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(429, RATE_LIMITED, headers={"Retry-After": "3"})
    api.reply(200, run_result())

    serp = client.google_serp(query="x")

    assert serp["result"] == {"ok": True}
    assert len(api.requests) == 2
    assert sleeps == [3.0]


def test_honours_retry_after_http_date(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    when = email.utils.formatdate(time.time() + 5, usegmt=True)
    api.reply(429, RATE_LIMITED, headers={"Retry-After": when})
    api.reply(200, {"items": []})

    client.scripts.list()

    assert len(sleeps) == 1
    assert 3.0 <= sleeps[0] <= 6.0


def test_gives_up_after_max_retries(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(429, RATE_LIMITED, headers={"Retry-After": "1"}, times=3)

    with pytest.raises(RateLimitError) as info:
        client.run("google_serp", {"query": "x"})

    assert info.value.retry_after == 1.0
    assert len(api.requests) == 3  # 1 try + 2 retries
    assert sleeps == [1.0, 1.0]


def test_long_retry_after_is_not_waited_out(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(429, RATE_LIMITED, headers={"Retry-After": "3600"})
    with pytest.raises(RateLimitError) as info:
        client.scripts.list()
    assert info.value.retry_after == 3600.0
    assert len(api.requests) == 1
    assert sleeps == []


def test_per_call_max_retries_overrides_the_client(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(429, RATE_LIMITED, times=5)
    with pytest.raises(RateLimitError):
        client.scripts.list(max_retries=0)
    assert len(api.requests) == 1
    with pytest.raises(RateLimitError):
        client.scripts.list(max_retries=3)
    assert len(api.requests) == 5


def test_client_max_retries_zero_disables_retries(api: FakeAPI, sleeps: list[float]) -> None:
    client = Datafor(api_key=API_KEY, base_url=api.url, max_retries=0)
    api.reply(503, {"error": "unavailable", "message": "down"})
    with pytest.raises(InternalServerError):
        client.scripts.list()
    assert len(api.requests) == 1


# ------------------------------------------------------------------------- GET


@pytest.mark.parametrize("status", [408, 409, 500, 502, 503, 504])
def test_get_retries_transient_statuses(api: FakeAPI, client: Datafor, sleeps: list[float], status: int) -> None:
    api.reply(status, {"error": "x", "message": "transient"})
    api.reply(200, {"items": []})
    assert client.scripts.list() == []
    assert len(api.requests) == 2
    assert len(sleeps) == 1


def test_get_does_not_retry_other_4xx(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(400, {"error": "bad_request", "message": "since must be an ISO 8601 timestamp"})
    with pytest.raises(BadRequestError):
        client.runs.retrieve("c", since="yesterday")
    assert len(api.requests) == 1
    assert sleeps == []


def test_get_retries_after_a_client_timeout(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(200, {"items": ["late"]}, delay=1.0)
    api.reply(200, {"items": ["fast"]})
    assert client.scripts.list(timeout=0.2) == ["fast"]
    assert len(api.requests) == 2


def test_get_retries_a_dropped_connection(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(drop=True)
    api.reply(200, {"items": []})
    assert client.scripts.list() == []
    assert len(api.requests) == 2


def test_get_retries_connection_refused(sleeps: list[float]) -> None:
    client = Datafor(api_key=API_KEY, base_url=closed_port_url(), max_retries=2)
    with pytest.raises(APIConnectionError, match="Could not connect"):
        client.scripts.list()
    assert len(sleeps) == 2


# ------------------------------------------------------------- POST /v1/run


def test_post_is_not_retried_after_a_client_timeout(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(200, run_result(), delay=1.0)
    api.reply(200, run_result())

    with pytest.raises(APITimeoutError) as info:
        client.google_serp(query="x", timeout=0.2)

    assert "runs.retrieve" in str(info.value)
    assert info.value.timeout == 0.2
    assert len(api.requests) == 1
    assert sleeps == []


def test_post_is_not_retried_when_the_connection_drops(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(drop=True)
    api.reply(200, run_result())
    with pytest.raises(APIConnectionError, match="dropped"):
        client.run("google_serp", {"query": "x"})
    assert len(api.requests) == 1
    assert sleeps == []


@pytest.mark.parametrize(
    ("status", "error"),
    [(500, "worker_error"), (502, "site_blocked"), (504, "gateway_timeout")],
)
def test_post_retries_refunded_5xx(
    api: FakeAPI, client: Datafor, sleeps: list[float], status: int, error: str
) -> None:
    api.reply(status, {**REFUNDED_500, "error": error})
    api.reply(200, run_result())
    assert client.google_serp(query="x")["cost"] == 5
    assert len(api.requests) == 2
    assert len(sleeps) == 1


@pytest.mark.parametrize(
    ("status", "cls"),
    [(500, InternalServerError), (502, SiteBlockedError), (503, InternalServerError), (504, GatewayTimeoutError)],
)
def test_post_does_not_retry_unrefunded_5xx(
    api: FakeAPI, client: Datafor, sleeps: list[float], status: int, cls: type[Exception]
) -> None:
    api.reply(status, UNREFUNDED_500)
    api.reply(200, run_result())
    with pytest.raises(cls):
        client.google_serp(query="x")
    assert len(api.requests) == 1
    assert sleeps == []


def test_post_does_not_retry_a_non_json_5xx(api: FakeAPI, client: Datafor, sleeps: list[float]) -> None:
    api.reply(502, raw=b"<html>Bad gateway</html>")
    with pytest.raises(SiteBlockedError):
        client.google_serp(query="x")
    assert len(api.requests) == 1


@pytest.mark.parametrize("status", [408, 409, 429])
def test_post_retries_408_409_429(api: FakeAPI, client: Datafor, sleeps: list[float], status: int) -> None:
    api.reply(status, {"error": "x", "message": "try again"})
    api.reply(200, run_result())
    client.run("google_serp", {"query": "x"})
    assert len(api.requests) == 2
    assert api.requests[0].body == api.requests[1].body


def test_post_retries_when_the_request_was_never_sent(sleeps: list[float]) -> None:
    client = Datafor(api_key=API_KEY, base_url=closed_port_url(), max_retries=2)
    with pytest.raises(APIConnectionError, match="Could not connect"):
        client.run("google_serp", {"query": "x"})
    assert len(sleeps) == 2


# --------------------------------------------------------------------- backoff


def test_backoff_grows_exponentially_with_jitter_and_a_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("random.random", lambda: 0.0)
    assert [backoff_delay(n) for n in range(6)] == [0.5, 1.0, 2.0, 4.0, 8.0, 8.0]
    monkeypatch.setattr("random.random", lambda: 1.0)
    assert [backoff_delay(n) for n in range(3)] == [0.375, 0.75, 1.5]


def test_retry_delay_prefers_retry_after() -> None:
    assert retry_delay(0, "2.5") == 2.5
    assert retry_delay(0, "0") == 0.0
    assert retry_delay(0, "61") is None
    assert 0.375 <= (retry_delay(1, None) or 0) <= 1.0
    assert 0.375 <= (retry_delay(1, "not a date") or 0) <= 1.0
