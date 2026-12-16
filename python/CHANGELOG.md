# Changelog

## 0.3.2 (unreleased)

- New package description and README introduction: clean web data back. No code changes.

## 0.3.1 (2026-12-15)

- `shopify_products` takes `product` (a product URL or handle) and returns that one product with its description, images and every variant with price and stock, for 2 credits.

## 0.3.0 (2026-12-14)

- Typed methods for 18 new scripts, generated from `openapi.json`: `linkedin_jobs`, `linkedin_job_detail`, `linkedin_company`, `linkedin_post`, `gulf_store_products`, `akinon_products`, `ticimax_products`, `mango_products`, `dominos_tr`, `trendyol_go_food`, `yemeksepeti`, `vehicle_listings`, `hybris_products`, `magento_products`, `brand_store_products`, `sok_products`, `hepsiburada`, `akakce`. Their docs include each script's credit cost.

## 0.2.1 (2026-12-14)

- `amazon_search` and `amazon_product_detail` default to amazon.com when you leave out `country` (they used amazon.com.tr). Pass `country="tr"` to keep using Amazon Turkey; a product link still picks its own marketplace.
- `url_scraper` takes `extract_fields`, `extract_schema` and `extract_prompt`: the result's `json` field then holds only the data you ask for (+4 credits per 60,000 characters of page text). New `structured_data` and `json` formats, and `only_main_content` (default `True`).
- Script parameters of type `object` are typed as `dict[str, Any]`.

## 0.2.0 (2026-12-11)

- Typed methods for five new scripts, generated from `openapi.json`: `trendyol_reviews`, `amazon_product_detail`, `migros_products`, `car_prices`, `ev_stations`. Their docs include each script's credit cost.
- `amazon_search` takes the new `category` parameter (an Amazon browse node id or category URL).

All notable changes to the `datafor` Python package are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## 0.1.0 - 2026-12-07

First release.

### Added

- `Datafor` and `AsyncDatafor` clients for the datafor.dev API, with no runtime dependencies.
- A typed method for each of the 10 scripts, generated from the OpenAPI spec:
  - `google_serp`, `google_keyword_suggestor` and `google_ads_keyword_planner`
  - `amazon_search`
  - `trendyol_search`, `trendyol_store_products` and `trendyol_product_detail`
  - `shopify_products` and `inditex_products`
  - `url_scraper`
- A params `TypedDict` for each script, and a `ScriptName` literal.
- `run(name, params)` for any script by name, including scripts added to the API later.
- `run_async=True` with `runs.retrieve()` and `runs.wait()` for background runs.
- `scripts.list()` and `scripts.retrieve()`, which return parameters and credit costs.
- `get()` and `post()` for any API path, with auth, retries and error classes.
- Retries with exponential backoff that honour `Retry-After`. A run is never retried where that could charge twice.
- Typed error classes: `APIError` and one subclass per status (400, 401, 402, 404, 429, 500, 502, 504), plus `APIConnectionError`, `APITimeoutError` and `RunFailedError`.
