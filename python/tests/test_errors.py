from __future__ import annotations

from typing import Any

import pytest
from conftest import FakeAPI

import datafor
from datafor import (
    APIError,
    AuthenticationError,
    BadRequestError,
    Datafor,
    DataforError,
    GatewayTimeoutError,
    InsufficientCreditsError,
    InternalServerError,
    NotFoundError,
    RateLimitError,
    SiteBlockedError,
)

FAILED_RUN = {
    "correlation_id": "c-9",
    "transaction_id": "tx-9",
    "refunded": True,
}


@pytest.mark.parametrize(
    ("status", "body", "cls"),
    [
        (400, {"error": "bad_request", "message": "Unknown script_name: nope"}, BadRequestError),
        (401, {"error": "unauthorized", "message": "Invalid API key"}, AuthenticationError),
        (
            402,
            {
                "error": "payment_required",
                "message": "Insufficient balance",
                "correlation_id": "c-9",
                "balance": 3,
                "cost_per_run": 5,
            },
            InsufficientCreditsError,
        ),
        (404, {"error": "not_found", "message": "Run not found"}, NotFoundError),
        (429, {"error": "rate_limited", "message": "Slow down"}, RateLimitError),
        (500, {"error": "worker_error", "message": "boom", **FAILED_RUN}, InternalServerError),
        (502, {"error": "site_blocked", "message": "blocked", **FAILED_RUN}, SiteBlockedError),
        (504, {"error": "gateway_timeout", "message": "too slow", **FAILED_RUN}, GatewayTimeoutError),
    ],
)
def test_status_maps_to_error_class(
    api: FakeAPI, client: Datafor, status: int, body: dict[str, Any], cls: type[APIError]
) -> None:
    api.reply(status, body)
    with pytest.raises(cls) as info:
        client.run("google_serp", {"query": "x"}, max_retries=0)

    error = info.value
    assert type(error) is cls
    assert isinstance(error, APIError)
    assert isinstance(error, DataforError)
    assert error.status_code == status
    assert error.code == body["error"]
    assert error.message == body["message"]
    assert error.body == body
    assert error.correlation_id == body.get("correlation_id")
    assert error.transaction_id == body.get("transaction_id")
    assert error.refunded is body.get("refunded", False)
    assert body["message"] in str(error)


def test_insufficient_credits_carries_balance_and_cost(api: FakeAPI, client: Datafor) -> None:
    api.reply(
        402,
        {"error": "payment_required", "message": "Insufficient balance", "balance": 3, "cost_per_run": 9},
    )
    with pytest.raises(InsufficientCreditsError) as info:
        client.amazon_search(query="desk")
    assert info.value.balance == 3
    assert info.value.cost_per_run == 9
    assert "needs up to 9" in str(info.value)
    assert len(api.requests) == 1


def test_rate_limit_error_has_retry_after(api: FakeAPI, client: Datafor) -> None:
    api.reply(429, {"error": "rate_limited", "message": "Slow down"}, headers={"Retry-After": "7"})
    with pytest.raises(RateLimitError) as info:
        client.scripts.list(max_retries=0)
    assert info.value.retry_after == 7.0


def test_refunded_errors_say_so(api: FakeAPI, client: Datafor) -> None:
    api.reply(502, {"error": "site_blocked", "message": "blocked", **FAILED_RUN})
    with pytest.raises(SiteBlockedError) as info:
        client.run("url_scraper", {"url": "https://example.com"}, max_retries=0)
    text = str(info.value)
    assert "502 site_blocked" in text
    assert "refunded" in text
    assert "c-9" in text


def test_other_4xx_is_a_plain_api_error(api: FakeAPI, client: Datafor) -> None:
    api.reply(403, {"error": "forbidden", "message": "Admin access required"})
    with pytest.raises(APIError) as info:
        client.get("/v1/admin")
    assert type(info.value) is APIError
    assert info.value.code == "forbidden"


def test_other_5xx_is_an_internal_server_error(api: FakeAPI, client: Datafor) -> None:
    api.reply(503, {"error": "unavailable", "message": "down"})
    with pytest.raises(InternalServerError) as info:
        client.get("/v1/scripts", max_retries=0)
    assert info.value.status_code == 503


def test_non_json_error_body_is_kept_as_text(api: FakeAPI, client: Datafor) -> None:
    api.reply(500, raw=b"<html><body>Bad things</body></html>")
    with pytest.raises(InternalServerError) as info:
        client.get("/v1/scripts", max_retries=0)
    assert info.value.body == "<html><body>Bad things</body></html>"
    assert info.value.code is None
    assert info.value.refunded is False


def test_empty_error_body(api: FakeAPI, client: Datafor) -> None:
    api.reply(401)
    with pytest.raises(AuthenticationError) as info:
        client.get("/v1/scripts")
    assert info.value.message == "HTTP 401"
    assert info.value.body is None


def test_error_classes_are_exported() -> None:
    for name in (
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
    ):
        assert issubclass(getattr(datafor, name), DataforError)
    # The builtin TimeoutError is not shadowed.
    assert not hasattr(datafor, "TimeoutError")
