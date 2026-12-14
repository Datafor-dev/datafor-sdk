datafor.dev is a web data API and MCP server for AI agents: 2,500+ ready-made scrapers, search results and keyword data behind one API key.

This is the official Python SDK. It has no dependencies, gives every scraper a typed method, and comes with a sync and an async client.

- Docs: https://datafor.dev/docs
- Pricing: https://datafor.dev/pricing
- API keys: https://app.datafor.dev/api-keys

## Install

```bash
pip install datafor
```

Needs Python 3.11 or newer.

## Quick start

Create an API key at https://app.datafor.dev/api-keys and put it in your environment:

```bash
export DATAFOR_API_KEY=sk_...
```

```python
from datafor import Datafor

client = Datafor()  # reads DATAFOR_API_KEY

serp = client.google_serp(query="running shoes", country="de")
print(serp["result"])  # the search results as JSON
print(serp["cost"], "credits charged,", serp["balance_after"], "left")
```

Each call returns the full run:

- `result` holds the data.
- `cost` and `balance_after` show the credits.
- `correlation_id` and `transaction_id` identify the run and the charge.

Every scraper has a method with typed keyword arguments. Its docstring lists each parameter and what a run costs. Parameters you leave out are not sent, so the API's defaults apply.

Runs are billed per request in credits. Failed runs are refunded automatically. See https://datafor.dev/pricing.

## What you can do with it

### SEO analyst: rankings and keyword ideas

```python
# Who ranks for "running shoes" in Germany? 5 credits per results page (1 to 3 pages).
serp = client.google_serp(query="running shoes", country="de", language="de", pages=2)

# What do people type around it? 5 credits per autocomplete request.
# depth=2 also expands each suggestion: 55 credits at most.
ideas = client.google_keyword_suggestor(query="running shoes", country="gb", language="en", depth=2)
```

### Digital marketer: read competitor pages

```python
# Any page as Markdown plus its links. 1 credit per page.
page = client.url_scraper(url="https://example.com/pricing", formats="markdown,links")
print(page["result"])
```

### Any page to JSON: only the fields you need

```python
# Every product on a category page, as JSON. 1 credit for the page plus 4 per
# 60,000 characters of page text, so most pages cost 5 credits.
run = client.url_scraper(
    url="https://shop.example.com/headphones",
    extract_fields="name,price,in_stock,url",
)
for item in run["result"]["json"]["items"]:
    print(item["name"], item["price"])

# A JSON Schema for nested data or fixed types; the answer always matches it.
run = client.url_scraper(
    url="https://shop.example.com/p/bathys",
    extract_schema={
        "type": "object",
        "properties": {
            "name": {"type": "string"},
            "price": {"type": "string"},
            "in_stock": {"type": "boolean"},
            "specs": {"type": "array", "items": {"type": "object", "properties": {"name": {"type": "string"}, "value": {"type": "string"}}}},
        },
    },
)
print(run["result"]["json"], run["result"].get("json_unverified", []))
```

- **Plain language:** `extract_prompt="every product in the Headphones section with its price"`.
- **Checked against the page:** values not found on the page are listed in `json_unverified`.
- **No AI, no extra cost:** `formats="structured_data"` returns the JSON-LD, microdata and meta tags the page publishes.
- **Whole page:** Markdown leaves out menus and footers by default; pass `only_main_content=False` for everything.

- **Another country's view:** `use_proxy=True` with `country="us"` shows the page as it looks from there.
- **Screenshots:** `formats="screenshot"` adds 1 credit and needs `use_proxy=True`.
- **Residential network:** `residential=True` makes every request 10 credits.

### Marketplace seller: prices and competing sellers

```python
# Every seller of a Trendyol product, with their prices. 1 credit per product.
detail = client.trendyol_product_detail(product="990828141")

# Search Amazon.de. 1 credit per results page, plus 1 per product whose
# seller offers are read (up to 8), so a default run costs up to 9 credits.
hits = client.amazon_search(query="standing desk", country="de")

# Skip the seller offers to pay only for the results pages.
cheap = client.amazon_search(query="standing desk", country="de", include_offers=False)
```

`amazon_search` covers 23 Amazon marketplaces. For Trendyol there are also `trendyol_search` and `trendyol_store_products`, each 1 credit per page.

### Google Ads advertiser: volume, competition and CPC

```python
# Search volume, competition, CPC bids and a 12-month trend. 5 credits per run.
plan = client.google_ads_keyword_planner(
    keyword="standing desk, ergonomic chair",
    geo_target_constant="2840",  # United States
    language_constant="1000",  # English
)
```

### Competitor product tracking: Shopify stores and Inditex brands

```python
# Every product of a Shopify store, with variants, prices and stock.
# 1 credit for the store info plus 1 per page of 250 products.
shop = client.shopify_products(store="kigili.com")
next_page = shop["result"]["metadata"]["next_page"]
if next_page:
    more = client.shopify_products(store="kigili.com", page=next_page)

# New arrivals from Massimo Dutti in Spain. 1 credit per request;
# new arrivals read up to 4 section lists, so 8 credits at most.
new_in = client.inditex_products(brand="massimodutti", country="es", new_arrivals=True)

# Without a category you get the brand's category list (1 credit).
categories = client.inditex_products(brand="bershka", country="tr")
```

`inditex_products` covers Bershka, Pull&Bear, Stradivarius, Massimo Dutti, Oysho and Lefties.

### Any script by name

```python
serp = client.run("google_serp", {"query": "running shoes", "country": "de"})
```

`run()` takes any script name, so scrapers added to the API work before this package is updated.

Other helpers:

- `client.scripts.list()` returns every script with its parameters and cost.
- `client.scripts.retrieve("google_serp")` returns one script.
- Each script's params also exist as a `TypedDict`, such as `GoogleSerpParams`, if you build them ahead of time.

## Async client

```python
import asyncio

from datafor import AsyncDatafor


async def main() -> None:
    async with AsyncDatafor() as client:
        serp, ideas = await asyncio.gather(
            client.google_serp(query="running shoes", country="de"),
            client.google_keyword_suggestor(query="running shoes", country="de", language="de"),
        )
        print(serp["result"], ideas["result"])


asyncio.run(main())
```

`AsyncDatafor` has the same methods as `Datafor`, awaited. Requests run in a worker thread through `asyncio.to_thread`, so the event loop stays free and no extra dependency is needed.

## Async runs

A normal call waits for the scraper to finish. For long runs, or to start many at once, start the run in the background and collect the result later:

```python
job = client.run(
    "amazon_search",
    {"query": "standing desk", "country": "de", "pages": 3},
    run_async=True,
)
print(job["correlation_id"], job["status"])  # "pending"

done = client.runs.wait(job["correlation_id"], poll_interval=2.0, timeout=600.0)
print(done["result"])
```

`runs.wait` can raise two errors:

- `RunFailedError` if the run fails. Its `error_message` says why, and the credits are refunded.
- `APITimeoutError` if the run is still going after `timeout` seconds. The run keeps going on the server, so call `wait` again or check it later.

To check a run once, use `client.runs.retrieve(correlation_id)`. Pass `logs=False` for a smaller response.

## Errors and retries

```python
from datafor import APIError, Datafor, InsufficientCreditsError

client = Datafor()

try:
    serp = client.google_serp(query="running shoes")
except InsufficientCreditsError as e:
    print(f"This run needs up to {e.cost_per_run} credits; the balance is {e.balance}.")
except APIError as e:
    print(e.status_code, e.code, e.message, e.correlation_id, e.refunded)
```

Every error derives from `DataforError`. Errors the API returns derive from `APIError`, which carries these fields:

- `status_code`
- `code`: the API's error code, such as `"site_blocked"`
- `message`
- `correlation_id`
- `transaction_id`
- `refunded`
- `body`

| Error | When |
|---|---|
| `BadRequestError` | 400: invalid params or unknown script |
| `AuthenticationError` | 401: missing or wrong API key |
| `InsufficientCreditsError` | 402: not enough credits; has `balance` and `cost_per_run`. Nothing is charged |
| `NotFoundError` | 404: unknown script or run |
| `RateLimitError` | 429: too many requests; has `retry_after` |
| `InternalServerError` | 500: the scraper failed; credits are refunded (`refunded=True`) |
| `SiteBlockedError` | 502: the target site blocked the request; credits are refunded |
| `GatewayTimeoutError` | 504: the scraper ran out of time; credits are refunded |
| `APIConnectionError` | the API could not be reached |
| `APITimeoutError` | no response within `timeout` seconds, or `runs.wait` gave up |
| `RunFailedError` | `runs.wait` found the run failed |

### Retries

By default a failed request is retried up to 2 times:

- Backoff is exponential with jitter: about 0.5s, 1s, then 2s, capped at 8s.
- A `Retry-After` header is honoured, in seconds or as an HTTP date, for waits of up to 60 seconds. A longer one raises the error right away.

**Reads** (`scripts.list`, `scripts.retrieve` and `runs.retrieve`) retry on:

- connection errors and timeouts;
- HTTP 408, 409 and 429;
- any 5xx.

**Runs** (`POST /v1/run`) are retried only when a retry cannot charge you twice:

- on 408, 409 and 429, where the run was not started;
- on a 5xx whose body says `"refunded": true`, where the run failed and was refunded;
- on a connection error raised before the request was sent, such as a DNS failure, a refused connection or a connect timeout.

A run is never retried after a client-side read timeout or after the connection drops once the request is out. In those cases the run may still be going and charging on the server. You get an `APITimeoutError` or `APIConnectionError`; check your recent runs before you start it again.

For runs that can take long, use `run_async=True` with `runs.wait`.

### Settings

```python
client = Datafor(
    api_key="sk_...",  # default: DATAFOR_API_KEY
    base_url="https://api.datafor.dev",  # default: DATAFOR_BASE_URL or this URL
    timeout=300.0,  # seconds to wait for the connection and for each read
    max_retries=2,
)

# Every method also takes timeout= and max_retries= for one call.
serp = client.google_serp(query="running shoes", timeout=120, max_retries=0)
```

Both clients work as context managers (`with Datafor() as client:` and `async with AsyncDatafor() as client:`).

### Other endpoints

`client.get(path)` and `client.post(path, body)` call any API path. They add the API key, the retries and the error classes, and return the decoded JSON.

```python
raw = client.get("/v1/scripts")
```

## Use datafor.dev from an AI assistant

The same scrapers are available as an MCP server for Claude, Cursor and other MCP clients:

```bash
npx -y datafor-mcp
```

## Links

- Docs: https://datafor.dev/docs
- Pricing: https://datafor.dev/pricing
- API keys: https://app.datafor.dev/api-keys
- Source and issues: https://github.com/Datafor-dev/datafor-sdk

## License

MIT
