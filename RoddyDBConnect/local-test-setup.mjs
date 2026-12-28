import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handler } from './webhook-handler.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const envCandidates = [
  resolve(scriptDirectory, '.env.localtest'),
  resolve(scriptDirectory, '.env')
];
const endpointName = process.argv[2];

function loadLocalEnvironmentFile() {
  const envFile = envCandidates.find((candidate) => existsSync(candidate));
  if (!envFile) return null;
  const lines = readFileSync(envFile, 'utf8').split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    const name = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (value.startsWith('`')) {
      const block = [value.slice(1)];
      while (!block[block.length - 1].endsWith('`') && index + 1 < lines.length) {
        index += 1;
        block.push(lines[index]);
      }
      const last = block.pop();
      block.push(last.endsWith('`') ? last.slice(0, -1) : last);
      value = block.join('\n');
    }
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[name] === undefined) process.env[name] = value;
  }
  return envFile;
}

function parseJsonEnvironment(name) {
  try {
    return JSON.parse(process.env[name] || '');
  } catch {
    throw new Error(`${name} is missing or is not valid JSON. Check your local env file.`);
  }
}

function printSection(title) {
  console.log(`\n=== ${title} ===`);
}

async function main() {
  const envFile = loadLocalEnvironmentFile();
  console.log('RoddyDBConnect local webhook test');
  console.log(`Config source: ${envFile || 'process environment variables'}`);
  console.log('Mode: local file output to Web_Portfolio/public (no S3 or CloudFront calls)');

  if (!endpointName) {
    throw new Error('Pass the friendly endpoint name, for example: node local-test-setup.mjs projects');
  }

  const endpoints = parseJsonEnvironment('RODDY_ENDPOINTS_JSON');
  const endpointConfig = endpoints[endpointName];
  if (!endpointConfig) {
    throw new Error(`No RODDY_ENDPOINTS_JSON entry named "${endpointName}"`);
  }
  const apiKeys = parseJsonEnvironment('RODDY_API_KEYS_JSON');
  const webhookSecrets = parseJsonEnvironment('RODDY_WEBHOOK_SECRETS_JSON');
  if (!apiKeys[endpointName]) throw new Error(`No API key configured for "${endpointName}"`);
  if (!webhookSecrets[endpointName]) throw new Error(`No webhook secret configured for "${endpointName}"`);
  if (!endpointConfig.endpointId || !endpointConfig.outputKey || !endpointConfig.fields) {
    throw new Error(`The "${endpointName}" endpoint entry needs endpointId, outputKey, and fields`);
  }

  const baseUrl = (process.env.RODDY_API_BASE_URL || '').replace(/\/$/, '');
  if (!baseUrl) throw new Error('RODDY_API_BASE_URL is missing');
  const cacheDirectory = resolve(scriptDirectory, process.env.LOCAL_CACHE_DIR || '../public');
  process.env.MODE = 'LOCAL';
  process.env.LOCAL_CACHE_DIR = cacheDirectory;

  printSection('Configuration selected');
  console.log(`Friendly name: ${endpointName}`);
  console.log(`RoddyDB table endpoint: ${baseUrl}/api/public/tables/${endpointConfig.endpointId}`);
  console.log(`Fields copied: ${Object.entries(endpointConfig.fields)
    .map(([outputName, sourceName]) => `${sourceName} -> ${outputName}`).join(', ')}`);
  console.log(`Expected local output: ${resolve(cacheDirectory, endpointConfig.outputKey)}`);
  console.log('Credentials are present; values are not printed.');

  const payload = {
    event: 'table.test',
    occurredAt: new Date().toISOString(),
    table: { name: endpointName, endpointId: endpointConfig.endpointId }
  };
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', webhookSecrets[endpointName])
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  printSection('Signed local webhook created');
  console.log('Event: table.test');
  console.log('Signature: HMAC-SHA256 using the configured webhook secret');
  console.log('The local handler will validate this signature before fetching the table.');

  printSection('Running webhook handler');
  const result = await handler({
    version: '2.0',
    headers: {
      'content-type': 'application/json',
      'x-roddy-timestamp': timestamp,
      'x-roddy-signature': `sha256=${signature}`
    },
    body: rawBody,
    isBase64Encoded: false,
    requestContext: { requestId: randomBytes(8).toString('hex') }
  });

  printSection('Handler result');
  console.log(`HTTP status: ${result.statusCode}`);
  let resultBody;
  try {
    resultBody = JSON.parse(result.body);
  } catch {
    resultBody = result.body;
  }
  console.log(JSON.stringify(resultBody, null, 2));
  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error('Local handler run failed. Review the detailed handler output above.');
  }
  console.log('\nLocal test completed successfully. Inspect the generated JSON to confirm field names and values.');
}

main().catch((error) => {
  console.error(`\nLocal test setup failed: ${error.message}`);
  process.exitCode = 1;
});

