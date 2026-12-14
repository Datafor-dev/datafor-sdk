datafor.dev is a web data API and MCP server for AI agents: 2,500+ ready-made scrapers, search results and keyword data behind one API key.

This is the official TypeScript SDK and command line for it. Every script has a typed method, retries never charge you twice, and there are no dependencies. It runs on Node.js 20 or later, Bun and Deno.

[Docs](https://datafor.dev/docs) · [Pricing](https://datafor.dev/pricing) · [Get an API key](https://app.datafor.dev/api-keys) · [MCP server](https://github.com/Datafor-dev/datafor-mcp)

## Install

```bash
npm install datafor-sdk
```

## Quick start

Create a key at [app.datafor.dev/api-keys](https://app.datafor.dev/api-keys) (the free plan needs no card) and put it in the environment:

```bash
export DATAFOR_API_KEY=sk_...
```

```ts
import Datafor from 'datafor-sdk';

const client = new Datafor(); // reads DATAFOR_API_KEY

const serp = await client.googleSerp({ query: 'running shoes', country: 'de' });
console.log(serp.result); // the data
console.log(serp.cost, serp.balance_after); // credits charged, credits left
```

CommonJS works too: `const { Datafor } = require('datafor-sdk');`

Every run resolves to the same envelope:

| Field | What it is |
|---|---|
| `result` | The script's data |
| `cost` | Credits charged. Only requests that returned data are billed. |
| `balance_after` | Your credit balance after the run |
| `correlation_id` | ID of the run. Quote it when you contact support. |
| `transaction_id` | ID of the credit charge |
| `script_name` | The script that ran |

## What you can do

### SEO analyst: rankings and long-tail keywords

```ts
// Who ranks for "running shoes" in Germany, with shopping ads and product cards.
const serp = await client.googleSerp({ query: 'running shoes', country: 'de', language: 'de', pages: 2 });

// The long tail people type into Google in the UK.
const ideas = await client.googleKeywordSuggestor({ query: 'protein powder', country: 'gb', language: 'en', depth: 2 });
```

`google_serp` costs 5 credits per results page (1 to 3 pages per run). `google_keyword_suggestor` costs 5 credits per autocomplete request: 1 request at depth 1; depth 2 adds 1 per expanded suggestion (up to 10), so 55 credits at most.

### Digital marketer: read competitor pages

```ts
const page = await client.urlScraper({
  url: 'https://competitor.example/pricing',
  formats: 'markdown,links',
});
console.log(page.result);
```

`url_scraper` returns Markdown (menus and footers left out; `only_main_content: false` for the whole page), raw or cleaned HTML, links, images, the page's own structured data (`structured_data`) and screenshots. It costs 1 credit per request: the page, plus 1 for a screenshot. With `residential: true` every request is 10 credits.

### Any page to JSON: only the fields you need

```ts
// Every product on a category page, as JSON. 1 credit for the page plus 4 per
// 60,000 characters of page text, so most pages cost 5 credits.
const run = await client.urlScraper({
  url: 'https://shop.example.com/headphones',
  extract_fields: 'name,price,in_stock,url',
});
const { json, json_unverified } = run.result as {
  json: { items: Array<Record<string, string | null>> };
  json_unverified?: string[];
};

// A JSON Schema for nested data or fixed types; the answer always matches it.
const product = await client.urlScraper({
  url: 'https://shop.example.com/p/bathys',
  extract_schema: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      price: { type: 'string' },
      in_stock: { type: 'boolean' },
    },
  },
});
```

Use `extract_prompt` to describe the data in plain language. Text values that are not found on the page are listed in `json_unverified`.

### Marketplace seller: prices and sellers on Trendyol and Amazon

```ts
// Every seller's price for one Trendyol product (an id or the product URL).
const product = await client.trendyolProductDetail({ product: '990828141' });

// Amazon.de search: prices, ratings, and whether Amazon or a third party sells each product.
const amazon = await client.amazonSearch({ query: 'standing desk', country: 'de' });
```

`trendyol_product_detail` costs 1 credit per product. `amazon_search` covers 23 marketplaces and costs 1 credit per results page (1 to 3), plus 1 per product whose seller offers are read (up to 8), so a default run costs up to 9 credits. Pass `include_offers: false` to skip the offers.

### Google Ads advertiser: volume, competition and CPC

```ts
const plan = await client.googleAdsKeywordPlanner({
  keyword: 'running shoes, trail running shoes',
  geo_target_constant: '2840', // United States
  language_constant: '1000', // English
});
```

`google_ads_keyword_planner` returns search volume, competition, CPC bids and 12-month trends for 5 credits per run. No Google Ads account needed.

### Competitor product tracking: Shopify stores and Inditex brands

```ts
// Everything a Shopify store sells: prices, sale prices, stock and every variant.
const store = await client.shopifyProducts({ store: 'kigili.com' });
const nextPage = store.result.metadata?.next_page; // pass as `page` to continue

// New arrivals of an Inditex brand in one country.
const newIn = await client.inditexProducts({ brand: 'massimodutti', country: 'es', new_arrivals: true });
```

`shopify_products` costs 1 credit per request: 1 for the store info plus 1 per page of 250 products (1 to 3 pages); `new_arrivals` adds 1. A default run costs up to 2 credits.

`inditex_products` covers Bershka, Pull&Bear, Stradivarius, Massimo Dutti, Oysho and Lefties. Without a `category` it returns the category list (1 credit). Products cost 1 credit for the category plus 1 per page of 100 (1 to 3 pages); `new_arrivals` reads up to 4 section lists, so 8 credits at most.

## All scripts

| Method | Script | A default run costs up to |
|---|---|---|
| `googleKeywordSuggestor` | `google_keyword_suggestor` | 5 credits |
| `googleSerp` | `google_serp` | 5 credits |
| `googleAdsKeywordPlanner` | `google_ads_keyword_planner` | 5 credits |
| `amazonSearch` | `amazon_search` | 9 credits |
| `trendyolSearch` | `trendyol_search` | 1 credit |
| `trendyolStoreProducts` | `trendyol_store_products` | 1 credit |
| `trendyolProductDetail` | `trendyol_product_detail` | 1 credit |
| `shopifyProducts` | `shopify_products` | 2 credits |
| `inditexProducts` | `inditex_products` | 1 credit |
| `urlScraper` | `url_scraper` | 1 credit |

Each method's parameters are typed and documented in your editor. Failed runs are refunded automatically. Current prices: [datafor.dev/pricing](https://datafor.dev/pricing).

Run any script by name with `client.run()`. Known names get typed parameters; any other name takes a plain object, so scripts added to the API after this SDK version work right away:

```ts
const page = await client.run('url_scraper', { url: 'https://example.com' });
```

List what the API offers right now, with parameters and costs:

```ts
const scripts = await client.scripts.list();
const serpScript = await client.scripts.retrieve('google_serp');
```

## Async runs

Start a run without waiting, then collect it. Waiting is done with GET requests, which are always safe to retry, so this is the best choice for long runs.

```ts
const job = await client.run('google_serp', { query: 'running shoes' }, { async: true });
console.log(job.correlation_id);

const done = await client.runs.wait(job.correlation_id, { pollInterval: 2000, timeout: 600_000 });
console.log(done.result);

// Or check once:
const run = await client.runs.retrieve(job.correlation_id, { logs: false });
console.log(run.status); // pending, running, completed or failed
```

Typed methods take `{ async: true }` as well, which makes fan-out easy:

```ts
const queries = ['running shoes', 'trail shoes', 'hiking boots'];
const jobs = await Promise.all(queries.map((query) => client.googleSerp({ query }, { async: true })));
const results = await Promise.all(jobs.map((job) => client.runs.wait(job.correlation_id)));
```

`runs.wait()` throws `RunFailedError` (with `errorMessage`) if the run fails, and `APITimeoutError` if it is still going after `timeout`.

## Errors and retries

Every error extends `DataforError`. When the API answers with an error, you get an `APIError` with `status`, `code` (the body's `error`), `message`, `correlationId`, `transactionId`, `refunded` and `body`.

| Status | Class | Notes |
|---|---|---|
| 400 | `BadRequestError` | Malformed body or unknown script |
| 401 | `AuthenticationError` | Missing or invalid API key |
| 402 | `InsufficientCreditsError` | `balance` and `costPerRun`. Nothing was charged. |
| 404 | `NotFoundError` | Unknown run or script |
| 429 | `RateLimitError` | `retryAfter` in seconds |
| 500 | `InternalServerError` | Worker error, credits refunded |
| 502 | `SiteBlockedError` | The target site blocked the request, credits refunded |
| 504 | `GatewayTimeoutError` | The worker timed out, credits refunded |
| | `APIConnectionError` | No response: network error or dropped connection |
| | `APITimeoutError` | The client-side `timeout` ran out (a subclass of `APIConnectionError`) |
| | `APIUserAbortError` | You aborted the call with its `signal` |
| | `RunFailedError` | `runs.wait()` saw the run fail |

```ts
import Datafor, { APIError, InsufficientCreditsError } from 'datafor-sdk';

try {
  await client.googleSerp({ query: 'running shoes' });
} catch (error) {
  if (error instanceof InsufficientCreditsError) {
    console.log(`This run needs ${error.costPerRun} credits; you have ${error.balance}.`);
  } else if (error instanceof APIError) {
    console.log(error.status, error.code, error.message, error.correlationId);
  } else {
    throw error;
  }
}
```

### Retries never charge twice

Failed requests are retried up to `maxRetries` times (default 2) with exponential backoff and jitter: about 0.5 s, then 1 s, then 2 s, capped at 8 s. A `Retry-After` header, in seconds or as an HTTP date, is honoured; if it asks for more than 60 seconds, the error is thrown instead so you can decide.

- **GET requests** (run status, script list) are retried on network errors, client-side timeouts, 408, 409, 429 and any 5xx.
- **`POST /v1/run`** starts a paid run, so it is only retried when the run cannot have been charged:
  - on 408, 409 and 429;
  - on a 5xx whose body says `refunded: true` (the run failed and its credits came back);
  - on a network error where the connection was never made, so the request never reached the server.

  It is never retried after a client-side timeout or a connection that dropped mid-request: the run may still be going on the server and charging. For runs that may take long, use `{ async: true }` and `runs.wait()`.

Set the limits per client or per call. Every method takes `{ timeout, maxRetries, signal }`:

```ts
const client = new Datafor({ timeout: 120_000, maxRetries: 3 });

const controller = new AbortController();
await client.googleSerp({ query: 'running shoes' }, { timeout: 60_000, maxRetries: 0, signal: controller.signal });
```

## Command line

The package includes a `datafor` command. Run it with `npx datafor-sdk`, or install the package globally (`npm install -g datafor-sdk`) and run `datafor`.

```bash
npx datafor-sdk scripts                               # every script with its cost
npx datafor-sdk run google_serp --query "running shoes" --country de
npx datafor-sdk run amazon_search --query "standing desk" --country de --pages 2 --no-include-offers
npx datafor-sdk run url_scraper --url https://example.com --formats markdown,links --raw
npx datafor-sdk run google_serp --query "running shoes" --async --raw    # prints the correlation id
npx datafor-sdk runs <correlation-id> --wait
npx datafor-sdk run google_serp --help                # parameters and cost of one script
```

- Script parameters are flags. `--include-offers` and `--include_offers` both work.
- Values are converted to the type the script expects: whole numbers, numbers and booleans (`--flag`, `--no-flag`, `--flag=false`). Lists take a repeated flag or commas.
- `--params '<json>'` passes parameters as JSON; flags override its keys.
- `--raw` prints only `.result`. `--async` starts the run and prints its correlation id.
- `--api-key` overrides `DATAFOR_API_KEY`; `--base-url` overrides `DATAFOR_BASE_URL`.
- Errors go to stderr as one line with the correlation id. Exit codes: 0 success, 1 API or network error, 2 usage error.

## Any endpoint

`client.get()` and `client.post()` call any API path with your key, the retry rules above and the error classes:

```ts
const { items } = await client.get<{ items: unknown[] }>('/v1/scripts');
const run = await client.post('/v1/run', { script_name: 'google_serp', params: { query: 'running shoes' } });
```

## Configuration

| Option | Environment variable | Default |
|---|---|---|
| `apiKey` | `DATAFOR_API_KEY` | required |
| `baseURL` | `DATAFOR_BASE_URL` | `https://api.datafor.dev` |
| `timeout` (ms, per attempt) | | `300000` (5 minutes) |
| `maxRetries` | | `2` |
| `fetch` | | the global `fetch` |

The client sends `User-Agent: datafor-node/<version>`.

In Deno: `import Datafor from 'npm:datafor';`. In Bun: `bun add datafor`.

## Use it from an AI assistant

For Claude, Cursor and other MCP clients, use the MCP server instead of code:

```bash
npx -y datafor-mcp
```

Setup guides: [datafor.dev/docs/mcp](https://datafor.dev/docs/mcp).

## Links

- Docs: [datafor.dev/docs](https://datafor.dev/docs)
- Pricing: [datafor.dev/pricing](https://datafor.dev/pricing)
- API keys: [app.datafor.dev/api-keys](https://app.datafor.dev/api-keys)
- OpenAPI spec: [datafor.dev/openapi.json](https://datafor.dev/openapi.json)
- MCP server: `npx -y datafor-mcp` ([GitHub](https://github.com/Datafor-dev/datafor-mcp))
- Python SDK: `pip install datafor`

## License

MIT
