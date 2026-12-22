// What `lookup`, `lookupBatch` and `isBogon` make of what they are handed before anything is sent: an
// IPv6 address with a zone.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection } from '../dist/index.js';

const ZONED_BOGONS = ['fe80::1%eth0', '::1%lo', 'fe80::1%12', '::ffff:10.0.0.1%eth0', 'FE80:0:0:0:0:0:0:1%eth0'];

// An origin that answers any address as itself and records every request: a lookup's path, or the
// addresses a batch carries.
function origin() {
    const seen = [];
    const fetch = async (input) => {
        const url = new URL(input.url);
        if (url.pathname === '/batch') {
            const body = JSON.parse(await input.text());
            seen.push(body.ips);
            const results = Object.fromEntries(body.ips.map((ip) => [ip, { ip: ip, is_vpn: false }]));
            return Response.json({ results: results, errors: {} });
        }
        seen.push(url.pathname);
        return Response.json({ ip: decodeURIComponent(url.pathname.slice(1)), is_vpn: false });
    };
    return { seen: seen, fetch: fetch };
}

test('a zoned bogon is answered locally under the text as passed, a zoned public address sent as it was', async () => {
    for (const cache of [undefined, false]) {
        const o = origin();
        const client = new VPNDetection({ fetch: o.fetch, cache: cache });
        for (const ip of ZONED_BOGONS) {
            const result = await client.lookup(ip);
            assert.equal(result.isBogon, true, ip);
            assert.equal(result.ip, ip);
        }
        const out = await client.lookupBatch(ZONED_BOGONS);
        assert.deepEqual([...out.keys()], ZONED_BOGONS);
        for (const [ip, result] of out) {
            assert.equal(result.isBogon, true, ip);
            assert.equal(result.ip, ip);
        }
        assert.deepEqual(o.seen, [], 'a bogon reached the network');

        // The API refuses a zone on a public address, which is the caller's to hear.
        await client.lookup('2606:4700:4700::1111%eth0');
        await client.lookupBatch(['::ffff:8.8.8.8%eth0']);
        assert.deepEqual(o.seen, ['/2606%3A4700%3A4700%3A%3A1111%25eth0', ['::ffff:8.8.8.8%eth0']]);
    }
});
