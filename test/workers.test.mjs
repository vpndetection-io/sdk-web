// A runtime may drop a timer still pending when a request ends, as Cloudflare Workers does. The cache must
// go on expiring where no timer ever runs, so here none does and only the clock moves.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection } from '../dist/index.js';

test('a cached answer past its TTL is asked for again where no timer runs', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    let requests = 0;
    const fetch = async () => {
        requests += 1;
        return Response.json({ ip: '66.249.66.1', is_vpn: false });
    };
    const client = new VPNDetection({ fetch: fetch, cache: { ttlMs: 5000 } });

    await client.lookup('66.249.66.1');
    // A cached read, which is what reads the clock.
    await client.lookup('66.249.66.1');
    assert.equal(requests, 1);
    now += 5001;
    await client.lookup('66.249.66.1');
    assert.equal(requests, 2);
});
