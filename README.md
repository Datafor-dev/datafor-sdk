<p align="center">
  <a href="https://datafor.dev"><img src="https://raw.githubusercontent.com/Datafor-dev/datafor-mcp/main/assets/datafor-logo.svg" alt="datafor.dev" height="48"></a>
</p>

<h3 align="center">Clean web data back.</h3>

datafor.dev gives AI agents clean data back from the web: fixed JSON fields from tested code, with no page noise and no model guessing.

Web data API & MCP server for AI agents: thousands of ready-made scrapers, any URL as clean Markdown, search results and keyword data behind one API key. Up to 46x fewer tokens than sending the page to an LLM, and the same record every time.

This repository holds the official SDKs. Both have a typed method for every scraper, never charge you twice when they retry, and have no runtime dependencies.

| | Package | Install | Docs |
|---|---|---|---|
| **TypeScript / JavaScript** + `datafor` command line | [`datafor-sdk` on npm](https://www.npmjs.com/package/datafor-sdk) | `npm install datafor-sdk` | [typescript/](typescript/README.md) |
| **Python** | [`datafor` on PyPI](https://pypi.org/project/datafor/) | `pip install datafor` | [python/](python/README.md) |

Using an AI assistant instead of code? Connect the MCP server: [Datafor-dev/datafor-mcp](https://github.com/Datafor-dev/datafor-mcp).

## Quick start

Create a key at [app.datafor.dev/api-keys](https://app.datafor.dev/api-keys) (the free plan needs no card):

```bash
export DATAFOR_API_KEY=sk_...
```

```ts
import Datafor from 'datafor-sdk';

const client = new Datafor();
const serp = await client.googleSerp({ query: 'running shoes', country: 'de', language: 'de' });
console.log(serp.result);
```

```python
from datafor import Datafor

client = Datafor()
serp = client.google_serp(query="running shoes", country="de", language="de")
print(serp["result"])
```

```bash
npx datafor-sdk run google_serp --query "running shoes" --country de --language de
```

## Who it's for

| If you are… | Scrapers | Method (TypeScript · Python) |
|---|---|---|
| An SEO analyst | Google SERP, keyword suggestions | `googleSerp` · `google_serp`, `googleKeywordSuggestor` · `google_keyword_suggestor` |
| A digital marketer or analyst | Any page as JSON with the fields you name, or as Markdown | `urlScraper` · `url_scraper` |
| A marketplace seller | Trendyol sellers and stores, Amazon in 23 marketplaces | `trendyolProductDetail` · `trendyol_product_detail`, `amazonSearch` · `amazon_search` |
| A Google Ads advertiser | Keyword Planner without an Ads account | `googleAdsKeywordPlanner` · `google_ads_keyword_planner` |
| Tracking competitors' products | Shopify stores, Inditex brands, Trendyol stores | `shopifyProducts` · `shopify_products`, `inditexProducts` · `inditex_products` |

Every other scraper runs by name: `client.run('script_name', params)`. Prices are on [datafor.dev/pricing](https://datafor.dev/pricing), and each method's documentation states its cost.

## Always current

The typed methods are generated from the API description at [datafor.dev/openapi.json](https://datafor.dev/openapi.json), pinned here as [`openapi.json`](openapi.json).
- A daily job ([sync-openapi.yml](.github/workflows/sync-openapi.yml)) compares it with the live API and opens an issue when a scraper or parameter is added.
- CI fails when the generated code is out of date with `openapi.json`.
- `client.run(name, params)` accepts any script name, so new scrapers work before the SDK is regenerated.

## Releases

| Package | Tag | Workflow |
|---|---|---|
| npm `datafor-sdk` | `typescript-vX.Y.Z` | [release-typescript.yml](.github/workflows/release-typescript.yml) |
| PyPI `datafor` | `python-vX.Y.Z` | [release-python.yml](.github/workflows/release-python.yml) |

Both publish from GitHub Actions with trusted publishing (no stored tokens) after a maintainer approves the run. Changes are listed in [typescript/CHANGELOG.md](typescript/CHANGELOG.md) and [python/CHANGELOG.md](python/CHANGELOG.md).

## Links

[Website](https://datafor.dev) · [Docs](https://datafor.dev/docs) · [API reference](https://datafor.dev/docs/api) · [Catalogs](https://github.com/Datafor-dev/catalogs) · [Pricing](https://datafor.dev/pricing) · [Privacy](https://datafor.dev/privacy)

## License

[MIT](LICENSE). datafor.dev is an independent startup based in Tallinn, Estonia.
