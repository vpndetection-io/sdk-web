// ISP Proxy IP: `is_ispproxy` and `ispproxy`, a paid plan's pair. Absent on a free key's answer, `false` and `{}`
// where the address is not one, and a populated `ispproxy` has its five keys and no `hits`: it is its own
// shape, not a proxy detail's.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection } from '../dist/index.js';

const IP = '45.83.91.1';
const OTHER = '9.9.9.9';

const ISPPROXY = {
    provider: 'brightdata', provider_name: 'Bright Data', first_seen: '2026-08-11', last_seen: '2026-09-02',
    confidence: 'medium',
};

function client(served, retries = 1) {
    const calls = [];
    const fetch = async (input) => {
        calls.push(input instanceof Request ? input.url : String(input));
        return new Response(JSON.stringify(served), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const options = { apiKey: 'test-key', fetch: fetch, retries: retries, cache: false };
    return { calls: calls, client: new VPNDetection(options) };
}

test('a populated ispproxy is read whole, with the flag beside it', async () => {
    const served = { ip: IP, is_vpn: false, is_mobproxy: false, mobproxy: {}, is_ispproxy: true, ispproxy: ISPPROXY };
    const result = await client(served).client.lookup(IP);
    assert.equal(result.isIspproxy, true);
    assert.deepEqual(result.ispproxy, ISPPROXY);
    assert.deepEqual(
        Object.keys(result.ispproxy).sort(), ['confidence', 'first_seen', 'last_seen', 'provider', 'provider_name'],
    );
    assert.deepEqual(result.raw.ispproxy, ISPPROXY, 'raw is as served');
});

test('an address that is not an ISP proxy reads false and an empty object', async () => {
    const result = await client({ ip: IP, is_vpn: false, is_ispproxy: false, ispproxy: {} }).client.lookup(IP);
    assert.equal(result.isIspproxy, false);
    assert.deepEqual(result.ispproxy, {});
});

// A free key's answer carries neither member: not in the plan, never `false` or `{}`.
test('an answer without either member reads them as absent', async () => {
    const result = await client({ ip: IP, is_vpn: true }).client.lookup(IP);
    assert.equal(result.isIspproxy, undefined);
    assert.equal(result.ispproxy, undefined);
    assert.ok(!('isIspproxy' in result));
    assert.ok(!('ispproxy' in result));
    assert.ok(!('is_ispproxy' in result.raw));
});

test('an unattributed address keeps its empty provider', async () => {
    const served = { ...ISPPROXY, provider: '', provider_name: '', confidence: 'low' };
    const result = await client({ ip: IP, is_vpn: false, is_ispproxy: true, ispproxy: served }).client.lookup(IP);
    assert.deepEqual(result.ispproxy, served);
});

// The three values are a type, not a check: a fourth comes back as served, as every confidence does.
test('a confidence outside high, medium and low is handed back as served', async () => {
    for (const confidence of ['high', 'medium', 'low', 'certain', 'HIGH', '']) {
        const served = { ...ISPPROXY, confidence: confidence };
        const c = client({ ip: IP, is_vpn: false, is_ispproxy: true, ispproxy: served });
        const result = await c.client.lookup(IP);
        assert.equal(result.ispproxy.confidence, confidence, JSON.stringify(confidence));
        assert.equal(c.calls.length, 1, `${JSON.stringify(confidence)} is not retried`);
    }
});

test('myIp and a batch read the pair as a lookup does', async () => {
    const served = { ip: IP, is_vpn: false, is_ispproxy: true, ispproxy: ISPPROXY };
    const mine = await client(served).client.myIp();
    assert.equal(mine.isIspproxy, true);
    assert.deepEqual(mine.ispproxy, ISPPROXY);

    const results = { [IP]: served, [OTHER]: { ip: OTHER, is_vpn: false, is_ispproxy: false, ispproxy: {} } };
    const out = await client({ results: results, errors: {} }).client.lookupBatch([IP, OTHER]);
    assert.deepEqual(out.get(IP).ispproxy, ISPPROXY);
    assert.equal(out.get(OTHER).isIspproxy, false);
    assert.deepEqual(out.get(OTHER).ispproxy, {});
});

test('a bogon is answered locally with the pair false and empty', async () => {
    const c = client({});
    const result = await c.client.lookup('10.0.0.1');
    assert.equal(result.isBogon, true);
    assert.equal(result.isIspproxy, false);
    assert.deepEqual(result.ispproxy, {});
    assert.equal(c.calls.length, 0, 'a bogon never reaches the network');
});

test('a first or last day that is not a day is a retried server_error, and a day is read', async () => {
    for (const member of ['first_seen', 'last_seen']) {
        for (const day of ['2024-02-29', '0099-12-31']) {
            const served = { ip: IP, is_vpn: false, is_ispproxy: true, ispproxy: { ...ISPPROXY, [member]: day } };
            assert.equal((await client(served).client.lookup(IP)).ispproxy[member], day);
        }
        for (const bad of ['x', '2026-02-30', '2026-10-05T10:00:00Z', '2026-10-5', '']) {
            const served = { ip: IP, is_vpn: false, is_ispproxy: true, ispproxy: { ...ISPPROXY, [member]: bad } };
            const c = client(served);
            await assert.rejects(() => c.client.lookup(IP), (err) => {
                assert.equal(err.kind, 'server_error', `${member} ${bad}: ${err.message}`);
                assert.equal(err.status, 200);
                return true;
            });
            assert.equal(c.calls.length, 2, `${member} ${bad} is retried`);
        }
    }
});
