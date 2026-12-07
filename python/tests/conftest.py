"""A fake datafor.dev API on 127.0.0.1, served by http.server in a thread. No network."""

from __future__ import annotations

import json
import threading
import time
import urllib.parse
from collections import deque
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

import datafor
import datafor._transport

API_KEY = "sk_test_123"


@dataclass
class Recorded:
    """A request the fake API received."""

    method: str
    target: str
    headers: dict[str, str]
    body: Any

    @property
    def path(self) -> str:
        return urllib.parse.urlsplit(self.target).path

    @property
    def query(self) -> dict[str, str]:
        return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.target).query))


@dataclass
class Reply:
    status: int = 200
    body: Any = None
    headers: dict[str, str] = field(default_factory=dict)
    delay: float = 0.0
    raw: bytes | None = None
    drop: bool = False  # close the connection without answering


class FakeAPI:
    def __init__(self, url: str) -> None:
        self.url = url
        self.requests: list[Recorded] = []
        self.handler: Callable[[Recorded], Reply] | None = None
        self._replies: deque[Reply] = deque()
        self._lock = threading.Lock()

    def reply(
        self,
        status: int = 200,
        body: Any = None,
        *,
        headers: dict[str, str] | None = None,
        delay: float = 0.0,
        raw: bytes | None = None,
        drop: bool = False,
        times: int = 1,
    ) -> None:
        """Queue a reply for the next request(s), in order."""
        for _ in range(times):
            self._replies.append(Reply(status, body, dict(headers or {}), delay, raw, drop))

    def _record(self, request: Recorded) -> Reply:
        with self._lock:
            self.requests.append(request)
            if self._replies:
                return self._replies.popleft()
        if self.handler is not None:
            return self.handler(request)
        return Reply(599, {"error": "no_reply", "message": "the fake API has no reply queued"})


class _Handler(BaseHTTPRequestHandler):
    server: _Server
    protocol_version = "HTTP/1.1"

    def do_GET(self) -> None:
        self._handle()

    def do_POST(self) -> None:
        self._handle()

    def _handle(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        body = json.loads(raw) if raw else None
        recorded = Recorded(
            method=self.command,
            target=self.path,
            headers={k.lower(): v for k, v in self.headers.items()},
            body=body,
        )
        reply = self.server.api._record(recorded)
        if reply.delay:
            time.sleep(reply.delay)
        self.close_connection = True
        if reply.drop:
            return
        if reply.raw is not None:
            payload = reply.raw
        else:
            payload = b"" if reply.body is None else json.dumps(reply.body).encode("utf-8")
        try:
            self.send_response(reply.status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Connection", "close")
            for name, value in reply.headers.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(payload)
        except OSError:
            pass  # the client gave up (timeout tests)

    def log_message(self, format: str, *args: Any) -> None:
        pass


class _Server(ThreadingHTTPServer):
    daemon_threads = True
    api: FakeAPI

    def handle_error(self, request: Any, client_address: Any) -> None:
        pass


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("DATAFOR_API_KEY", "DATAFOR_BASE_URL"):
        monkeypatch.delenv(name, raising=False)
    for name in ("http_proxy", "https_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("no_proxy", "*")


@pytest.fixture(autouse=True)
def sleeps(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """Retry sleeps are recorded instead of slept, so retry tests are instant."""
    calls: list[float] = []
    monkeypatch.setattr(datafor._transport, "_sleep", calls.append)
    return calls


@pytest.fixture
def api() -> Iterator[FakeAPI]:
    server = _Server(("127.0.0.1", 0), _Handler)
    server.api = FakeAPI(f"http://127.0.0.1:{server.server_port}")
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    thread.start()
    try:
        yield server.api
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def client(api: FakeAPI) -> datafor.Datafor:
    return datafor.Datafor(api_key=API_KEY, base_url=api.url, timeout=5.0, max_retries=2)


def run_result(script_name: str = "google_serp", result: Any = None, **extra: Any) -> dict[str, Any]:
    body = {
        "correlation_id": "6f1c2c1e-1111-4222-8333-444455556666",
        "transaction_id": "tx_1",
        "script_name": script_name,
        "cost": 5,
        "result": {"ok": True} if result is None else result,
        "balance_after": 95,
    }
    body.update(extra)
    return body
