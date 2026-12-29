// Every call takes a `signal`: aborting it rejects the call with the signal's reason, ends its request
// and its retries, and keeps nothing. A request other calls wait on goes on for them.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError } from '../dist/index.js';

const IP = '45.83.91.1';

// Every request waits to be answered by the test, and fails as fetch does when its signal aborts.
function held() {
    const requests = [];
    const fetch = async (input) => {
        const body = await input.clone().text();
        return new Promise((resolve, reject) => {
            const request = {
                path: new URL(input.url).pathname,
                body: body,
                signal: input.signal,
                answer: (json, init) => resolve(Response.json(json, init)),
            };
            input.signal.addEventListener('abort', () => reject(input.signal.reason));
            requests.push(request);
        });
    };
    return { fetch: fetch, requests: requests };
}

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition) {
    for (let i = 0; i < 200 && !condition(); i++) {
        await tick(5);
    }
    assert.ok(condition(), 'what was waited for never happened');
}

// A call's outcome, taken at once so that no rejection goes unhandled.
function outcome(promise) {
    const state = { done: false };
    void promise.then(
        (value) => Object.assign(state, { done: true, value: value }),
        (error) => Object.assign(state, { done: true, error: error }),
    );
    return state;
}

const answerFor = (ip) => ({ ip: ip, is_vpn: true, is_tor: false });
const batchAnswer = (request) => ({
    results: Object.fromEntries(JSON.parse(request.body).ips.map((ip) => [ip, answerFor(ip)])), errors: {},
});

const CALLS = {
    'lookup': (client, options) => client.lookup(IP, options),
    'lookup without a cache': (client, options) => client.lookup(IP, options),
    'myIp': (client, options) => client.myIp(options),
    'lookupBatch': (client, options) => client.lookupBatch([IP, '45.83.91.2'], options),
    'lookupBatch without a cache': (client, options) => client.lookupBatch([IP, '45.83.91.2'], options),
    'myEntitlement': (client, options) => client.myEntitlement(options),
    'oauth.metadata': (client, options) => client.oauth.metadata(options),
    'oauth.exchangeAuthorizationCode': (client, options) => client.oauth.exchangeAuthorizationCode(
        'id', 'code', 'verifier', 'http://127.0.0.1/cb', options,
    ),
    'oauth.exchangeRefreshToken': (client, options) => client.oauth.exchangeRefreshToken('id', 'token', options),
    'oauth.revoke': (client, options) => client.oauth.revoke('id', 'token', options),
};

const clientFor = (name, server) => new VPNDetection({
    apiKey: 'k', fetch: server.fetch, timeoutMs: 3000,
    ...(name.endsWith('without a cache') ? { cache: false } : {}),
});

for (const [name, call] of Object.entries(CALLS)) {
    test(`${name}: a cancel rejects with the signal's reason and ends the request`, async () => {
        const server = held();
        const controller = new AbortController();
        const reason = new Error('the visitor left');
        const state = outcome(call(clientFor(name, server), { signal: controller.signal }));
        await until(() => server.requests.length === 1);

        controller.abort(reason);
        await tick();

        assert.ok(state.done, 'the call went on');
        assert.equal(state.error, reason);
        assert.ok(server.requests[0].signal.aborted, 'the request went on');
        assert.equal(server.requests.length, 1, 'it was retried');
    });

    test(`${name}: a signal already aborted sends nothing`, async () => {
        const server = held();
        const signal = AbortSignal.abort();
        const state = outcome(call(clientFor(name, server), { signal: signal }));
        await tick();

        assert.ok(state.done, 'the call went on');
        assert.equal(state.error, signal.reason);
        assert.ok(!(state.error instanceof VPNDetectionError), 'a cancel read as a failure of the API');
        assert.equal(server.requests.length, 0);
    });
}

test('a cancel ends the wait between two attempts, and the attempts', async () => {
    const waits = [{ status: 503 }, { status: 429, headers: { 'retry-after': '30' } }];
    for (const [name, call] of [['lookup', CALLS.lookup], ['myIp', CALLS.myIp], ['lookupBatch', CALLS.lookupBatch]]) {
        for (const init of waits) {
            const server = held();
            const controller = new AbortController();
            // A reason that is no Error comes back as it is too.
            const state = outcome(call(clientFor(name, server), { signal: controller.signal, retries: 5 }));
            await until(() => server.requests.length === 1);
            server.requests[0].answer({ error: 'busy' }, init);
            await tick();
            assert.ok(!state.done, `${name} ${init.status}: nothing was being waited out`);

            controller.abort('stop');
            await tick();

            assert.equal(state.error, 'stop', `${name} ${init.status}`);
            await tick(1200);
            assert.equal(server.requests.length, 1, `${name} ${init.status}: retried after the cancel`);
        }
    }
});

test('a shared lookup goes on for the others when one cancels, whichever sent it', async () => {
    for (const canceled of [0, 1]) {
        const server = held();
        const client = new VPNDetection({ fetch: server.fetch });
        const controllers = [new AbortController(), new AbortController()];
        const calls = controllers.map((c) => outcome(client.lookup(IP, { signal: c.signal })));
        const third = outcome(client.lookup(IP));
        await until(() => server.requests.length === 1);

        controllers[canceled].abort('left');
        await tick();
        assert.equal(calls[canceled].error, 'left');
        assert.ok(!calls[1 - canceled].done && !third.done, 'a cancel ended another call');
        assert.ok(!server.requests[0].signal.aborted);

        server.requests[0].answer(answerFor(IP));
        await until(() => calls[1 - canceled].done && third.done);
        assert.equal(calls[1 - canceled].value.ip, IP);
        assert.equal(third.value.ip, IP);
        assert.equal(server.requests.length, 1);
    }
});

test('the last cancel ends a shared request, and nothing of it is kept', async () => {
    const server = held();
    const written = [];
    const store = { get: () => undefined, set: (key) => written.push(key) };
    const client = new VPNDetection({ fetch: server.fetch, cache: { store: store } });
    const controllers = [new AbortController(), new AbortController()];
    const calls = controllers.map((c) => outcome(client.lookup(IP, { signal: c.signal })));
    await until(() => server.requests.length === 1);

    controllers[0].abort('first');
    await tick();
    assert.ok(!server.requests[0].signal.aborted, 'ended while a call still waited');
    controllers[1].abort('last');
    // A call made at once must not join the request just ended.
    const next = outcome(client.lookup(IP));
    await until(() => server.requests.length === 2);
    assert.ok(server.requests[0].signal.aborted, 'the request went on');
    assert.deepEqual(calls.map((c) => c.error), ['first', 'last']);

    server.requests[1].answer(answerFor(IP));
    await until(() => next.done);
    assert.equal(next.value.ip, IP);
    assert.equal(written.length, 1);
});

test('a cancel while the store is read sends nothing', async () => {
    const server = held();
    const read = [];
    const store = { get: () => new Promise((resolve) => read.push(resolve)), set: () => {} };
    const client = new VPNDetection({ fetch: server.fetch, cache: { store: store } });
    for (const call of [
        (options) => client.lookup(IP, options),
        (options) => client.lookupBatch(['45.83.91.2', '45.83.91.3'], options),
    ]) {
        const controller = new AbortController();
        const state = outcome(call({ signal: controller.signal }));
        await tick();

        controller.abort('left');
        await tick();
        assert.equal(state.error, 'left');
        read.splice(0).forEach((resolve) => resolve(undefined));
        await tick();
        assert.equal(server.requests.length, 0);
    }
});

// Enough for three chunks of 1000.
const MANY = Array.from({ length: 2500 }, (_, i) => `9.9.${i >> 8}.${i & 255}`);

test('a canceled batch sends no waiting chunk and keeps nothing', async () => {
    for (const cache of [{}, false]) {
        const server = held();
        const client = new VPNDetection({ fetch: server.fetch, cache: cache, concurrency: 1 });
        const controller = new AbortController();
        const state = outcome(client.lookupBatch(MANY, { signal: controller.signal }));
        await until(() => server.requests.length === 1);

        controller.abort('left');
        await tick(100);

        assert.equal(state.error, 'left');
        assert.ok(server.requests[0].signal.aborted, 'the request went on');
        assert.equal(server.requests.length, 1, 'a waiting chunk was sent');

        // The client's slots are free again, and nothing was cached.
        const next = outcome(client.lookupBatch(MANY.slice(0, 2)));
        await until(() => server.requests.length === 2);
        server.requests[1].answer(batchAnswer(server.requests[1]));
        await until(() => next.done);
        assert.equal(next.value.size, 2);
    }
});

test('a canceled batch still asks for what another call waits on, and no more', async () => {
    const server = held();
    const client = new VPNDetection({ fetch: server.fetch, concurrency: 1 });
    const controller = new AbortController();
    const batch = outcome(client.lookupBatch(MANY, { signal: controller.signal }));
    await until(() => server.requests.length === 1);
    // One address of the chunk in flight, one of a chunk still waiting.
    const sent = outcome(client.lookup(MANY[0]));
    const waiting = outcome(client.lookup(MANY[2000]));

    controller.abort('left');
    await tick();
    assert.equal(batch.error, 'left');
    assert.ok(!server.requests[0].signal.aborted, 'ended while a lookup still waited');
    server.requests[0].answer(batchAnswer(server.requests[0]));
    await until(() => server.requests.length === 2);
    assert.deepEqual(JSON.parse(server.requests[1].body).ips, [MANY[2000]]);
    server.requests[1].answer(batchAnswer(server.requests[1]));
    await until(() => sent.done && waiting.done);
    assert.equal(sent.value.ip, MANY[0]);
    assert.equal(waiting.value.ip, MANY[2000]);
    await tick(100);
    assert.equal(server.requests.length, 2);
});

test('a retry after a cancel asks only for what another call still waits on', async () => {
    const server = held();
    const client = new VPNDetection({ fetch: server.fetch });
    const controller = new AbortController();
    const batch = outcome(client.lookupBatch(MANY.slice(0, 1000), { signal: controller.signal }));
    await until(() => server.requests.length === 1);
    const other = outcome(client.lookup(MANY[7]));
    server.requests[0].answer({ error: 'busy' }, { status: 429, headers: { 'retry-after': '1' } });
    await tick();

    controller.abort('left');
    await tick(1500);
    await until(() => server.requests.length === 2);
    assert.equal(batch.error, 'left');
    assert.deepEqual(JSON.parse(server.requests[1].body).ips, [MANY[7]]);
    server.requests[1].answer(batchAnswer(server.requests[1]));
    await until(() => other.done);
    assert.equal(other.value.ip, MANY[7]);
});

test('a lookup canceled on a batch\'s address leaves the batch alone, and the reverse', async () => {
    const server = held();
    const client = new VPNDetection({ fetch: server.fetch });
    const first = new AbortController();
    const batch = outcome(client.lookupBatch([IP, '45.83.91.2']));
    const lookup = outcome(client.lookup(IP, { signal: first.signal }));
    await until(() => server.requests.length === 1);

    first.abort('left');
    await tick();
    assert.equal(lookup.error, 'left');
    assert.ok(!server.requests[0].signal.aborted);
    server.requests[0].answer(batchAnswer(server.requests[0]));
    await until(() => batch.done);
    assert.equal(batch.value.get(IP).ip, IP);

    // A batch that only joined a lookup's request ends it once both have canceled.
    const lead = new AbortController();
    const follow = new AbortController();
    const one = outcome(client.lookup('45.83.91.9', { signal: lead.signal }));
    const joined = outcome(client.lookupBatch(['45.83.91.9'], { signal: follow.signal }));
    await until(() => server.requests.length === 2);
    follow.abort('batch');
    await tick();
    assert.ok(!server.requests[1].signal.aborted && !one.done);
    lead.abort('lookup');
    await tick();
    assert.ok(server.requests[1].signal.aborted);
    assert.deepEqual([joined.error, one.error], ['batch', 'lookup']);
});

test('a signal that could cancel nothing is refused before any request', async () => {
    const server = held();
    const client = new VPNDetection({ fetch: server.fetch });
    for (const [name, call] of Object.entries(CALLS)) {
        await assert.rejects(() => call(client, { signal: {} }), (err) => err.kind === 'bad_request', name);
    }
    assert.equal(server.requests.length, 0);
});
