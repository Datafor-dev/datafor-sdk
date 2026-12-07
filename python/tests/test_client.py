from __future__ import annotations

import pytest
from conftest import API_KEY, FakeAPI, run_result

import datafor
from datafor import Datafor, DataforError


def test_sends_api_key_and_user_agent(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, run_result())
    client.google_serp(query="running shoes")

    request = api.requests[0]
    assert request.method == "POST"
    assert request.path == "/v1/run"
    assert request.headers["x-api-key"] == API_KEY
    assert request.headers["user-agent"] == f"datafor-python/{datafor.__version__}"
    assert request.headers["content-type"] == "application/json"
    assert request.headers["accept"] == "application/json"


def test_get_requests_send_auth_without_a_body(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, {"items": []})
    client.scripts.list()
    request = api.requests[0]
    assert request.method == "GET"
    assert request.headers["x-api-key"] == API_KEY
    assert request.headers["user-agent"].startswith("datafor-python/")
    assert "content-type" not in request.headers
    assert request.body is None


def test_missing_api_key_raises_a_clear_error() -> None:
    with pytest.raises(DataforError) as info:
        Datafor()
    message = str(info.value)
    assert "DATAFOR_API_KEY" in message
    assert "https://app.datafor.dev/api-keys" in message


def test_blank_api_key_counts_as_missing() -> None:
    with pytest.raises(DataforError, match="DATAFOR_API_KEY"):
        Datafor(api_key="   ")


def test_reads_key_and_base_url_from_the_environment(api: FakeAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATAFOR_API_KEY", "sk_from_env")
    monkeypatch.setenv("DATAFOR_BASE_URL", api.url + "/")
    client = Datafor()
    assert client.base_url == api.url
    api.reply(200, {"items": []})
    client.scripts.list()
    assert api.requests[0].headers["x-api-key"] == "sk_from_env"


def test_arguments_win_over_the_environment(api: FakeAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATAFOR_API_KEY", "sk_from_env")
    monkeypatch.setenv("DATAFOR_BASE_URL", "http://127.0.0.1:9")
    client = Datafor(api_key="sk_arg", base_url=api.url)
    api.reply(200, {"items": []})
    client.scripts.list()
    assert api.requests[0].headers["x-api-key"] == "sk_arg"


def test_default_settings() -> None:
    client = Datafor(api_key="sk_x")
    assert client.base_url == "https://api.datafor.dev"
    assert client.timeout == 300.0
    assert client.max_retries == 2


@pytest.mark.parametrize(
    "kwargs",
    [
        {"base_url": "api.datafor.dev"},
        {"base_url": "ftp://api.datafor.dev"},
        {"timeout": 0},
        {"timeout": -1},
        {"max_retries": -1},
    ],
)
def test_rejects_bad_settings(kwargs: dict[str, object]) -> None:
    with pytest.raises(ValueError):
        Datafor(api_key="sk_x", **kwargs)  # type: ignore[arg-type]


def test_repr_does_not_leak_the_key() -> None:
    client = Datafor(api_key="sk_secret_value")
    assert "sk_secret_value" not in repr(client)


def test_context_manager_returns_the_client(api: FakeAPI) -> None:
    with Datafor(api_key=API_KEY, base_url=api.url) as client:
        assert isinstance(client, Datafor)
        api.reply(200, {"items": []})
        assert client.scripts.list() == []


def test_run_sends_script_name_and_params(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, run_result("url_scraper", {"markdown": "# Hi"}))
    page = client.run("url_scraper", {"url": "https://example.com"})

    assert api.requests[0].body == {"script_name": "url_scraper", "params": {"url": "https://example.com"}}
    assert page["result"] == {"markdown": "# Hi"}
    assert page["cost"] == 5
    assert page["balance_after"] == 95


def test_run_without_params_sends_an_empty_object(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, run_result())
    client.run("some_new_script")
    assert api.requests[0].body == {"script_name": "some_new_script", "params": {}}


def test_run_async_sends_the_async_flag(api: FakeAPI, client: Datafor) -> None:
    api.reply(202, {"correlation_id": "c-1", "status": "pending", "balance_after": 90})
    job = client.run("google_serp", {"query": "x"}, run_async=True)
    assert api.requests[0].body == {"script_name": "google_serp", "params": {"query": "x"}, "async": True}
    assert job == {"correlation_id": "c-1", "status": "pending", "balance_after": 90}


def test_generated_method_drops_none_params(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, run_result())
    client.google_serp(query="running shoes", country=None, pages=2)
    assert api.requests[0].body == {
        "script_name": "google_serp",
        "params": {"query": "running shoes", "pages": 2},
    }


def test_generated_method_sends_false_and_zero(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, run_result("amazon_search"))
    client.amazon_search(query="desk", country="de", include_offers=False)
    assert api.requests[0].body["params"] == {"query": "desk", "country": "de", "include_offers": False}


def test_scripts_list_returns_the_items(api: FakeAPI, client: Datafor) -> None:
    items = [{"name": "google_serp", "description": "d", "cost_per_run": 5, "params": []}]
    api.reply(200, {"items": items})
    assert client.scripts.list() == items
    assert api.requests[0].path == "/v1/scripts"


def test_scripts_retrieve_returns_the_script(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, {"script": {"name": "google_serp"}})
    assert client.scripts.retrieve("google_serp") == {"name": "google_serp"}
    assert api.requests[0].path == "/v1/scripts/google_serp"


def test_scripts_retrieve_unknown_raises_not_found(api: FakeAPI, client: Datafor) -> None:
    api.reply(404, {"error": "not_found", "message": "Script not found: nope"})
    with pytest.raises(datafor.NotFoundError, match="Script not found"):
        client.scripts.retrieve("nope")


def test_runs_retrieve_query(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, {"correlation_id": "c-1", "status": "running", "script_name": "google_serp", "logs": []})
    api.reply(200, {"correlation_id": "c-1", "status": "running", "script_name": "google_serp"})
    client.runs.retrieve("c-1")
    client.runs.retrieve("c-1", logs=False)
    assert api.requests[0].path == "/v1/runs/c-1"
    assert api.requests[0].query == {}
    assert api.requests[1].query == {"logs": "false"}


def test_path_segments_are_escaped(api: FakeAPI, client: Datafor) -> None:
    api.reply(404, {"error": "not_found", "message": "Run not found"})
    with pytest.raises(datafor.NotFoundError):
        client.runs.retrieve("../v1/scripts")
    assert api.requests[0].target == "/v1/runs/..%2Fv1%2Fscripts"


def test_escape_hatch_get_and_post(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, {"items": [1]})
    api.reply(200, run_result())
    assert client.get("/v1/scripts") == {"items": [1]}
    body = {"script_name": "google_serp", "params": {"query": "x"}}
    assert client.post("/v1/run", body)["script_name"] == "google_serp"
    assert api.requests[1].body == body
    assert api.requests[1].headers["x-api-key"] == API_KEY


def test_escape_hatch_refuses_full_urls(client: Datafor) -> None:
    with pytest.raises(ValueError, match="path"):
        client.get("https://evil.example/v1/scripts")


def test_invalid_json_on_success_raises_api_error(api: FakeAPI, client: Datafor) -> None:
    api.reply(200, raw=b"<html>oops</html>")
    with pytest.raises(datafor.APIError, match="not valid JSON"):
        client.get("/v1/scripts")
