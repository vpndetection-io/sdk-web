// What `lookup`, `lookupBatch` and `isBogon` make of what they are handed before anything is sent: an
// IPv6 address with a zone, a value that is no address string, and text no request can carry.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError, isBogon } from '../dist/index.js';

const ZONED_BOGONS = ['fe80::1%eth0', '::1%lo', 'fe80::1%12', '::ffff:10.0.0.1%eth0', 'FE80:0:0:0:0:0:0:1%eth0'];

const NOT_STRINGS = [undefined, null, 5, {}, ['1.1.1.1'], new URL('http://1.1.1.1')];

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

function refused(message) {
    return (err) => {
        assert.ok(err instanceof VPNDetectionError, `wrong error type: ${err}`);
        assert.equal(err.kind, 'bad_request');
        assert.equal(err.message, message);
        return true;
    };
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

test('a lookup of anything but a string is a bad_request before any request', async () => {
    const o = origin();
    const client = new VPNDetection({ fetch: o.fetch });
    for (const ip of NOT_STRINGS) {
        await assert.rejects(() => client.lookup(ip), refused('ip must be a string'), String(ip));
    }
    assert.deepEqual(o.seen, []);
});

// A string is iterable, so it was read as a batch of its characters.
test('a batch that is a string, no iterable or holding a non-string is a bad_request before any request', async () => {
    const o = origin();
    const client = new VPNDetection({ fetch: o.fetch });
    const batches = ['8.8.8.8', '', undefined, null, 5, {}, [8], ['1.1.1.1', null], new Set(['1.1.1.1', 5])];
    for (const ips of batches) {
        await assert.rejects(
            () => client.lookupBatch(ips), refused('ips must be an array of address strings'), String(ips),
        );
    }
    assert.deepEqual(o.seen, []);

    function* listed() {
        yield '1.1.1.1';
        yield '10.0.0.1';
    }
    assert.deepEqual([...(await client.lookupBatch(listed())).keys()], ['1.1.1.1', '10.0.0.1']);
    assert.deepEqual([...(await client.lookupBatch(new Set(['9.9.9.9']))).keys()], ['9.9.9.9']);
    assert.equal((await client.lookupBatch([])).size, 0);
});

test('isBogon of anything but a string is false', () => {
    const client = new VPNDetection();
    for (const ip of NOT_STRINGS) {
        assert.equal(isBogon(ip), false, String(ip));
        assert.equal(client.isBogon(ip), false, String(ip));
    }
});

// A lone surrogate has no UTF-8 form: a lookup of one failed as `network` after three tries with nothing
// sent, and a batch sent it on.
test('an address holding a lone surrogate is a bad_request, in a batch that entry\'s alone', async () => {
    const message = 'ip must be well-formed Unicode, with no lone surrogate';
    for (const cache of [undefined, false]) {
        const o = origin();
        const client = new VPNDetection({ fetch: o.fetch, cache: cache });
        const bad = [];
        for (const lone of [String.fromCharCode(0xd800), String.fromCharCode(0xdfff)]) {
            bad.push(`8.8.8.8${lone}`, `2606:4700:4700::1111%${lone}`, `fe80::1%${lone}`);
        }
        for (const ip of bad) {
            await assert.rejects(() => client.lookup(ip), refused(message), ip);
        }
        const out = await client.lookupBatch(['1.1.1.1', ...bad]);
        assert.deepEqual([...out.keys()], ['1.1.1.1', ...bad]);
        assert.equal(out.get('1.1.1.1').isVpn, false);
        for (const ip of bad) {
            refused(message)(out.get(ip));
        }
        assert.deepEqual(o.seen, [['1.1.1.1']]);

        // A surrogate pair is one character, and is sent.
        await client.lookupBatch([`9.9.9.9${String.fromCodePoint(0x1f600)}`]);
        assert.equal(o.seen.length, 2);
    }
});

// The pattern that reads a dotted tail cost time quadratic in the text's length: through 2.1.1 a lookup
// of 30,000 digits after a colon held the page for seconds.
test('an address of thousands of characters is judged at once', async () => {
    const o = origin();
    const client = new VPNDetection({ fetch: o.fetch, cache: false });
    const long = [`:${'1'.repeat(30_000)}`, `fe80::1%${'1'.repeat(30_000)}`];
    const started = Date.now();
    for (const ip of long) {
        assert.equal(isBogon(ip), ip.startsWith('fe80'));
    }
    await assert.rejects(() => client.lookup(long[0]), refused('not a valid IP address'));
    assert.equal((await client.lookup(long[1])).isBogon, true);
    await client.lookupBatch(long);
    assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

// Text a lenient parser takes for an address. Through 2.1.2 some was answered as a private address,
// with nothing sent. A lookup refuses it, and a batch leaves it to the API, under the entry.
test('text that is no address is no bogon: a lookup refuses it and a batch sends it', async () => {
    const o = origin();
    const client = new VPNDetection({ fetch: o.fetch });
    const texts = [
        '0x0a.0.0.1', '1e1.0.0.1', ' 10.0.0.1', '10.0.0.1\n', '10.0.0.01', '010.0.0.1', '::1:', ':1::2', '1:::2',
        '1:2:3:4::5:6:7:8', '::ffff:0x0a.0.0.1', '10.1', '9009',
    ];
    for (const ip of texts) {
        assert.equal(isBogon(ip), false, JSON.stringify(ip));
        await assert.rejects(() => client.lookup(ip), refused('not a valid IP address'), JSON.stringify(ip));
    }
    assert.deepEqual(o.seen, []);
    await client.lookupBatch(texts);
    assert.deepEqual(o.seen, [texts]);
    for (const ip of ['::', '::1', 'fe80::', '::ffff:10.0.0.1', '0:0:0:0:0:0:0:1', '10.0.0.1']) {
        assert.equal(isBogon(ip), true, ip);
    }
});
