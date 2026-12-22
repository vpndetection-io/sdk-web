// An answer past a reached cap, a free key's full answers for the day or a paid key's quota, can
// change as soon as the organization's UTC day, plan or cap does, so it is cached for a minute at
// most, in memory and in a store, rather than for the client's TTL, and raises each time it is read.
// Only `cap_reached` shortens it.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError } from '../dist/index.js';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

const FLAGS = {
    '45.83.91.1': {},
    '45.83.91.2': { cap_reached: false },
    '45.83.91.3': { cap_reached: true },
    // A member no answer carries any more: it shortens nothing.
    '45.83.91.4': { trial_expired: true },
};

// Answers a lookup and a batch with each address's flags, counting requests.
function api() {
    const state = { requests: 0 };
    const answer = (ip) => ({ ip: ip, is_vpn: false, ...FLAGS[ip] });
    const fetch = async (input) => {
        state.requests += 1;
        const path = new URL(input.url).pathname;
        if (path === '/batch') {
            const ips = JSON.parse(await input.text()).ips;
            return Response.json({ results: Object.fromEntries(ips.map((ip) => [ip, answer(ip)])), errors: {} });
        }
        return Response.json(answer(decodeURIComponent(path.slice(1))));
    };
    return { fetch: fetch, state: state };
}

function recordingStore() {
    const sets = new Map();
    return {
        sets: sets,
        get: () => undefined,
        set: (key, _result, ttlMs) => {
            sets.set(key.slice(key.lastIndexOf(':') + 1), ttlMs);
        },
    };
}

const CASES = [
    ['45.83.91.1', HOUR, HOUR],
    ['45.83.91.2', HOUR, HOUR],
    ['45.83.91.3', HOUR, MINUTE],
    ['45.83.91.4', HOUR, HOUR],
    ['45.83.91.3', 5000, 5000],
    ['45.83.91.1', 5000, 5000],
];

for (const how of ['lookup', 'lookupBatch']) {
    test(`${how}: each answer is cached as long as its flags allow`, async () => {
        for (const [ip, ttlMs, want] of CASES) {
            const store = recordingStore();
            const client = new VPNDetection({ fetch: api().fetch, cache: { ttlMs: ttlMs, store: store } });

            const capped = FLAGS[ip].cap_reached === true;
            if (how === 'lookup') {
                if (capped) {
                    await assert.rejects(() => client.lookup(ip), (err) => err.kind === 'quota_exceeded');
                } else {
                    await client.lookup(ip);
                }
            } else {
                const got = await client.lookupBatch([ip, '45.83.91.1']);
                assert.equal(got.get(ip) instanceof VPNDetectionError, capped, `${ip} is an error exactly when capped`);
            }

            const left = client.cache.getRemainingTTL(ip);
            assert.ok(left <= want && left > want - 1000, `${ip} under ${ttlMs} ms held ${left} ms`);
            assert.equal(store.sets.get(ip), want, `${ip} under ${ttlMs} ms stored`);
        }
    });
}

test('a capped answer is still cached, so a repeat sends nothing and raises again', async () => {
    const server = api();
    const client = new VPNDetection({ fetch: server.fetch });

    for (let i = 0; i < 3; i++) {
        await assert.rejects(() => client.lookup('45.83.91.3'), (err) => {
            assert.equal(err.kind, 'quota_exceeded', `read ${i}`);
            assert.equal(err.result.capReached, true, `read ${i}`);
            return true;
        });
    }

    assert.equal(server.state.requests, 1);
});

// lru-cache reads a zero or NaN TTL as none, so a reduced answer would stay for good.
test('a cache TTL or size that is not a whole number from 1 is refused where it is set', () => {
    const refused = [
        ['ttlMs', 0], ['ttlMs', NaN], ['ttlMs', -1], ['ttlMs', 1.5], ['ttlMs', Infinity], ['ttlMs', '1000'],
        ['max', 0], ['max', NaN], ['max', -1], ['max', 1.5], ['max', Infinity], ['max', '10'],
    ];
    for (const [name, value] of refused) {
        assert.throws(() => new VPNDetection({ fetch: api().fetch, cache: { [name]: value } }), (err) => {
            assert.ok(err instanceof VPNDetectionError, `${name} ${String(value)}: wrong error type`);
            assert.equal(err.kind, 'bad_request', `${name} ${String(value)}`);
            assert.match(err.message, new RegExp(`cache\\.${name}`), `${name} ${String(value)}`);
            return true;
        });
    }
    for (const cache of [{ ttlMs: null, max: null }, { ttlMs: 1, max: 1 }]) {
        assert.doesNotThrow(() => new VPNDetection({ fetch: api().fetch, cache: cache }));
    }
});

// A Map holds 2^24 entries at most in V8, so no larger cache could fill; lru-cache allocates room
// for `max` at once, and threw a bare RangeError from 2^32.
test('a cache size past what a Map holds is refused where it is set', () => {
    for (const max of [2 ** 24 + 1, 2 ** 31, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
        assert.throws(() => new VPNDetection({ fetch: api().fetch, cache: { max: max } }), (err) => {
            assert.ok(err instanceof VPNDetectionError, `${max}: ${err}`);
            assert.equal(err.kind, 'bad_request', String(max));
            assert.equal(err.message, 'cache.max must be at most 16777216', String(max));
            return true;
        });
    }
    // Allowed, and held to what a full cache can evict from: past 2^23 a set threw a bare RangeError.
    assert.equal(new VPNDetection({ fetch: api().fetch, cache: { max: 2 ** 24 } }).cache.max, 2 ** 23);
});
