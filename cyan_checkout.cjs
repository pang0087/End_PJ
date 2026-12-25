'use strict';

// Standalone seller-side Cyan sandbox checkout example.
// Scope: create one sandbox payment link, return an HTTP 402 MCP response,
// and read sandbox link status. This module never grants credits and never
// resumes a tool call. It only talks to HTTPS sandbox.api.cyan.cash.
//
// The injected order store must be durable in production. It must provide:
//   getOrderLink(orderId) -> { linkId, url } | null
//   getOrderByLinkId(linkId) -> orderId | null
//   bindOrderLink(orderId, { linkId, url }) -> binding
// The store must atomically enforce one unique link ID per order and one order
// per link ID (for example with unique database constraints).

const https = require('node:https');

const SANDBOX_ORIGIN = 'https://sandbox.api.cyan.cash';
const SANDBOX_API_HOST = 'sandbox.api.cyan.cash';
const EXPECTED_AMOUNT = 4900;
const EXPECTED_CURRENCY = 'USD';
const EXPECTED_DESCRIPTION = '100 credits';
const PRICE_LABEL = '$49.00 USD';
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 120000;
const MAX_RESPONSE_CHARS = 1024 * 1024;
const LINK_ID_PATTERN = /^[A-Za-z0-9._-]{1,200}$/;
const ORDER_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

class CheckoutError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CheckoutError';
    this.code = code;
  }
}

function isValidLinkId(linkId) {
  return typeof linkId === 'string' && LINK_ID_PATTERN.test(linkId);
}

// Accept only an HTTPS cyan.cash subdomain URL whose path is exactly /<id>.
// Credentials and custom ports are rejected. The query string is kept as is.
function validateSandboxPayUrl(rawUrl, linkId) {
  if (!isValidLinkId(linkId)) return false;
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  if (parsed.port !== '') return false;
  if (parsed.hostname === 'cyan.cash' || !parsed.hostname.endsWith('.cyan.cash')) {
    return false;
  }
  if (parsed.hostname.startsWith('.') || parsed.hostname.endsWith('.')) {
    return false;
  }
  if (parsed.pathname !== '/' + linkId) return false;
  return true;
}

function normalizeOrderId(orderId) {
  if (typeof orderId !== 'string') {
    throw new CheckoutError('INVALID_ORDER', 'Order ID is required');
  }
  const trimmed = orderId.trim();
  if (!ORDER_ID_PATTERN.test(trimmed)) {
    throw new CheckoutError('INVALID_ORDER', 'Order ID is required');
  }
  return trimmed;
}

function normalizeTimeout(timeoutMs) {
  if (timeoutMs === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new CheckoutError('INVALID_TIMEOUT', 'Timeout must be a positive integer');
  }
  return timeoutMs;
}

function resolveApiKey(apiKey) {
  const value = apiKey !== undefined ? apiKey : process.env.CYAN_API_KEY;
  if (typeof value !== 'string' || value.trim() === '' || /[\r\n]/.test(value)) {
    throw new CheckoutError('CYAN_KEY_MISSING', 'Cyan sandbox API key is not configured');
  }
  return value.trim();
}

function resolveHttp(http) {
  const selected = http !== undefined ? http : defaultHttp;
  if (typeof selected !== 'function') {
    throw new CheckoutError('INVALID_HTTP', 'HTTP client must be a function');
  }
  return selected;
}

function requireStore(store) {
  if (
    !store ||
    typeof store.getOrderLink !== 'function' ||
    typeof store.getOrderByLinkId !== 'function' ||
    typeof store.bindOrderLink !== 'function'
  ) {
    throw new CheckoutError('INVALID_STORE', 'A durable order store is required');
  }
  return store;
}

function buildIdempotencyKey(orderId) {
  return `cyan-sandbox-checkout-${orderId}`;
}

function assertSandboxApiEndpoint(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== SANDBOX_API_HOST ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed');
  }
}// Default transport uses Node HTTPS only, has a timeout, and never follows
// redirects. Errors are generic and never include response bodies or auth.
function defaultHttp({ method, url, headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      reject(new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed'));
      return;
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== SANDBOX_API_HOST ||
      parsed.port !== '' ||
      parsed.username !== '' ||
      parsed.password !== ''
    ) {
      reject(new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed'));
      return;
    }

    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    const fail = () => {
      finish(reject, new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed'));
    };

    const req = https.request(
      {
        protocol: 'https:',
        hostname: parsed.hostname,
        port: 443,
        path: parsed.pathname + parsed.search,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
          if (raw.length > MAX_RESPONSE_CHARS) {
            req.destroy();
            fail();
          }
        });
        res.on('end', () => {
          let parsedBody = null;
          try {
            parsedBody = raw ? JSON.parse(raw) : null;
          } catch {
            parsedBody = null;
          }
          finish(resolve, { status: res.statusCode, body: parsedBody });
        });
        res.on('error', fail);
      }
    );

    req.on('timeout', () => {
      req.destroy();
      finish(reject, new CheckoutError('CYAN_TIMEOUT', 'Cyan sandbox request timed out'));
    });
    req.on('error', fail);

    if (body !== undefined && body !== null) {
      req.write(body);
    }
    req.end();
  });
}

async function requestJson({ http, method, url, headers, body, timeoutMs }) {
  assertSandboxApiEndpoint(url);
  let response;
  try {
    response = await http({ method, url, headers, body, timeoutMs, redirect: 'manual' });
  } catch (err) {
    if (err instanceof CheckoutError) throw err;
    throw new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed');
  }

  const status = response && response.status;
  if (!Number.isInteger(status)) {
    throw new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed');
  }
  if (status === 401) {
    throw new CheckoutError('CYAN_AUTH_FAILED', 'Cyan sandbox authorization failed');
  }
  if (status === 403) {
    throw new CheckoutError('CYAN_FORBIDDEN', 'Cyan sandbox request was rejected');
  }
  if (status === 429) {
    throw new CheckoutError('CYAN_RATE_LIMITED', 'Cyan sandbox rate limit reached');
  }
  if (status < 200 || status >= 300) {
    throw new CheckoutError('CYAN_REQUEST_FAILED', 'Cyan sandbox request failed');
  }

  let payload = response.body;
  if (typeof payload === 'string') {
    try {
      payload = payload.length > 0 ? JSON.parse(payload) : null;
    } catch {
      payload = null;
    }
  }
  return payload;
}

function validateCreatedLink(link) {
  if (!link || typeof link !== 'object' || Array.isArray(link)) {
    throw new CheckoutError('CYAN_INVALID_LINK', 'Cyan sandbox returned an invalid payment link');
  }
  if (!isValidLinkId(link.id)) {
    throw new CheckoutError('CYAN_INVALID_LINK', 'Cyan sandbox returned an invalid payment link');
  }
  if (link.amount !== EXPECTED_AMOUNT) {
    throw new CheckoutError('CYAN_INVALID_LINK', 'Cyan sandbox returned an invalid payment link');
  }
  if (link.description !== EXPECTED_DESCRIPTION) {
    throw new CheckoutError('CYAN_INVALID_LINK', 'Cyan sandbox returned an invalid payment link');
  }
  if (link.currency !== EXPECTED_CURRENCY) {
    throw new CheckoutError('CYAN_INVALID_LINK', 'Cyan sandbox returned an invalid payment link');
  }
  if (!validateSandboxPayUrl(link.url, link.id)) {
    throw new CheckoutError('CYAN_INVALID_LINK', 'Cyan sandbox returned an invalid payment link');
  }
  return { linkId: link.id, url: link.url };
}
async function readOrderLink(store, orderId) {
  try {
    return await store.getOrderLink(orderId);
  } catch {
    throw new CheckoutError('CYAN_STORE_FAILED', 'Order store request failed');
  }
}

async function readOrderByLinkId(store, linkId) {
  try {
    return await store.getOrderByLinkId(linkId);
  } catch {
    throw new CheckoutError('CYAN_STORE_FAILED', 'Order store request failed');
  }
}

async function bindOrderLink(store, orderId, binding) {
  try {
    return await store.bindOrderLink(orderId, binding);
  } catch (err) {
    if (err instanceof CheckoutError) throw err;
    throw new CheckoutError('CYAN_BIND_FAILED', 'Payment link could not be bound to this order');
  }
}

function isValidBinding(binding) {
  return (
    binding &&
    typeof binding === 'object' &&
    isValidLinkId(binding.linkId) &&
    validateSandboxPayUrl(binding.url, binding.linkId)
  );
}

// Create one sandbox payment link for an order, or reuse the stored binding.
// A repeated call for the same order never sends another POST.
async function createCheckoutLink(options = {}) {
  const orderId = normalizeOrderId(options.orderId);
  const store = requireStore(options.store);
  const http = resolveHttp(options.http);
  const timeoutMs = normalizeTimeout(options.timeoutMs);

  const existing = await readOrderLink(store, orderId);
  if (existing) {
    if (!isValidBinding(existing)) {
      throw new CheckoutError('CYAN_INVALID_LINK', 'Stored payment link is invalid');
    }
    const owner = await readOrderByLinkId(store, existing.linkId);
    if (owner !== orderId) {
      throw new CheckoutError('CYAN_LINK_CONFLICT', 'Payment link is already bound to another order');
    }
    return {
      linkId: existing.linkId,
      url: existing.url,
      amount: EXPECTED_AMOUNT,
      currency: EXPECTED_CURRENCY,
      priceLabel: PRICE_LABEL,
      reused: true,
    };
  }

  const apiKey = resolveApiKey(options.apiKey);
  const idempotencyKey = buildIdempotencyKey(orderId);
  const rawBody = JSON.stringify({
    amount: EXPECTED_AMOUNT,
    description: EXPECTED_DESCRIPTION,
  });
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'Idempotency-Key': idempotencyKey,
  };

  const link = await requestJson({
    http,
    method: 'POST',
    url: `${SANDBOX_ORIGIN}/v1/payment-links`,
    headers,
    body: rawBody,
    timeoutMs,
  });

  const binding = validateCreatedLink(link);
  const owner = await readOrderByLinkId(store, binding.linkId);
  if (owner !== null && owner !== undefined && owner !== orderId) {
    throw new CheckoutError('CYAN_LINK_CONFLICT', 'Payment link is already bound to another order');
  }
  await bindOrderLink(store, orderId, binding);

  const stored = await readOrderLink(store, orderId);
  if (!stored || stored.linkId !== binding.linkId || stored.url !== binding.url) {
    throw new CheckoutError('CYAN_BIND_FAILED', 'Payment link could not be bound to this order');
  }

  return {
    linkId: binding.linkId,
    url: binding.url,
    amount: EXPECTED_AMOUNT,
    currency: EXPECTED_CURRENCY,
    priceLabel: PRICE_LABEL,
    reused: false,
  };
}

function pausedResult(reason) {
  return {
    state: 'paused',
    reason,
    sandboxPaymentVerified: false,
    creditsGranted: false,
    resumeTool: false,
  };
}
// Return an HTTP 402 MCP response with the exact sandbox link and test price.
// Free quota, 401, 403, and 429 never return a link.
async function paidQuotaResponse(options = {}) {
  const quota = options.quota === undefined ? 'paid' : options.quota;
  if (quota === 'free') {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      mcp: {
        content: [{ type: 'text', text: 'Free quota is still available. No payment link was created.' }],
        structuredContent: {
          paymentRequired: false,
          checkout: null,
        },
      },
    };
  }
  if (quota !== 'paid') {
    throw new CheckoutError('INVALID_QUOTA', 'Quota must be "free" or "paid"');
  }

  let link;
  try {
    link = await createCheckoutLink(options);
  } catch {
    return {
      statusCode: 503,
      headers: { 'Content-Type': 'application/json' },
      mcp: {
        content: [
          {
            type: 'text',
            text: 'Checkout is temporarily unavailable. No payment link was created.',
          },
        ],
        structuredContent: {
          paymentRequired: true,
          testMode: true,
          price: {
            amount: EXPECTED_AMOUNT,
            currency: EXPECTED_CURRENCY,
            display: PRICE_LABEL,
          },
          checkout: null,
        },
      },
    };
  }

  return {
    statusCode: 402,
    headers: { 'Content-Type': 'application/json' },
    mcp: {
      content: [
        {
          type: 'text',
          text:
            `Payment required for 100 credits. Test price: ${PRICE_LABEL}. ` +
            `Pay with the Cyan sandbox link: ${link.url}`,
        },
      ],
      structuredContent: {
        paymentRequired: true,
        testMode: true,
        price: {
          amount: EXPECTED_AMOUNT,
          currency: EXPECTED_CURRENCY,
          display: PRICE_LABEL,
        },
        checkout: {
          id: link.linkId,
          url: link.url,
        },
      },
    },
  };
}

function reasonForCheckError(err) {
  if (!(err instanceof CheckoutError)) return 'unavailable';
  switch (err.code) {
    case 'CYAN_AUTH_FAILED':
      return 'auth_failed';
    case 'CYAN_FORBIDDEN':
      return 'forbidden';
    case 'CYAN_RATE_LIMITED':
      return 'rate_limited';
    case 'CYAN_TIMEOUT':
      return 'timeout';
    case 'CYAN_INVALID_LINK':
      return 'mismatch';
    default:
      return 'unavailable';
  }
}

// Check one bound sandbox link with GET /v1/payment-links/{id}.
// Only a matching paid link verifies a sandbox payment. Credits are never
// granted and the original tool call is never resumed here.
async function checkSandboxPayment(options = {}) {
  const orderId = normalizeOrderId(options.orderId);
  const store = requireStore(options.store);
  const http = resolveHttp(options.http);
  const timeoutMs = normalizeTimeout(options.timeoutMs);

  let binding;
  let owner;
  try {
    binding = await readOrderLink(store, orderId);
    if (!binding) return pausedResult('unbound');
    if (!isValidBinding(binding)) return pausedResult('invalid_binding');
    owner = await readOrderByLinkId(store, binding.linkId);
  } catch (err) {
    return pausedResult(reasonForCheckError(err));
  }
  if (owner !== orderId) return pausedResult('link_bound_to_another_order');

  let apiKey;
  try {
    apiKey = resolveApiKey(options.apiKey);
  } catch (err) {
    return pausedResult(reasonForCheckError(err));
  }

  const url = `${SANDBOX_ORIGIN}/v1/payment-links/${encodeURIComponent(binding.linkId)}`;
  let link;
  try {
    link = await requestJson({
      http,
      method: 'GET',
      url,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      timeoutMs,
    });
  } catch (err) {
    return pausedResult(reasonForCheckError(err));
  }

  if (!link || typeof link !== 'object' || Array.isArray(link)) {
    return pausedResult('mismatch');
  }
  if (
    link.id !== binding.linkId ||
    link.amount !== EXPECTED_AMOUNT ||
    link.description !== EXPECTED_DESCRIPTION ||
    link.currency !== EXPECTED_CURRENCY ||
    link.url !== binding.url ||
    !validateSandboxPayUrl(link.url, binding.linkId)
  ) {
    return pausedResult('mismatch');
  }

  if (link.status === 'paid') {
    return {
      state: 'verified',
      reason: 'paid',
      sandboxPaymentVerified: true,
      creditsGranted: false,
      resumeTool: false,
      linkId: binding.linkId,
      url: binding.url,
    };
  }
  if (link.status === 'pending' || link.status === 'processing' || link.status === 'canceled') {
    return pausedResult(link.status);
  }
  return pausedResult('unknown_status');
}
// ---------------------------------------------------------------------------
// Offline self-test
// ---------------------------------------------------------------------------

const assert = require('node:assert/strict');

const TEST_API_KEY = 'sandbox-test-placeholder-not-a-key';
const TEST_ORDER_ID = 'lab_order_1';
const TEST_LINK_ID = 'pl_lab_order_1';
const TEST_LINK_URL = 'https://pay.cyan.cash/pl_lab_order_1?payment_methods=card,bank';
const EXACT_BODY = '{"amount":4900,"description":"100 credits"}';

function makePaymentLink(overrides = {}) {
  return {
    id: TEST_LINK_ID,
    amount: 4900,
    currency: 'USD',
    description: '100 credits',
    customer_name: null,
    status: 'pending',
    url: TEST_LINK_URL,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createFakeStore() {
  const byOrder = new Map();
  const byLink = new Map();
  return {
    async getOrderLink(orderId) {
      return byOrder.get(orderId) || null;
    },
    async getOrderByLinkId(linkId) {
      return byLink.get(linkId) || null;
    },
    async bindOrderLink(orderId, link) {
      if (byOrder.has(orderId)) {
        const current = byOrder.get(orderId);
        if (current.linkId !== link.linkId || current.url !== link.url) {
          throw new Error('order already bound to another link');
        }
        return current;
      }
      if (byLink.has(link.linkId) && byLink.get(link.linkId) !== orderId) {
        throw new Error('link already bound to another order');
      }
      const copy = { linkId: link.linkId, url: link.url };
      byOrder.set(orderId, copy);
      byLink.set(link.linkId, orderId);
      return copy;
    },
  };
}

function createFakeHttp(handler) {
  const calls = [];
  async function http(request) {
    const call = {
      method: request.method,
      url: request.url,
      headers: { ...request.headers },
      body: request.body,
      timeoutMs: request.timeoutMs,
      redirect: request.redirect,
    };
    calls.push(call);
    return handler(call, calls.length);
  }
  return { http, calls };
}

async function runSelfTest() {
  let passed = 0;
  const test = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`ok ${passed} - ${name}`);
  };

  try {
    await test('sandbox pay URL validation keeps exact path and query', async () => {
      assert.equal(validateSandboxPayUrl(TEST_LINK_URL, TEST_LINK_ID), true);
      assert.equal(validateSandboxPayUrl('https://pay.cyan.cash/pl_lab_order_1', TEST_LINK_ID), true);
      const invalidUrls = [
        'http://pay.cyan.cash/pl_lab_order_1',
        'https://cyan.cash/pl_lab_order_1',
        'https://pay.cyan.cash.evil.example/pl_lab_order_1',
        'https://notcyan.cash/pl_lab_order_1',
        'https://user:pass@pay.cyan.cash/pl_lab_order_1',
        'https://pay.cyan.cash:8443/pl_lab_order_1',
        'https://pay.cyan.cash/pl_lab_order_2',
        'https://pay.cyan.cash/pl_lab_order_1/extra',
        'https://pay.cyan.cash/',
        '',
        null,
      ];
      for (const candidate of invalidUrls) {
        assert.equal(
          validateSandboxPayUrl(candidate, TEST_LINK_ID),
          false,
          `should reject ${String(candidate)}`
        );
      }
      assert.equal(validateSandboxPayUrl(TEST_LINK_URL, 'bad/id'), false);
    });
    await test('create sends exact two-field request and reuses bound link', async () => {
      const store = createFakeStore();
      const fake = createFakeHttp(async () => ({ status: 201, body: makePaymentLink() }));
      const created = await createCheckoutLink({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
        timeoutMs: 1234,
      });

      assert.equal(fake.calls.length, 1);
      const call = fake.calls[0];
      assert.equal(call.method, 'POST');
      assert.equal(call.url, 'https://sandbox.api.cyan.cash/v1/payment-links');
      assert.equal(call.headers.Authorization, `Bearer ${TEST_API_KEY}`);
      assert.equal(call.headers['Content-Type'], 'application/json');
      assert.equal(call.headers['Idempotency-Key'], 'cyan-sandbox-checkout-lab_order_1');
      assert.equal(call.body, EXACT_BODY);
      assert.deepEqual(Object.keys(JSON.parse(call.body)), ['amount', 'description']);
      assert.equal(call.timeoutMs, 1234);
      assert.equal(call.redirect, 'manual');

      assert.equal(created.linkId, TEST_LINK_ID);
      assert.equal(created.url, TEST_LINK_URL);
      assert.equal(created.amount, 4900);
      assert.equal(created.currency, 'USD');
      assert.equal(created.priceLabel, '$49.00 USD');
      assert.equal(created.reused, false);
      assert.deepEqual(await store.getOrderLink(TEST_ORDER_ID), {
        linkId: TEST_LINK_ID,
        url: TEST_LINK_URL,
      });
      assert.equal(await store.getOrderByLinkId(TEST_LINK_ID), TEST_ORDER_ID);

      const reused = await createCheckoutLink({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      assert.equal(fake.calls.length, 1);
      assert.equal(reused.reused, true);
      assert.equal(reused.linkId, TEST_LINK_ID);
      assert.equal(reused.url, TEST_LINK_URL);
    });

    await test('timeout retry keeps same body and Idempotency-Key', async () => {
      const store = createFakeStore();
      let attempt = 0;
      const fake = createFakeHttp(async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('simulated timeout with secret marker');
        }
        return { status: 201, body: makePaymentLink() };
      });

      let caught = null;
      try {
        await createCheckoutLink({
          orderId: TEST_ORDER_ID,
          http: fake.http,
          store,
          apiKey: TEST_API_KEY,
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof CheckoutError);
      assert.equal(caught.code, 'CYAN_REQUEST_FAILED');
      assert.equal(caught.message, 'Cyan sandbox request failed');
      assert.equal(caught.message.includes('secret marker'), false);
      assert.equal(caught.message.includes(TEST_API_KEY), false);
      assert.equal(await store.getOrderLink(TEST_ORDER_ID), null);

      const created = await createCheckoutLink({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      assert.equal(fake.calls.length, 2);
      assert.equal(fake.calls[0].method, 'POST');
      assert.equal(fake.calls[1].method, 'POST');
      assert.equal(fake.calls[0].body, EXACT_BODY);
      assert.equal(fake.calls[1].body, fake.calls[0].body);
      assert.equal(
        fake.calls[0].headers['Idempotency-Key'],
        fake.calls[1].headers['Idempotency-Key']
      );
      assert.equal(created.linkId, TEST_LINK_ID);

      const reused = await createCheckoutLink({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      assert.equal(fake.calls.length, 2);
      assert.equal(reused.reused, true);
    });

    await test('reject a link already bound to another order', async () => {
      const store = createFakeStore();
      await store.bindOrderLink('order-1', { linkId: TEST_LINK_ID, url: TEST_LINK_URL });
      const fake = createFakeHttp(async () => ({ status: 201, body: makePaymentLink() }));

      let caught = null;
      try {
        await createCheckoutLink({
          orderId: 'order-2',
          http: fake.http,
          store,
          apiKey: TEST_API_KEY,
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof CheckoutError);
      assert.equal(caught.code, 'CYAN_LINK_CONFLICT');
      assert.equal(caught.message, 'Payment link is already bound to another order');
      assert.equal(fake.calls.length, 1);
      assert.equal(await store.getOrderLink('order-2'), null);
    });

    for (const status of [401, 403, 429]) {
      await test(`no link on Cyan status ${status}`, async () => {
        const store = createFakeStore();
        const fake = createFakeHttp(async () => ({
          status,
          body: {
            error: 'upstream-body-marker',
            authorization: `Bearer ${TEST_API_KEY}`,
          },
        }));

        let caught = null;
        try {
          await createCheckoutLink({
            orderId: TEST_ORDER_ID,
            http: fake.http,
            store,
            apiKey: TEST_API_KEY,
          });
        } catch (err) {
          caught = err;
        }
        assert.ok(caught instanceof CheckoutError);
        assert.equal(caught.message.includes('upstream-body-marker'), false);
        assert.equal(caught.message.includes(TEST_API_KEY), false);
        assert.equal(caught.message.includes('Bearer'), false);
        assert.equal(await store.getOrderLink(TEST_ORDER_ID), null);

        const resp = await paidQuotaResponse({
          orderId: TEST_ORDER_ID,
          quota: 'paid',
          http: fake.http,
          store,
          apiKey: TEST_API_KEY,
        });
        assert.equal(resp.statusCode, 503);
        assert.equal(resp.mcp.structuredContent.checkout, null);
        const serialized = JSON.stringify(resp);
        assert.equal(serialized.includes(TEST_LINK_ID), false);
        assert.equal(serialized.includes(TEST_LINK_URL), false);
        assert.equal(serialized.includes('upstream-body-marker'), false);
        assert.equal(serialized.includes(TEST_API_KEY), false);
        assert.equal(serialized.includes('Bearer'), false);
        assert.equal(await store.getOrderLink(TEST_ORDER_ID), null);
      });
    }
    await test('free quota returns no link and makes no request', async () => {
      const store = createFakeStore();
      const fake = createFakeHttp(async () => {
        throw new Error('HTTP must not be called for a free limit');
      });
      const resp = await paidQuotaResponse({
        orderId: TEST_ORDER_ID,
        quota: 'free',
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      assert.equal(fake.calls.length, 0);
      assert.equal(resp.statusCode, 200);
      assert.equal(resp.mcp.structuredContent.paymentRequired, false);
      assert.equal(resp.mcp.structuredContent.checkout, null);
      const serialized = JSON.stringify(resp);
      assert.equal(serialized.includes(TEST_LINK_ID), false);
      assert.equal(serialized.includes(TEST_LINK_URL), false);
    });

    await test('paid quota returns 402 with exact link and $49.00 USD test price', async () => {
      const store = createFakeStore();
      const fake = createFakeHttp(async () => ({ status: 201, body: makePaymentLink() }));
      const resp = await paidQuotaResponse({
        orderId: TEST_ORDER_ID,
        quota: 'paid',
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      assert.equal(fake.calls.length, 1);
      assert.equal(fake.calls[0].method, 'POST');
      assert.equal(resp.statusCode, 402);
      assert.equal(resp.mcp.content[0].type, 'text');
      assert.equal(resp.mcp.content[0].text.includes(TEST_LINK_URL), true);
      assert.equal(resp.mcp.content[0].text.includes('$49.00 USD'), true);
      assert.deepEqual(resp.mcp.structuredContent.price, {
        amount: 4900,
        currency: 'USD',
        display: '$49.00 USD',
      });
      assert.deepEqual(resp.mcp.structuredContent.checkout, {
        id: TEST_LINK_ID,
        url: TEST_LINK_URL,
      });
      assert.equal(resp.mcp.structuredContent.testMode, true);
      assert.equal(JSON.stringify(resp).includes(TEST_API_KEY), false);
    });

    await test('missing API key creates no link and makes no request', async () => {
      const store = createFakeStore();
      const fake = createFakeHttp(async () => {
        throw new Error('HTTP must not be called without a key');
      });
      let caught = null;
      try {
        await createCheckoutLink({
          orderId: TEST_ORDER_ID,
          http: fake.http,
          store,
          apiKey: '',
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof CheckoutError);
      assert.equal(caught.code, 'CYAN_KEY_MISSING');
      assert.equal(fake.calls.length, 0);
      assert.equal(await store.getOrderLink(TEST_ORDER_ID), null);

      const resp = await paidQuotaResponse({
        orderId: TEST_ORDER_ID,
        quota: 'paid',
        http: fake.http,
        store,
        apiKey: '',
      });
      assert.equal(resp.statusCode, 503);
      assert.equal(resp.mcp.structuredContent.checkout, null);
      assert.equal(fake.calls.length, 0);
    });

    await test('check for unbound order makes no GET', async () => {
      const store = createFakeStore();
      const fake = createFakeHttp(async () => {
        throw new Error('HTTP must not be called for an unbound order');
      });
      const result = await checkSandboxPayment({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      assert.equal(fake.calls.length, 0);
      assert.equal(result.state, 'paused');
      assert.equal(result.reason, 'unbound');
      assert.equal(result.creditsGranted, false);
      assert.equal(result.resumeTool, false);
    });

    await test('check rejects a link bound to another order without GET', async () => {
      const conflictingStore = {
        async getOrderLink(orderId) {
          return orderId === 'other_order'
            ? { linkId: TEST_LINK_ID, url: TEST_LINK_URL }
            : null;
        },
        async getOrderByLinkId() {
          return TEST_ORDER_ID;
        },
        async bindOrderLink() {
          throw new Error('unexpected bind');
        },
      };
      const fake = createFakeHttp(async () => {
        throw new Error('HTTP must not be called for a conflicting binding');
      });
      const result = await checkSandboxPayment({
        orderId: 'other_order',
        http: fake.http,
        store: conflictingStore,
        apiKey: TEST_API_KEY,
      });
      assert.equal(fake.calls.length, 0);
      assert.equal(result.state, 'paused');
      assert.equal(result.reason, 'link_bound_to_another_order');
      assert.equal(result.creditsGranted, false);
    });
    await test('no new POST after binding and matching paid only verifies sandbox payment', async () => {
      const store = createFakeStore();
      const fake = createFakeHttp(async (call) => {
        if (call.method === 'POST') {
          return { status: 201, body: makePaymentLink() };
        }
        if (call.method === 'GET') {
          return { status: 200, body: makePaymentLink({ status: 'paid' }) };
        }
        throw new Error('unexpected method');
      });
      await createCheckoutLink({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      await createCheckoutLink({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      const result = await checkSandboxPayment({
        orderId: TEST_ORDER_ID,
        http: fake.http,
        store,
        apiKey: TEST_API_KEY,
      });
      assert.deepEqual(
        fake.calls.map((call) => call.method),
        ['POST', 'GET']
      );
      assert.equal(
        fake.calls[1].url,
        `https://sandbox.api.cyan.cash/v1/payment-links/${TEST_LINK_ID}`
      );
      assert.equal(fake.calls[1].url.includes('pl_pl_'), false);
      assert.equal(fake.calls[1].headers.Authorization, `Bearer ${TEST_API_KEY}`);
      assert.equal(result.state, 'verified');
      assert.equal(result.reason, 'paid');
      assert.equal(result.sandboxPaymentVerified, true);
      assert.equal(result.creditsGranted, false);
      assert.equal(result.resumeTool, false);
      assert.equal(result.linkId, TEST_LINK_ID);
      assert.equal(result.url, TEST_LINK_URL);
      assert.equal(typeof result.grantCredits, 'undefined');
    });

    const statusCases = [
      ['pending', 'pending'],
      ['processing', 'processing'],
      ['canceled', 'canceled'],
      ['refunded', 'unknown_status'],
    ];
    for (const [status, expectedReason] of statusCases) {
      await test(`check status ${status} stays paused`, async () => {
        const store = createFakeStore();
        await store.bindOrderLink(TEST_ORDER_ID, {
          linkId: TEST_LINK_ID,
          url: TEST_LINK_URL,
        });
        const fake = createFakeHttp(async (call) => {
          assert.equal(call.method, 'GET');
          assert.equal(
            call.url,
            `https://sandbox.api.cyan.cash/v1/payment-links/${TEST_LINK_ID}`
          );
          assert.equal(call.headers.Authorization, `Bearer ${TEST_API_KEY}`);
          return { status: 200, body: makePaymentLink({ status }) };
        });
        const result = await checkSandboxPayment({
          orderId: TEST_ORDER_ID,
          http: fake.http,
          store,
          apiKey: TEST_API_KEY,
        });
        assert.equal(fake.calls.length, 1);
        assert.equal(result.state, 'paused');
        assert.equal(result.reason, expectedReason);
        assert.equal(result.sandboxPaymentVerified, false);
        assert.equal(result.creditsGranted, false);
        assert.equal(result.resumeTool, false);
      });
    }

    const mismatchCases = [
      ['mismatched ID', { id: 'pl_other_order_9' }],
      ['mismatched total', { amount: 4800 }],
      ['mismatched description', { description: '50 credits' }],
      ['mismatched currency', { currency: 'THB' }],
      [
        'mismatched URL query',
        { url: 'https://pay.cyan.cash/pl_lab_order_1?payment_methods=card' },
      ],
      [
        'mismatched URL host',
        { url: 'https://other.cyan.cash/pl_lab_order_1?payment_methods=card,bank' },
      ],
    ];
    for (const [name, overrides] of mismatchCases) {
      await test(`check rejects ${name} even when paid`, async () => {
        const store = createFakeStore();
        await store.bindOrderLink(TEST_ORDER_ID, {
          linkId: TEST_LINK_ID,
          url: TEST_LINK_URL,
        });
        const fake = createFakeHttp(async () => ({
          status: 200,
          body: makePaymentLink({ status: 'paid', ...overrides }),
        }));
        const result = await checkSandboxPayment({
          orderId: TEST_ORDER_ID,
          http: fake.http,
          store,
          apiKey: TEST_API_KEY,
        });
        assert.equal(fake.calls.length, 1);
        assert.equal(result.state, 'paused');
        assert.equal(result.reason, 'mismatch');
        assert.equal(result.sandboxPaymentVerified, false);
        assert.equal(result.creditsGranted, false);
        assert.equal(result.resumeTool, false);
      });
    }
    console.log(`self-test passed: ${passed} checks`);
  } catch (err) {
    console.error('self-test failed');
    console.error(err && err.message ? err.message : String(err));
    process.exitCode = 1;
  }
}

module.exports = {
  CheckoutError,
  createCheckoutLink,
  paidQuotaResponse,
  checkSandboxPayment,
  validateSandboxPayUrl,
  SANDBOX_ORIGIN,
  EXPECTED_AMOUNT,
  EXPECTED_CURRENCY,
  EXPECTED_DESCRIPTION,
  PRICE_LABEL,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--self-test') {
    runSelfTest();
  } else {
    console.error('Usage: node cyan_checkout.cjs --self-test');
    process.exitCode = 1;
  }
}