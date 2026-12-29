import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';

const MAX_CLOCK_SKEW_SECONDS = 5 * 60;
const SUPPORTED_EVENTS = new Set([
  'table.test',
  'table.updated',
  'table.record.created',
  'table.record.updated',
  'table.record.deleted'
]);

function readJsonEnvironment(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${name} must be a JSON object`);
  }
  return parsed;
}

function getRawBody(event) {
  if (typeof event.body !== 'string') return '';
  return event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
}

function getHeader(headers, name) {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function verifyWebhook(rawBody, headers, secret) {
  const timestampText = getHeader(headers, 'x-roddy-timestamp');
  const signatureHeader = getHeader(headers, 'x-roddy-signature');
  const timestamp = Number(timestampText);
  const supplied = typeof signatureHeader === 'string'
    ? signatureHeader.match(/^sha256=([a-f0-9]{64})$/i)?.[1]
    : undefined;

  if (!Number.isInteger(timestamp) || !supplied) return false;
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > MAX_CLOCK_SKEW_SECONDS) return false;

  const expected = createHmac('sha256', secret)
    .update(`${timestampText}.${rawBody}`)
    .digest();
  const actual = Buffer.from(supplied, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function findEndpointConfig(endpoints, endpointId) {
  const matches = Object.entries(endpoints)
    .filter(([, config]) => config?.endpointId === endpointId);
  if (matches.length > 1) {
    throw new Error(`Endpoint ID ${endpointId} is configured more than once`);
  }
  return matches[0] || null;
}

function safeFileName(value) {
  let name = String(value || 'asset.bin');
  try { name = decodeURIComponent(name); } catch {}
  name = basename(name).normalize('NFKD').replace(/[^a-zA-Z0-9._-]/g, '_');
  return name.slice(0, 120) || 'asset.bin';
}

function extensionForContentType(contentType) {
  const extensions = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'application/pdf': '.pdf',
    'text/plain': '.txt'
  };
  return extensions[contentType?.split(';')[0].trim().toLowerCase()] || '';
}

function allowedAssetHosts(baseUrl) {
  const configured = (process.env.ASSET_ALLOWED_HOSTS || '')
    .split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
  return new Set(configured.length ? configured : [new URL(baseUrl).hostname.toLowerCase()]);
}

async function downloadAsset({ value, baseUrl, endpointName, bucket, downloadedAssets }) {
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value);
  const sourceUrl = typeof value === 'string' ? value : value?.url;
  if (typeof sourceUrl !== 'string' || !sourceUrl.trim()) return value;

  const remoteUrl = new URL(sourceUrl, baseUrl);
  if (!['http:', 'https:'].includes(remoteUrl.protocol)) {
    throw new Error(`Unsupported asset URL protocol for ${endpointName}`);
  }
  if (!allowedAssetHosts(baseUrl).has(remoteUrl.hostname.toLowerCase())) {
    throw new Error(`Asset host ${remoteUrl.hostname} is not allowed. Add it to ASSET_ALLOWED_HOSTS if expected.`);
  }

  const response = await fetch(remoteUrl, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) {
    throw new Error(`Asset download returned HTTP ${response.status} for ${remoteUrl.pathname}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  const contentHash = createHash('sha256').update(bytes).digest('hex').slice(0, 20);
  const urlName = remoteUrl.pathname.split('/').filter(Boolean).pop() || 'asset';
  let fileName = safeFileName(isObject && value.name ? value.name : urlName);
  if (!fileName.includes('.')) fileName += extensionForContentType(contentType) || '.bin';
  const key = `data/assets/${endpointName}/${contentHash}-${fileName}`;
  const cachePath = `/${key}`;

  if (!downloadedAssets.has(key)) {
    await writeAsset({ bucket, key, body: bytes, contentType });
    downloadedAssets.add(key);
    console.info(`[RoddyDBConnect] Downloaded asset ${remoteUrl.pathname} -> ${cachePath} (${bytes.length} bytes, ${contentType})`);
  }
  return isObject ? { ...value, url: cachePath } : cachePath;
}

async function mapRecord(record, endpointConfig, fieldTypes, context) {
  const values = record?.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error(`RoddyDB record ${record?.id ?? '(unknown)'} has no values object`);
  }

  const output = {};
  for (const [outputName, sourceName] of Object.entries(endpointConfig.fields || {})) {
    const value = values[sourceName] ?? null;
    const fieldType = String(fieldTypes.get(sourceName) || '').toLowerCase();
    if (value !== null && ['image', 'file'].includes(fieldType)) {
      output[outputName] = await downloadAsset({ value, ...context });
    } else {
      output[outputName] = value;
    }
  }
  return output;
}

async function writeLocalFile(key, body) {
  const root = resolve(process.env.LOCAL_CACHE_DIR || '../public');
  const target = resolve(root, key);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error(`Cache output key escapes the local cache folder: ${key}`);
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, body);
  return target;
}

async function writeJsonCache({ bucket, key, body, distributionId }) {
  if (process.env.CACHE_MODE === 'local') return writeLocalFile(key, body);
  const { writeJsonCache: writeAwsJsonCache } = await import('./aws-cache-storage.mjs');
  await writeAwsJsonCache({ bucket, key, body, distributionId });
  return `s3://${bucket}/${key}`;
}

async function writeAsset({ bucket, key, body, contentType }) {
  if (process.env.CACHE_MODE === 'local') return writeLocalFile(key, body);
  const { writeAssetCache } = await import('./aws-cache-storage.mjs');
  await writeAssetCache({ bucket, key, body, contentType });
  return `s3://${bucket}/${key}`;
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  };
}

/** AWS Lambda entry point; also used directly by local-test-setup.mjs. */
export async function handler(event) {
  try {
    const mode = process.env.MODE
      ? process.env.MODE.trim().toUpperCase()
      : (process.env.CACHE_MODE || '').toLowerCase() === 'local'
        ? 'LOCAL'
        : 'PRODUCTION';
    if (mode && !['LOCAL', 'PRODUCTION'].includes(mode)) {
      throw new Error('MODE must be LOCAL or PRODUCTION');
    }
    process.env.CACHE_MODE = mode === 'LOCAL' ? 'local' : 'production';

    const rawBody = getRawBody(event);
    if (!rawBody) return response(400, { error: 'Missing webhook body' });

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return response(400, { error: 'Invalid JSON body' });
    }

    const endpointId = payload?.table?.endpointId;
    if (typeof endpointId !== 'string' || !endpointId) {
      return response(400, { error: 'Webhook did not include a table endpoint ID' });
    }

    const endpoints = readJsonEnvironment('RODDY_ENDPOINTS_JSON');
    const match = findEndpointConfig(endpoints, endpointId);
    if (!match) return response(404, { error: 'No cache configuration for this endpoint' });
    const [endpointName, endpointConfig] = match;

    const apiKeys = readJsonEnvironment('RODDY_API_KEYS_JSON');
    const webhookSecrets = readJsonEnvironment('RODDY_WEBHOOK_SECRETS_JSON');
    const apiKey = apiKeys[endpointName];
    const webhookSecret = webhookSecrets[endpointName];
    if (!apiKey || !webhookSecret) {
      throw new Error(`Missing API key or webhook secret for endpoint configuration: ${endpointName}`);
    }
    if (!verifyWebhook(rawBody, event.headers, webhookSecret)) {
      return response(401, { error: 'Webhook signature is invalid or expired' });
    }
    if (!SUPPORTED_EVENTS.has(payload.event)) {
      return response(202, { ignored: true, event: payload.event });
    }

    const bucket = process.env.PORTFOLIO_BUCKET;
    if (process.env.CACHE_MODE !== 'local' && !bucket) {
      throw new Error('Missing required environment variable: PORTFOLIO_BUCKET');
    }
    if (!endpointConfig.outputKey || !endpointConfig.fields ||
        typeof endpointConfig.fields !== 'object' || Array.isArray(endpointConfig.fields)) {
      throw new Error(`Incomplete output or fields configuration for endpoint: ${endpointName}`);
    }

    console.info(`[RoddyDBConnect] Signature verified for ${endpointName} (${payload.event})`);
    const baseUrl = (process.env.RODDY_API_BASE_URL || '').replace(/\/$/, '');
    if (!baseUrl) throw new Error('Missing required environment variable: RODDY_API_BASE_URL');
    const tableUrl = `${baseUrl}/api/public/tables/${encodeURIComponent(endpointId)}`;
    console.info(`[RoddyDBConnect] Fetching the current table snapshot from ${tableUrl}`);
    const tableResponse = await fetch(tableUrl, {
      headers: { 'X-API-Key': apiKey },
      signal: AbortSignal.timeout(15000)
    });
    if (!tableResponse.ok) {
      throw new Error(`RoddyDB table fetch returned HTTP ${tableResponse.status}`);
    }

    const tableData = await tableResponse.json();
    if (!Array.isArray(tableData?.table?.records)) {
      throw new Error('RoddyDB response did not contain table.records');
    }
    const fieldTypes = new Map((tableData.table.fields || []).map((field) => [field.name, field.type]));
    const downloadedAssets = new Set();
    const context = { baseUrl, endpointName, bucket, downloadedAssets };
    const output = [];
    for (const record of tableData.table.records) {
      output.push(await mapRecord(record, endpointConfig, fieldTypes, context));
    }
    const json = `${JSON.stringify(output, null, 2)}\n`;
    console.info(`[RoddyDBConnect] Mapped ${output.length} records using ${Object.keys(endpointConfig.fields).length} configured fields`);

    const writtenTo = await writeJsonCache({
      bucket,
      key: endpointConfig.outputKey,
      body: json,
      distributionId: process.env.CLOUDFRONT_DISTRIBUTION_ID
    });
    console.info(`[RoddyDBConnect] Cache written to ${writtenTo}`);

    return response(200, {
      updated: true,
      endpoint: endpointName,
      event: payload.event,
      key: endpointConfig.outputKey,
      recordCount: output.length,
      storage: process.env.CACHE_MODE === 'local' ? 'local' : 's3',
      writtenTo,
      downloadedAssetCount: downloadedAssets.size
    });
  } catch (error) {
    console.error('[RoddyDBConnect] Cache update failed:', error);
    return response(500, { error: 'RoddyDB cache update failed', detail: error.message });
  }
}
