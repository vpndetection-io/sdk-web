// The conformance corpus in testdata/, which every VPNDetection client library
// asserts, so a behavior that drifts fails here rather than two libraries quietly
// disagreeing about one address. Runs against dist/, which is what ships.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError, isBogon } from '../dist/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

// A fetch stand-in that answers from a table and counts what it was asked for,
// so "never touched the network" is asserted rather than assumed.
function stubFetch(routes) {
    const calls = [];
    const fn = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        calls.push(url);
        if (new URL(url).pathname === '/batch') {
            return batchResponse(routes, await bodyOf(input, init));
        }
        const ip = decodeURIComponent(new URL(url).pathname.slice(1));
        const r = routes[ip];
        if (r === undefined) {
            return new Response(JSON.stringify({ error: 'not a valid IP address' }), {
                status: 400, headers: { 'content-type': 'application/json' },
            });
        }
        return new Response(JSON.stringify(r.body), {
            status: r.status ?? 200,
            headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
        });
    };
    return { fetch: fn, calls: calls };
}

// The request body, whichever way the client handed it to fetch: as a Request
// object, or as an init alongside a URL string.
async function bodyOf(input, init) {
    if (typeof input !== 'string' && typeof input.text === 'function') {
        return input.text();
    }
    return typeof init?.body === 'string' ? init.body : '';
}

// A POST /batch is answered the way the API answers one: every address the
// table knows is a result if its route is a 200 and an entry error otherwise,
// and an unknown address is the 400 the API gives a string that is not one.
function batchResponse(routes, body) {
    const results = {};
    const errors = {};
    for (const ip of JSON.parse(body || '{}').ips ?? []) {
        const r = routes[ip];
        if (r === undefined) {
            errors[ip] = { status: 400, error: 'not a valid IP address' };
        } else if ((r.status ?? 200) === 200) {
            results[ip] = r.body;
        } else {
            errors[ip] = { status: r.status, error: r.body.error };
        }
    }
    return new Response(JSON.stringify({ results: results, errors: errors }), {
        status: 200, headers: { 'content-type': 'application/json' },
    });
}

test('isBogon matches the canonical ranges', () => {
    for (const c of data.isBogon) {
        assert.equal(isBogon(c.ip), c.expect, `${c.ip} (${c.why})`);
    }
});

// A server listening on :: sees every IPv4 visitor as ::ffff:a.b.c.d, which read
// whole is inside ::ffff:0:0/96, so an address a page gets from such a server would
// otherwise be answered as a bogon with no request made.
test('an IPv4-mapped address is judged, sent and cached as the IPv4 address it carries', async () => {
    for (const c of data.ipv4Mapped) {
        assert.equal(isBogon(c.ip), c.expect, `${c.ip} (${c.why})`);
        const routes = { [c.carries]: { body: { ip: c.carries, is_vpn: true } } };

        const stub = stubFetch(routes);
        const client = new VPNDetection({ fetch: stub.fetch });
        const r = await client.lookup(c.ip);
        assert.equal(r.isBogon, c.expect, c.ip);
        assert.equal(r.ip, c.carries, c.ip);
        await client.lookup(c.carries);
        assert.deepEqual(stub.calls.map((u) => new URL(u).pathname), c.expect ? [] : [`/${c.carries}`], c.ip);

        const sent = [];
        const batchStub = stubFetch(routes);
        const recording = async (input, init) => {
            const url = typeof input === 'string' ? input : input.url;
            if (new URL(url).pathname === '/batch') {
                const request = typeof input === 'string' ? input : input.clone();
                sent.push(...JSON.parse(await bodyOf(request, init)).ips);
            }
            return batchStub.fetch(input, init);
        };
        const uncached = new VPNDetection({ fetch: recording, cache: false });
        const asked = [...new Set([c.ip, c.carries])];
        const batch = await uncached.lookupBatch(asked);
        assert.deepEqual([...batch.keys()], asked, c.ip);
        assert.equal(batch.get(c.ip).ip, c.carries, c.ip);
        assert.deepEqual(sent, c.expect ? [] : [c.carries], c.ip);
    }
});

test('a bogon is answered locally in the full max shape', async () => {
    const stub = stubFetch({});
    const c = new VPNDetection({ fetch: stub.fetch });
    const r = await c.lookup('10.0.0.1');

    assert.equal(r.isBogon, true);
    assert.equal(r.ip, '10.0.0.1');
    for (const f of data.bogonResponse.flagsFalse) {
        assert.equal(r[camel(f)], false, `${f} must be present and false`);
    }
    for (const o of data.bogonResponse.emptyObjects) {
        assert.deepEqual(r[camel(o)], {}, `${o} must be present and empty`);
    }
    assert.deepEqual(r.location, data.bogonResponse.location, 'location must carry every key, empty');
    assert.deepEqual(r.asn, data.bogonResponse.asn, 'asn must carry every key, empty');
    assert.deepEqual(r.web, data.bogonResponse.web, 'web must be present and an empty list');
    assert.equal(r.hostname, data.bogonResponse.hostname, 'hostname must be present and empty');
    assert.deepEqual(r.company, data.bogonResponse.company, 'company must carry every key, empty');
    assert.deepEqual(r.abuse, data.bogonResponse.abuse, 'abuse must carry every key, empty');
    assert.equal(stub.calls.length, 0, 'a bogon must not reach the network');
});

// The address is a path of its own on the API, so `myip` is another call. The origin answers whatever it
// is asked, as the API answers `myip`, so a text that is sent reads as an answer.
test('text that is no IP address is refused before anything is sent', async () => {
    const { texts, expect } = data.notAddresses;
    assert.ok(texts.length >= 20);
    let requests = 0;
    const answering = async () => {
        requests += 1;
        return Response.json({ ip: '8.8.8.8', is_vpn: false });
    };
    for (const cache of [undefined, false]) {
        const client = new VPNDetection({ fetch: answering, cache: cache });
        for (const text of texts) {
            const named = `notAddresses/${JSON.stringify(text)}`;
            await assert.rejects(() => client.lookup(text), (err) => {
                assert.ok(err instanceof VPNDetectionError, `${named}: wrong error type: ${err}`);
                assert.equal(err.kind, expect.kind, named);
                assert.equal(err.retryable, expect.retryable, `${named}: retryable`);
                assert.equal(err.status, undefined, `${named}: status`);
                assert.ok(err.message.startsWith(expect.message), `${named}: ${err.message}`);
                assert.ok(text.trim().length < 3 || !err.message.includes(text), `${named}: names the text`);
                return true;
            }, `${named}: answered, want ${expect.kind}`);
        }
    }
    assert.equal(requests, expect.requests);
});

// Refusing a good address is far worse than sending a bad one, so every address the corpus holds that
// Node reads as one is looked up, zoned or not.
test('every address in the corpus is looked up, none refused', async () => {
    const addresses = new Set([
        ...data.isBogon.map((c) => c.ip),
        ...data.ipv4Mapped.flatMap((c) => [c.ip, c.carries]),
        ...data.ipv6Spellings.flatMap((g) => [...g.ips, g.carries]),
        ...data.lookup.map((c) => c.body.ip),
        ...data.batch.flatMap((c) => c.input ?? []),
        '0000:0000:0000:0000:0000:ffff:255.255.255.255', '2606:4700:4700::1111%eth0', '::ffff:8.8.8.8%eth0',
        '1:2:3:4:5:6:7::', '::2:3:4:5:6:7:8', '64:ff9b::8.8.8.8', '2606:4700:4700::ABCD', '255.255.255.254',
    ]);
    const client = new VPNDetection({ cache: false, fetch: async () => Response.json({ ip: '8.8.8.8' }) });
    let read = 0;
    for (const ip of addresses) {
        // A zone is an IPv6 address's alone.
        if (isIP(ip.replace(/^([^%]*:[^%]*)%.+$/, '$1')) !== 0) {
            await client.lookup(ip);
            read += 1;
        }
    }
    assert.ok(read > 2000, `only ${read} addresses`);
});

// A real response from a local origin, so the headers and the body are read as a browser reads them.
// `serve` answers case `i`, asked for under `/<i>/`, and `requests[i]` counts what it was sent.
async function localOrigin(serve, run) {
    const requests = [];
    const server = createServer((req, res) => {
        const i = Number(req.url.split('/')[1]);
        requests[i] = (requests[i] ?? 0) + 1;
        serve(i, res);
    });
    await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
    try {
        await run((i) => `http://127.0.0.1:${server.address().port}/${i}`, requests);
    } finally {
        server.closeAllConnections();
        server.close();
    }
}

// The cases run at once, one retry each, so the whole table takes about the backoff before one retry.
test('Retry-After says when to come back only as digits or an HTTP date', async () => {
    const { status, body, cases } = data.retryAfter;
    const serve = (i, res) => {
        res.writeHead(status, { 'content-type': 'application/json', 'retry-after': cases[i].value });
        res.end(JSON.stringify(body));
    };
    const started = Date.now();
    await localOrigin(serve, (baseUrl, requests) => Promise.all(cases.map(async (c, i) => {
        const named = `retryAfter/${c.value}`;
        const kind = c.expect === 'quota' ? 'quota_exceeded' : 'rate_limited';
        const client = new VPNDetection({ baseUrl: baseUrl(i), retries: 1 });
        await assert.rejects(() => client.lookup('8.8.8.8'), (err) => {
            assert.equal(err.kind, kind, `${named}: ${err.kind}, want ${kind}`);
            return true;
        });
        assert.equal(requests[i], c.expect === 'quota' ? 1 : 2, `${named}: requests`);
    })));
    assert.ok(Date.now() - started < 10_000, `the table took ${Date.now() - started} ms`);
});

test('a 200 that is not the documented answer is a server error, retried', async () => {
    const { status, expect, controls, cases } = data.unreadable;
    const all = [...controls, ...cases];
    const serve = (i, res) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(all[i].text);
    };
    await localOrigin(serve, (baseUrl, requests) => Promise.all(all.map(async ({ name }, i) => {
        const named = `unreadable/${name}`;
        const client = new VPNDetection({ baseUrl: baseUrl(i), retries: 1 });
        if (i < controls.length) {
            await assert.doesNotReject(() => client.lookup('8.8.8.8'), `${named}: a control must answer`);
            return;
        }
        await assert.rejects(() => client.lookup('8.8.8.8'), (err) => {
            assert.equal(err.kind, expect.kind, `${named}: ${err.kind}, want ${expect.kind}`);
            assert.equal(err.retryable, expect.retryable, `${named}: retryable`);
            assert.equal(err.status, status, `${named}: status`);
            return true;
        }, `${named}: answered, want ${expect.kind}`);
        assert.equal(requests[i], 2, `${named}: requests`);
    })));
});

// Every member a case's `expect` can name. A key outside this list fails the
// case rather than passing it unread, so a member the corpus adds is asserted
// here before it can pass vacuously.
const DETAIL_KEYS = [
    'vpn', 'hosting', 'resproxy', 'mobproxy', 'dcproxy', 'ispproxy', 'pubproxy', 'carrier', 'satellite', 'ssh', 'smtp', 'web', 'dns_resolver',
    'bittorrent', 'bot', 'location', 'asn', 'company', 'abuse', 'hostname',
];
const EXPECT_KEYS = ['ip', 'isBogon', 'present', 'absent', 'emptyPresent', 'raises', 'heldAbsent', ...DETAIL_KEYS];

// The answer a lookup case is read from: the call's own, or, where the case says it raises, the
// error's `result`, which must carry the whole answer as a catch is the one way to read it.
async function answered(c, call) {
    if (c.expect.raises === undefined) {
        return call();
    }
    try {
        await call();
    } catch (err) {
        assert.ok(err instanceof VPNDetectionError, `${c.name}: wrong error type`);
        assert.equal(err.kind, c.expect.raises.kind, `${c.name}: kind`);
        assert.equal(err.retryable, c.expect.raises.retryable, `${c.name}: retryable`);
        assert.equal(err.status, c.expect.raises.status, `${c.name}: status`);
        assert.equal(err.message, CAPPED, `${c.name}: message`);
        assert.ok(err.result !== undefined, `${c.name}: the error carries the answer as its result`);
        return err.result;
    }
    assert.fail(`${c.name}: the call must raise ${c.expect.raises.kind}`);
}

const CAPPED = 'the organization\'s quota is used up; this answer has the basics';

test('lookup preserves absent-versus-false across every plan shape', async () => {
    for (const c of data.lookup) {
        assert.deepEqual(Object.keys(c.expect).filter((k) => !EXPECT_KEYS.includes(k)), [], `${c.name}: unread expect keys`);
        const stub = stubFetch({ [c.body.ip]: { status: c.status, body: c.body } });
        const client = new VPNDetection({ fetch: stub.fetch });
        const r = await answered(c, () => client.lookup(c.body.ip));
        if (c.expect.raises !== undefined) {
            assert.equal(stub.calls.length, 1, `${c.name}: a capped answer is never retried`);
        }

        assert.equal(r.ip, c.expect.ip, c.name);
        assert.equal(r.isBogon, c.expect.isBogon, c.name);

        for (const [k, v] of Object.entries(c.expect.present ?? {})) {
            assert.equal(r[camel(k)], v, `${c.name}: ${k} should be ${v}`);
        }
        for (const k of c.expect.absent ?? []) {
            assert.equal(r[camel(k)], undefined, `${c.name}: ${k} must be ABSENT, not false`);
        }
        // A held member reads as the language's absence, never `false` or an empty string.
        for (const k of c.expect.heldAbsent ?? []) {
            const path = k.split('.');
            // The parent is there, so an absent member is not an absent object.
            const served = path.slice(0, -1).reduce((v, step) => v?.[step], r.raw);
            assert.ok(path.length === 1 || typeof served === 'object' && served !== null, `${c.name}: ${k}'s parent was served`);
            assert.ok(!(path.at(-1) in (path.length === 1 ? r.raw : served)), `${c.name}: the wire left ${k} out`);
            const held = path.slice(0, -1).map(camel).reduce((v, step) => v?.[step], r);
            assert.ok(path.length === 1 || typeof held === 'object' && held !== null, `${c.name}: ${k}'s parent was read`);
            assert.equal((path.length === 1 ? r : held)[camel(path.at(-1))], undefined,
                `${c.name}: ${k} must be absent, never false or empty`);
        }
        for (const k of c.expect.emptyPresent ?? []) {
            assert.deepEqual(r[camel(k)], {}, `${c.name}: ${k} must be present and empty`);
        }
        for (const obj of DETAIL_KEYS) {
            if (c.expect[obj] !== undefined) {
                assert.deepEqual(r[camel(obj)], c.expect[obj], `${c.name}: ${obj}`);
            }
        }
        if (c.expect.asn !== undefined) {
            assert.deepEqual(r.raw.asn, c.expect.asn, `${c.name}: raw.asn is as served`);
        }
    }
});

test('a 429 is classified by Retry-After, not by its status', async () => {
    for (const c of data.errors) {
        const stub = stubFetch({
            '1.1.1.1': { status: c.status, body: c.body, headers: c.headers },
        });
        // No retries, so a retryable error still surfaces rather than looping.
        const client = new VPNDetection({ fetch: stub.fetch, retries: 0 });
        await assert.rejects(
            () => client.lookup('1.1.1.1'),
            (err) => {
                assert.ok(err instanceof VPNDetectionError, `${c.name}: wrong error type`);
                assert.equal(err.kind, c.expect.kind, c.name);
                assert.equal(err.retryable, c.expect.retryable, `${c.name}: retryable`);
                if (c.expect.message !== undefined) {
                    assert.equal(err.message, c.expect.message, `${c.name}: message`);
                }
                if (c.expect.retryAfterSeconds !== undefined) {
                    assert.equal(err.retryAfterSeconds, c.expect.retryAfterSeconds, c.name);
                }
                return true;
            },
        );
    }
});

// With retries on, so a classifier that marked a client error retryable shows as
// a second request rather than passing because nothing could retry anyway.
test('a non-retryable error is sent once with retries on', async () => {
    for (const c of data.errors.filter((e) => !e.expect.retryable)) {
        const stub = stubFetch({ '1.1.1.1': { status: c.status, body: c.body, headers: c.headers } });
        const client = new VPNDetection({ fetch: stub.fetch, retries: 2 });
        await assert.rejects(() => client.lookup('1.1.1.1'), (err) => err.kind === c.expect.kind);
        assert.equal(stub.calls.length, 1, `${c.name} was retried`);
    }
});

test('batch dedupes, short-circuits bogons and keys by address', async () => {
    const c = data.batch.find((b) => b.name === 'dedup-bogon-and-order-free-keying');
    const stub = stubFetch({
        '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } },
        '8.8.8.8': { body: { ip: '8.8.8.8', is_vpn: false } },
    });
    const client = new VPNDetection({ fetch: stub.fetch });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    assert.equal(stub.calls.length, c.expect.httpRequests);
    for (const k of c.expect.bogonKeys) {
        assert.equal(got.get(k).isBogon, true, `${k} should be a local answer`);
    }
});

test('one bad address does not lose the rest of the batch', async () => {
    const c = data.batch.find((b) => b.name === 'partial-failure-does-not-fail-the-batch');
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const client = new VPNDetection({ fetch: stub.fetch, retries: 0 });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    for (const k of c.expect.errorKeys) {
        assert.ok(got.get(k) instanceof VPNDetectionError, `${k} should carry its error`);
        assert.equal(got.get(k).kind, c.expect.errorKinds[k], `${k} should be ${c.expect.errorKinds[k]}`);
    }
    assert.equal(got.get('1.1.1.1').isVpn, false, 'the good address still answered');
});

test('a cache hit issues no second request', async () => {
    const c = data.batch.find((b) => b.name === 'cache-hit-issues-no-second-request');
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const client = new VPNDetection({ fetch: stub.fetch });

    for (let i = 0; i < c.repeat; i++) {
        await client.lookupBatch(c.input);
    }
    assert.equal(stub.calls.length, c.expect.httpRequests);
});

// One POST /batch per chunk of 1000, and no cap on what a caller passes.
test('a large batch is sent in chunks of a thousand, whatever its size', async (t) => {
    for (const name of ['chunks-of-one-thousand', 'uncapped-input-is-chunked']) {
        await t.test(name, async () => {
            const c = data.batch.find((b) => b.name === name);
            const posts = [];
            const fetchFn = async (input) => {
                const sent = JSON.parse(await input.text()).ips;
                posts.push({ method: input.method, path: new URL(input.url).pathname, ips: sent });
                const results = Object.fromEntries(sent.map((ip) => [ip, { ip: ip, is_vpn: false }]));
                return new Response(JSON.stringify({ results: results, errors: {} }), {
                    status: 200, headers: { 'content-type': 'application/json' },
                });
            };
            const client = new VPNDetection({ fetch: fetchFn, cache: false });
            const got = await client.lookupBatch(c.input);

            assert.equal(posts.length, c.expect.httpRequests, 'one request per chunk');
            for (const post of posts) {
                assert.equal(`${post.method} ${post.path}`, 'POST /batch');
                assert.ok(post.ips.length <= 1000, `a chunk carried ${post.ips.length} addresses`);
            }
            const sent = posts.flatMap((p) => p.ips);
            assert.deepEqual(sent.sort(), [...c.input].sort(), 'each address sent once');
            assert.equal(got.size, c.expect.keyCount);
            for (const ip of c.input) {
                assert.equal(got.get(ip).ip, ip, `${ip} should be answered for itself`);
            }
        });
    }
});

// A per-entry failure carries no headers, so its 429 can only be a spent
// quota, and a 500 is the server's; neither is retried per entry, because
// retries belong to the call and the call succeeded.
test('an entry error is classified by its status', async () => {
    const c = data.batch.find((b) => b.name === 'an-entry-error-is-classified-by-its-status');
    const stub = stubFetch({
        '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } },
        '8.8.8.8': {
            status: 429, body: { error: 'overage cap reached; raise or remove it in Billing' },
        },
        '9.9.9.9': { status: 500, body: { error: 'lookup failed' } },
    });
    const client = new VPNDetection({ fetch: stub.fetch, retries: 3 });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    for (const [ip, kind] of Object.entries(c.expect.errorKinds)) {
        assert.ok(got.get(ip) instanceof VPNDetectionError, `${ip} should carry its error`);
        assert.equal(got.get(ip).kind, kind, `${ip} should be ${kind}`);
    }
    assert.equal(stub.calls.length, c.expect.httpRequests);
});

// An entry answered with `cap_reached` true is that entry's error, as a failing address's is: the
// batch itself returns, the entry's `result` is its answer, and nothing is retried.
test('a capped entry is that entry\'s error and the batch returns', async () => {
    const c = data.batch.find((b) => b.name === 'a-capped-entry-is-that-entrys-error');
    const routes = Object.fromEntries(Object.entries(c.served).map(([ip, body]) => [ip, { body: body }]));
    const stub = stubFetch(routes);
    const client = new VPNDetection({ fetch: stub.fetch, retries: 2 });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    for (const ip of c.expect.keys) {
        if (!c.expect.errorKeys.includes(ip)) {
            assert.ok(!(got.get(ip) instanceof VPNDetectionError), `${ip} is answered`);
            assert.equal(got.get(ip).raw.cap_reached, false, ip);
            continue;
        }
        const err = got.get(ip);
        assert.ok(err instanceof VPNDetectionError, `${ip} should carry its error`);
        assert.equal(err.kind, c.expect.errorKinds[ip], ip);
        assert.equal(err.retryable, c.expect.errorRetryable[ip], `${ip}: retryable`);
        assert.equal(err.status, c.expect.errorStatus[ip], `${ip}: status`);
        assert.equal(err.message, CAPPED, `${ip}: message`);
        assert.equal(err.result.ip, c.expect.errorResultIp[ip], `${ip}: result`);
        assert.deepEqual(err.result.raw, c.served[ip], `${ip}: the result is the entry's answer`);
        assert.equal(err.result.isVpn, undefined, `${ip}: a held member stays absent`);
    }
    assert.equal(stub.calls.length, c.expect.httpRequests);
});

// The cache holds a capped answer for a minute at most, and each hit raises again, a lookup's and a
// batch entry's alike, with no request.
test('a capped answer raises again from the cache', async () => {
    const c = data.batch.find((b) => b.name === 'a-capped-answer-raises-again-from-cache');
    const [ip] = c.input;
    const routes = Object.fromEntries(Object.entries(c.served).map(([addr, body]) => [addr, { body: body }]));
    const stub = stubFetch(routes);
    const client = new VPNDetection({ fetch: stub.fetch });

    for (let i = 0; i < c.repeat; i++) {
        await assert.rejects(() => client.lookup(ip), (err) => {
            assert.equal(err.kind, c.expect.errorKinds[ip], `lookup ${i}`);
            assert.deepEqual(err.result.raw, c.served[ip], `lookup ${i}: result`);
            return true;
        });
    }
    for (let i = 0; i < c.repeat; i++) {
        const got = await client.lookupBatch(c.input);
        assert.deepEqual([...got.keys()], c.expect.keys);
        assert.equal(got.get(ip).kind, c.expect.errorKinds[ip], `batch ${i}`);
        assert.deepEqual(got.get(ip).result.raw, c.served[ip], `batch ${i}: result`);
    }
    assert.equal(stub.calls.length, c.expect.httpRequests, 'one request holds every hit');
    const left = client.cache.getRemainingTTL(ip);
    assert.ok(left > 0 && left <= c.expect.maxTtlSeconds * 1000, `held ${left} ms`);
});

test('two clients never share a cached answer', async () => {
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const a = new VPNDetection({ fetch: stub.fetch, apiKey: 'key-a' });
    const b = new VPNDetection({ fetch: stub.fetch, apiKey: 'key-b' });

    await a.lookup('1.1.1.1');
    await b.lookup('1.1.1.1');
    // Two keys can be on different plans and so entitled to different fields;
    // a shared cache would serve one of them the other's shape.
    assert.equal(stub.calls.length, 2);
});

test('caching can be turned off', async () => {
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const client = new VPNDetection({ fetch: stub.fetch, cache: false });
    await client.lookup('1.1.1.1');
    await client.lookup('1.1.1.1');
    assert.equal(stub.calls.length, 2);
});

// The browser SDK has no database calls, so it reads the entitlement's and the lookup's cases
// and names the rest as not its own.
test('a closed vocabulary hands back a value it was not built with', async (t) => {
    const calls = {
        myEntitlement: ['/api/v1/entitlement', (client) => client.myEntitlement()],
        lookup: ['/2a02:8388:1a02:9d80::7a', (client, target) => client.lookup(target)],
    };
    const cases = data.vocabulary.cases;
    assert.ok(cases.length >= 7);
    const read = new Set();
    for (const c of cases) {
        if (!(c.call in calls)) {
            t.diagnostic(`${c.name}: ${c.call} is not a browser call`);
            continue;
        }
        const [path, call] = calls[c.call];
        const client = new VPNDetection({
            apiKey: 'k',
            retries: 0,
            fetch: async (input) => {
                const url = typeof input === 'string' ? input : input.url;
                assert.equal(decodeURIComponent(new URL(url).pathname), path, c.name);
                return new Response(JSON.stringify(c.answer), { headers: { 'content-type': 'application/json' } });
            },
        });
        const answer = await call(client, c.target);
        for (const [member, value] of Object.entries(c.expect)) {
            assert.deepEqual(member.split('.').reduce((v, step) => v[step], answer), value, `${c.name}: ${member}`);
        }
        read.add(c.call);
    }
    assert.deepEqual([...read].sort(), ['lookup', 'myEntitlement']);
});
