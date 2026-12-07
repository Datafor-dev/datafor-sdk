from __future__ import annotations

import asyncio
import time
from typing import Any

import pytest
from conftest import API_KEY, FakeAPI, Recorded, Reply, run_result

import datafor
from datafor import AsyncDatafor, NotFoundError, RunFailedError

CID = "3e6a1a3c-7d0f-4b8e-8f43-0c2f2b2f3a11"


def make_client(api: FakeAPI, **kwargs: Any) -> AsyncDatafor:
    return AsyncDatafor(api_key=API_KEY, base_url=api.url, **kwargs)


def test_async_client_runs_a_typed_method(api: FakeAPI) -> None:
    api.reply(200, run_result("google_serp", {"organic": []}))

    async def main() -> dict[str, Any]:
        async with make_client(api) as client:
            assert isinstance(client, AsyncDatafor)
            serp = await client.google_serp(query="running shoes", country="de", language=None)
            return dict(serp)

    serp = asyncio.run(main())
    assert serp["result"] == {"organic": []}
    request = api.requests[0]
    assert request.body == {"script_name": "google_serp", "params": {"query": "running shoes", "country": "de"}}
    assert request.headers["x-api-key"] == API_KEY
    assert request.headers["user-agent"] == f"datafor-python/{datafor.__version__}"


def test_async_client_scripts_and_escape_hatch(api: FakeAPI) -> None:
    api.reply(200, {"items": [{"name": "google_serp"}]})
    api.reply(200, {"script": {"name": "url_scraper"}})
    api.reply(200, {"items": []})
    api.reply(404, {"error": "not_found", "message": "Script not found: nope"})

    async def main() -> None:
        client = make_client(api)
        assert await client.scripts.list() == [{"name": "google_serp"}]
        assert await client.scripts.retrieve("url_scraper") == {"name": "url_scraper"}
        assert await client.get("/v1/scripts") == {"items": []}
        with pytest.raises(NotFoundError):
            await client.scripts.retrieve("nope")
        await client.close()

    asyncio.run(main())


def test_async_requests_run_concurrently(api: FakeAPI) -> None:
    def handler(request: Recorded) -> Reply:
        return Reply(200, run_result(request.body["script_name"]), delay=0.3)

    api.handler = handler

    async def main() -> list[str]:
        client = make_client(api)
        results = await asyncio.gather(
            client.google_serp(query="a"),
            client.url_scraper(url="https://example.com"),
            client.run("amazon_search", {"query": "c"}),
        )
        return [r["script_name"] for r in results]

    started = time.monotonic()
    names = asyncio.run(main())
    elapsed = time.monotonic() - started
    assert names == ["google_serp", "url_scraper", "amazon_search"]
    assert elapsed < 0.8  # three 0.3s requests in parallel, not 0.9s in a row


def test_async_run_and_wait_does_not_block_the_loop(api: FakeAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    api.reply(202, {"correlation_id": CID, "status": "pending", "balance_after": 1})
    api.reply(200, {"correlation_id": CID, "status": "pending", "script_name": "google_serp"})
    api.reply(200, {"correlation_id": CID, "status": "running", "script_name": "google_serp"})
    api.reply(200, {"correlation_id": CID, "status": "completed", "script_name": "google_serp", "result": [1]})

    def no_blocking_sleep(seconds: float) -> None:
        raise AssertionError("AsyncRuns.wait must sleep with asyncio.sleep, not time.sleep")

    monkeypatch.setattr(datafor._client.time, "sleep", no_blocking_sleep)

    async def main() -> tuple[Any, int]:
        ticks = 0
        stop = asyncio.Event()

        async def ticker() -> None:
            nonlocal ticks
            while not stop.is_set():
                ticks += 1
                await asyncio.sleep(0.005)

        task = asyncio.create_task(ticker())
        client = make_client(api)
        job = await client.run("google_serp", {"query": "x"}, run_async=True)
        done = await client.runs.wait(job["correlation_id"], poll_interval=0.05, timeout=5)
        stop.set()
        await task
        return done, ticks

    done, ticks = asyncio.run(main())
    assert done["result"] == [1]
    assert ticks >= 5
    assert [r.method for r in api.requests] == ["POST", "GET", "GET", "GET"]


def test_async_wait_raises_run_failed(api: FakeAPI) -> None:
    api.reply(200, {"correlation_id": CID, "status": "failed", "script_name": "url_scraper", "error_message": "nope"})

    async def main() -> None:
        await make_client(api).runs.wait(CID, poll_interval=0.01)

    with pytest.raises(RunFailedError, match="nope"):
        asyncio.run(main())


def test_async_client_needs_a_key() -> None:
    with pytest.raises(datafor.DataforError, match="DATAFOR_API_KEY"):
        AsyncDatafor()
