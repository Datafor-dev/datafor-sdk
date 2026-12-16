# Changelog

## 0.3.2 (2026-12-16)

- New package description and README introduction: clean web data back. No code changes.

## 0.3.1 (2026-12-15)

- `shopifyProducts` takes `product` (a product URL or handle) and returns that one product with its description, images and every variant with price and stock, for 2 credits.

## 0.3.0 (2026-12-14)

- Typed methods for 18 new scripts, generated from `openapi.json`: `linkedinJobs`, `linkedinJobDetail`, `linkedinCompany`, `linkedinPost`, `gulfStoreProducts`, `akinonProducts`, `ticimaxProducts`, `mangoProducts`, `dominosTr`, `trendyolGoFood`, `yemeksepeti`, `vehicleListings`, `hybrisProducts`, `magentoProducts`, `brandStoreProducts`, `sokProducts`, `hepsiburada`, `akakce`. Their docs include each script's credit cost.
- The generator no longer refuses a one-word script name (such as `yemeksepeti`), whose method name is the same as the script name.

## 0.2.1 (2026-12-14)

- `amazonSearch` and `amazonProductDetail` default to amazon.com when you leave out `country` (they used amazon.com.tr). Pass `country: "tr"` to keep using Amazon Turkey; a product link still picks its own marketplace.
- `urlScraper` takes `extract_fields`, `extract_schema` and `extract_prompt`: the result's `json` field then holds only the data you ask for (+4 credits per 60,000 characters of page text). New `structured_data` and `json` formats, and `only_main_content` (default `true`).
- Script parameters of type `object` are typed as `Record<string, unknown>`.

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
