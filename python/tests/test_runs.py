from __future__ import annotations

from typing import Any

import pytest
from conftest import FakeAPI, Recorded, Reply

from datafor import APITimeoutError, Datafor, RunFailedError

CID = "0b9d7c4e-58c5-4d4f-9a39-2f6a2b1c9e10"


def status(state: str, **extra: Any) -> dict[str, Any]:
    return {"correlation_id": CID, "status": state, "script_name": "google_serp", **extra}


def test_async_run_then_wait(api: FakeAPI, client: Datafor) -> None:
    api.reply(202, {"correlation_id": CID, "status": "pending", "balance_after": 95})
    api.reply(200, status("pending"))
    api.reply(200, status("running"))
    api.reply(200, status("completed", result={"organic": [1, 2, 3]}))

    job = client.run("google_serp", {"query": "x"}, run_async=True)
    done = client.runs.wait(job["correlation_id"], poll_interval=0.01, timeout=5)

    assert done["status"] == "completed"
    assert done["result"] == {"organic": [1, 2, 3]}
    assert api.requests[0].body["async"] is True
    polls = api.requests[1:]
    assert len(polls) == 3
    assert all(p.method == "GET" and p.path == f"/v1/runs/{CID}" for p in polls)
    assert all(p.query == {"logs": "false"} for p in polls)


def test_wait_raises_run_failed(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, status("running"))
    api.reply(200, status("failed", error_message="Target site returned 403"))

    with pytest.raises(RunFailedError) as info:
        client.runs.wait(CID, poll_interval=0.01)

    error = info.value
    assert error.correlation_id == CID
    assert error.script_name == "google_serp"
    assert error.error_message == "Target site returned 403"
    assert error.run["status"] == "failed"
    assert "Target site returned 403" in str(error)


def test_wait_times_out(api: FakeAPI, client: Datafor) -> None:
    api.handler = lambda request: Reply(200, status("running"))

    with pytest.raises(APITimeoutError) as info:
        client.runs.wait(CID, poll_interval=0.01, timeout=0.1)

    assert info.value.correlation_id == CID
    assert info.value.timeout == 0.1
    assert "still running" in str(info.value)
    assert len(api.requests) >= 2


def test_wait_treats_unknown_status_as_running(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, status("queued"))
    api.reply(200, status("retrying"))
    api.reply(200, status("completed", result={"ok": 1}))
    done = client.runs.wait(CID, poll_interval=0.01)
    assert done["result"] == {"ok": 1}
    assert len(api.requests) == 3


def test_wait_returns_at_once_when_already_completed(api: FakeAPI, client: Datafor) -> None:
    seen: list[Recorded] = []

    def handler(request: Recorded) -> Reply:
        seen.append(request)
        return Reply(200, status("completed", result=[]))

    api.handler = handler
    assert client.runs.wait(CID)["status"] == "completed"
    assert len(seen) == 1


@pytest.mark.parametrize("kwargs", [{"poll_interval": 0}, {"timeout": 0}, {"timeout": -5}])
def test_wait_rejects_bad_arguments(client: Datafor, kwargs: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        client.runs.wait(CID, **kwargs)
