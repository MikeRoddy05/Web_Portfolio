# RoddyDBConnect template

This folder contains a reusable webhook-to-JSON-cache adapter. `webhook-handler.mjs` verifies a RoddyDB notification, fetches the current public table snapshot, maps only configured fields, downloads configured image/file field values, and writes JSON plus assets. `aws-cache-storage.mjs` handles S3 and optional CloudFront invalidation for deployed use.

## Local test (no AWS)

1. Copy `.env.localtest.example` to `.env.localtest` in this folder. The runner also accepts an existing `.env` here.
2. Replace the endpoint ID, API key, webhook secret, and field names with values from one RoddyDB table.
3. From this folder, run:

   ```sh
   node local-test-setup.mjs projects
   ```

   Replace `projects` with the friendly name configured under `RODDY_ENDPOINTS_JSON`.
4. The setup script creates a valid signed `table.test` webhook locally and invokes the same handler used in AWS. The handler fetches RoddyDB and writes the result to `Web_Portfolio/public/<outputKey>`. For `outputKey` `data/projects.json`, that is `Web_Portfolio/public/data/projects.json`. Downloaded assets go below `Web_Portfolio/public/data/assets/<friendly-name>/`.

This exercises signature validation, the live RoddyDB endpoint request, field mapping, file/image download, and local JSON/file creation. It does not test RoddyDB delivering a webhook over the network or API Gateway. The script never prints credential values. It makes authenticated read-only requests to the configured RoddyDB public table and asset URLs.

`RODDY_API_BASE_URL` is the RoddyDB origin without a trailing slash. `RODDY_ENDPOINTS_JSON` is keyed by friendly names; each entry has the random `endpointId`, an `outputKey`, and a `fields` object mapping output JSON property names to exact RoddyDB field names. Only mapped fields are included. `RODDY_API_KEYS_JSON` and `RODDY_WEBHOOK_SECRETS_JSON` use those same friendly names. `LOCAL_CACHE_DIR` defaults to `../public` relative to this folder.

For fields whose RoddyDB type is `Image` or `File`, the handler downloads the field's URL, stores the bytes under `data/assets/<friendly-name>/`, and replaces the JSON URL with a site-relative path such as `/data/assets/projects/<hash>-cover.png`. Other field types pass through unchanged. Asset downloads are restricted to the RoddyDB hostname by default. If a table intentionally points to files on another host, add that exact hostname to comma-separated `ASSET_ALLOWED_HOSTS`; only explicitly listed hosts are accepted.

The content hash in each asset filename changes when the downloaded bytes change. Older hashed assets are left in place for now, so existing pages cannot be broken by an update; they can be cleaned up separately later.

## Local and production paths

Locally, Vite serves files inside `public/` from the site root, so `public/data/projects.json` is requested by the browser as `/data/projects.json`. During a Vite production build, the contents of `public/` are copied to the build output root. The matching S3 object key is therefore `data/projects.json` (without the `public/` prefix). Keep `outputKey` the same for local and production.

## Deployed AWS use

When ready for AWS, deploy `webhook-handler.mjs` and `aws-cache-storage.mjs` with the AWS SDK v3 packages. Set `CACHE_MODE` to anything except `local` (or leave it unset), configure `PORTFOLIO_BUCKET`, provide S3 write permission, and optionally provide CloudFront invalidation permission. Set each RoddyDB webhook receiver to the deployed HTTPS Lambda/API Gateway URL.

## Files

- `webhook-handler.mjs` handles webhook verification, table fetch, mapping, file/image download, and local or AWS cache selection.
- `local-test-setup.mjs` creates a signed sample notification and runs the handler locally.
- `.env.localtest.example` is a template; copy it to `.env.localtest` and fill in real values.
- `.gitignore` ignores local env files and the previous scratch cache folder.
- `aws-cache-storage.mjs` uploads generated JSON and assets to S3 and optionally invalidates CloudFront for changed JSON.
