# Changelog

## 0.2.0 (2026-12-11)

- Typed methods for five new scripts, generated from `openapi.json`: `trendyolReviews`, `amazonProductDetail`, `migrosProducts`, `carPrices`, `evStations`. Their docs include each script's credit cost.
- `amazon_search` takes the new `category` parameter (an Amazon browse node id or category URL).

## 0.1.0 (2026-12-07)

- First release of the TypeScript SDK (npm `datafor-sdk`; the name `datafor` is blocked by npm as too close to an existing package) and the `datafor` command line.
- Typed methods for the 10 scripts in the API spec, generated from `openapi.json`: `googleKeywordSuggestor`, `googleSerp`, `googleAdsKeywordPlanner`, `amazonSearch`, `trendyolSearch`, `trendyolStoreProducts`, `trendyolProductDetail`, `shopifyProducts`, `inditexProducts` and `urlScraper`. Their docs include each script's credit cost.
- `client.run()` runs any script by name, typed for known scripts and open for scripts added later.
- Async runs: `{ async: true }`, `client.runs.retrieve()` and `client.runs.wait()`.
- `client.scripts.list()` and `client.scripts.retrieve()`; `client.get()` and `client.post()` for any endpoint.
- Retries with exponential backoff and `Retry-After`. `POST /v1/run` is only retried when it cannot charge twice.
- One error class per API status (`InsufficientCreditsError`, `SiteBlockedError`, ...), plus `APIConnectionError`, `APITimeoutError` and `RunFailedError`.
- CLI: `datafor scripts`, `datafor run <script> --param value`, `datafor runs <id> --wait`.
- ESM and CommonJS builds with types, no runtime dependencies, Node.js 20 or later.
