// A keyless lookup past its address's quota is answered `429` with no `Retry-After`: a spent quota,
// which retrying does not clear. It is sent once, whatever the retries, and reaches the caller as
// `quota_exceeded` with the API's own message, for a lookup, myIp and a batch alike, against a
// local origin that counts what reaches it.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError } from '../dist/index.js';

const IP = '146.70.116.130';

// A local origin answering every request with `reply`, counting what reaches it.
async function origin(reply) {
    const seen = [];
    const server = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            seen.push(`${req.method} ${req.url}`);
            reply(res);
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
        seen: seen,
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
    };
}

const SPENT = 'this address\'s quota without an API key is used until it resets; a free key answers on: '
    + 'https://app.vpndetection.io/auth/signup?utm_source=api&utm_medium=referral&utm_campaign=keyless-limit';

// A 429 with no Retry-After is a spent quota, which retrying does not clear: with retries on, the
// origin still sees one request, and the caller gets the API's own message.
test('a keyless lookup past its address quota is sent once, as quota_exceeded', async () => {
    const spent = await origin((res) => {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: SPENT }));
    });
    try {
        const calls = {
            lookup: (c) => c.lookup(IP),
            myIp: (c) => c.myIp(),
        };
        for (const [name, call] of Object.entries(calls)) {
            spent.seen.length = 0;
            const c = new VPNDetection({ baseUrl: spent.url, retries: 2, cache: false });
            await assert.rejects(() => call(c), (err) => {
                assert.ok(err instanceof VPNDetectionError, `${name}: wrong error type`);
                assert.equal(err.kind, 'quota_exceeded', name);
                assert.equal(err.message, SPENT, `${name}: the API's message is kept`);
                assert.equal(err.status, 429, name);
                assert.equal(err.retryable, false, name);
                return true;
            });
            assert.equal(spent.seen.length, 1, `${name} was sent ${spent.seen.length} times`);
        }

        spent.seen.length = 0;
        const batch = await new VPNDetection({ baseUrl: spent.url, retries: 2, cache: false }).lookupBatch([IP]);
        const err = batch.get(IP);
        assert.ok(err instanceof VPNDetectionError, 'batch: the entry carries the error');
        assert.equal(err.kind, 'quota_exceeded', 'batch');
        assert.equal(err.message, SPENT, 'batch: the API\'s message is kept');
        assert.equal(spent.seen.length, 1, `the batch was sent ${spent.seen.length} times`);
        assert.equal(spent.seen[0], 'POST /batch');

        // A call that fails whole marks every address in it with that one error, still one request.
        spent.seen.length = 0;
        const both = await new VPNDetection({ baseUrl: spent.url, retries: 2, cache: false }).lookupBatch([IP, '9.9.9.9']);
        for (const ip of [IP, '9.9.9.9']) {
            assert.equal(both.get(ip).kind, 'quota_exceeded', `batch of two: ${ip}`);
            assert.equal(both.get(ip).message, SPENT, `batch of two: ${ip}`);
        }
        assert.equal(spent.seen.length, 1, `the batch of two was sent ${spent.seen.length} times`);
    } finally {
        await spent.close();
    }
});

test('a 429 with Retry-After is still retried, where one without it is not', async () => {
    const throttled = await origin((res) => {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
        res.end(JSON.stringify({ error: 'rate limit for free lookups exceeded; retry shortly, or use a paid plan' }));
    });
    try {
        const c = new VPNDetection({ baseUrl: throttled.url, retries: 1, cache: false });
        await assert.rejects(() => c.lookup(IP), (err) => err.kind === 'rate_limited' && err.retryable === true);
        assert.equal(throttled.seen.length, 2, 'the throttle was retried once');
    } finally {
        await throttled.close();
    }
});
