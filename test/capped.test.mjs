// An answer with `cap_reached: true` raises `quota_exceeded`: a free key's full answers for the UTC
// day used up, or a paid key's quota with overage off, or its overage cap. The error is never
// retried, carries the answer as `result`, and no option turns it off. A bogon and an answer without
// a key never raise, as neither carries the flag.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { CappedAnswerError, VPNDetection, VPNDetectionError } from '../dist/index.js';

const IP = '146.70.116.130';
const OTHER = '9.9.9.9';
const MESSAGE = 'the organization\'s lookups with every field are used; this answer has the basics';

const corpus = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
const FREE = corpus.lookup.find((c) => c.name === 'free-key-basics').body;
const PAID = corpus.lookup.find((c) => c.name === 'cap-reached-answer').body;
const FULL = corpus.lookup.find((c) => c.name === 'free-key-full-answer').body;

// A fetch answering every lookup, myip and batch entry with `reply(ip)`, and counting its requests.
function api(reply) {
    const state = { calls: 0, urls: [] };
    const fetch = async (input) => {
        state.calls += 1;
        state.urls.push(input.url);
        const path = new URL(input.url).pathname;
        if (path === '/batch') {
            const ips = JSON.parse(await input.text()).ips;
            return Response.json({ results: Object.fromEntries(ips.map((ip) => [ip, reply(ip)])), errors: {} });
        }
        return Response.json(reply(path === '/myip' ? IP : decodeURIComponent(path.slice(1))));
    };
    return { fetch: fetch, state: state };
}

const capped = (body) => (ip) => ({ ...body, ip: ip });

function assertRaised(err, body, label) {
    assert.ok(err instanceof VPNDetectionError, `${label}: ${String(err)}`);
    assert.ok(err instanceof CappedAnswerError, `${label}: a CappedAnswerError`);
    assert.equal(err.name, 'CappedAnswerError', label);
    assert.equal(err.kind, 'quota_exceeded', label);
    assert.equal(err.retryable, false, label);
    assert.equal(err.status, 200, label);
    assert.equal(err.message, MESSAGE, label);
    assert.equal(err.retryAfterSeconds, undefined, label);
    assert.deepEqual(err.result.raw, body, `${label}: result is the answer`);
    assert.equal(err.result.capReached, true, label);
    assert.equal(err.result.isVpn, undefined, `${label}: a capped answer has no is_vpn to read`);
}

for (const [plan, body] of [['free', FREE], ['paid', PAID]]) {
    test(`a ${plan} key's capped answer raises from a lookup, myIp and a batch, each sent once`, async () => {
        const server = api(capped(body));
        const client = new VPNDetection({ fetch: server.fetch, apiKey: 'key', retries: 3, cache: false });

        await assert.rejects(() => client.lookup(body.ip), (err) => (assertRaised(err, body, 'lookup'), true));
        await assert.rejects(() => client.myIp(), (err) => (assertRaised(err, body, 'myIp'), true));
        const batch = await client.lookupBatch([body.ip]);
        assertRaised(batch.get(body.ip), body, 'batch');
        assert.equal(server.state.calls, 3, 'a lookup, myIp and one batch request: a capped answer is never retried');
    });
}

test('a capped batch entry is its error beside the answers of the others, and the batch returns', async () => {
    const server = api((ip) => (ip === IP ? FREE : { ...FULL, ip: ip }));
    const client = new VPNDetection({ fetch: server.fetch, apiKey: 'key' });
    const got = await client.lookupBatch([IP, OTHER, '10.0.0.1']);

    assert.deepEqual([...got.keys()], [IP, OTHER, '10.0.0.1']);
    assertRaised(got.get(IP), FREE, 'capped entry');
    assert.equal(got.get(OTHER).capReached, false, 'a full answer is returned, not raised');
    assert.equal(got.get('10.0.0.1').isBogon, true, 'a bogon is answered locally');
    assert.equal(server.state.calls, 1);
});

test('a capped answer raises for every caller that awaits it, a batch\'s and a lookup\'s', async () => {
    const server = api(capped(FREE));
    const client = new VPNDetection({ fetch: server.fetch, apiKey: 'key' });
    const settled = await Promise.allSettled([
        client.lookup(IP), client.lookup(IP), client.lookupBatch([IP]).then((got) => got.get(IP)),
    ]);
    assert.equal(settled[0].status, 'rejected');
    assert.equal(settled[1].status, 'rejected');
    assertRaised(settled[0].reason, FREE, 'first');
    assertRaised(settled[1].reason, FREE, 'second');
    assert.equal(settled[2].status, 'fulfilled');
    assertRaised(settled[2].value, FREE, 'batch');
    assert.equal(server.state.calls, 1, 'one request served all three');
});

test('no client option turns the raise off', async () => {
    const options = [
        { cache: false }, { retries: 0 }, { concurrency: 1 }, { timeoutMs: 1000 },
        // A name a JavaScript caller might guess: it is no option, and changes nothing.
        { throwOnCap: false, raiseOnCap: false, quotaExceeded: false, failOpen: true },
    ];
    for (const option of options) {
        const client = new VPNDetection({ fetch: api(capped(FREE)).fetch, apiKey: 'key', ...option });
        await assert.rejects(() => client.lookup(IP), (err) => (assertRaised(err, FREE, JSON.stringify(option)), true));
    }
    // Nor a per-call one.
    const client = new VPNDetection({ fetch: api(capped(FREE)).fetch, apiKey: 'key' });
    await assert.rejects(() => client.lookup(IP, { retries: 0, timeoutMs: 1000, raiseOnCap: false }));
    await assert.rejects(() => client.myIp({ retries: 0, raiseOnCap: false }));
});

test('a bogon and an answer without a key never raise', async () => {
    const server = api((ip) => ({ ip: ip, is_vpn: false, is_relay: false, is_tor: false }));
    const client = new VPNDetection({ fetch: server.fetch });

    assert.equal((await client.lookup('10.0.0.1')).isBogon, true);
    assert.equal((await client.lookup(OTHER)).capReached, undefined, 'a keyless answer carries no cap_reached');
    assert.equal((await client.myIp()).isVpn, false);
    const batch = await client.lookupBatch(['192.168.1.1', '8.8.4.4']);
    assert.ok([...batch.values()].every((v) => !(v instanceof VPNDetectionError)));
});

test('an answer with cap_reached false is returned whole, not raised', async () => {
    const client = new VPNDetection({ fetch: api(capped(FULL)).fetch, apiKey: 'key' });
    const result = await client.lookup(IP);
    assert.equal(result.capReached, false);
    assert.equal(typeof result.isVpn, 'boolean');
    assert.equal(typeof result.asn.type, 'string');
});

test('the 429 a spent keyless day answers is still its own quota_exceeded, with no result', async () => {
    const fetch = async () => Response.json({ error: 'lookups without an API key are used up for today' }, { status: 429 });
    const client = new VPNDetection({ fetch: fetch, retries: 2, cache: false });
    await assert.rejects(() => client.lookup(IP), (err) => {
        assert.equal(err.kind, 'quota_exceeded');
        assert.equal(err.status, 429);
        assert.equal(err.result, undefined);
        assert.ok(!(err instanceof CappedAnswerError), 'a 429 is no capped answer');
        return true;
    });
});

test('trial_expired is no longer a member: an answer carrying it keeps it in raw alone', async () => {
    const shapes = await import('../dist/shapes.js');
    assert.ok(!('trial_expired' in shapes.LOOKUP_TYPES));
    const client = new VPNDetection({ fetch: api((ip) => ({ ip: ip, is_vpn: true, trial_expired: true })).fetch, cache: false });
    const result = await client.lookup(IP);
    assert.ok(!('trialExpired' in result));
    assert.equal(result.raw.trial_expired, true);
});

test('vpn.method is no longer a checked member', async () => {
    const shapes = await import('../dist/shapes.js');
    assert.ok(!('method' in shapes.VPN_DETAIL_TYPES));
});
