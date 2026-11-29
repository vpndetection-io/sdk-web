// A free-plan key past its organization's full answers for the UTC day gets the basics: no
// `is_vpn` (the spec stopped requiring it in 2026.11.28), no AS `type`, and `trial_expired` true.
// The client reads such an answer from a lookup, `myIp`, a batch entry, the cache and a store, and
// `Result.isVpn` keeps the `boolean` it had: an absent one reads `false`, while `raw` shows what was
// served. A present `is_vpn` reads as served, and one that is null or not a boolean is still no
// answer.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import ts from 'typescript';

import { VPNDetection } from '../dist/index.js';

const IP = '146.70.116.130';
const OTHER = '9.9.9.9';

const corpus = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
// The free key's basics: `trial_expired` true and no `is_vpn`.
const BASICS = corpus.lookup.find((c) => c.name === 'free-key-basics').body;

const served = (ip, extra = {}) => ({ ip: ip, is_relay: false, is_tor: false, trial_expired: true, ...extra });

// A fetch answering every lookup, myip and batch entry with `reply(ip)`, and counting its requests.
function api(reply) {
    const state = { calls: 0 };
    const fetch = async (input) => {
        state.calls += 1;
        const path = new URL(input.url).pathname;
        if (path === '/batch') {
            const ips = JSON.parse(await input.text()).ips;
            return Response.json({ results: Object.fromEntries(ips.map((ip) => [ip, reply(ip)])), errors: {} });
        }
        return Response.json(reply(path === '/myip' ? IP : decodeURIComponent(path.slice(1))));
    };
    return { fetch: fetch, state: state };
}

const client = (server, options = {}) => new VPNDetection({ fetch: server.fetch, retries: 2, ...options });

function assertBasics(result, label) {
    assert.equal(result.isVpn, false, `${label}: isVpn reads false`);
    assert.equal(typeof result.isVpn, 'boolean', `${label}: isVpn stays a boolean`);
    assert.ok(!('is_vpn' in result.raw), `${label}: raw shows is_vpn was left out`);
    assert.equal(result.trialExpired, true, `${label}: trialExpired is served`);
    assert.equal(result.isHosting, undefined, `${label}: a member the answer lacks stays absent`);
    assert.equal(result.ip, BASICS.ip, `${label}: ip`);
    assert.deepEqual(result.raw, BASICS, `${label}: raw is what was served`);
}

test('an answer without is_vpn is read by a lookup, myIp and a batch', async () => {
    const server = api((ip) => ({ ...BASICS, ip: ip === OTHER ? OTHER : BASICS.ip }));
    const c = client(server, { cache: false });

    assertBasics(await c.lookup(IP), 'lookup');
    assertBasics(await c.myIp(), 'myIp');
    const batch = await c.lookupBatch([IP, OTHER]);
    assertBasics(batch.get(IP), 'batch');
    assert.equal(batch.get(OTHER).isVpn, false, 'batch other');
    assert.ok(!('is_vpn' in batch.get(OTHER).raw), 'batch other: left out');
    assert.equal(server.state.calls, 3, 'a lookup, myIp and one batch request, none retried');
});

test('every corpus answer without is_vpn reads the same through each call', async () => {
    const cases = corpus.lookup.filter((c) => !('is_vpn' in c.body) && c.status === 200);
    assert.ok(cases.length >= 1, 'the corpus holds an answer without is_vpn');
    for (const c of cases) {
        const server = api(() => c.body);
        const cl = client(server, { cache: false });
        for (const result of [await cl.lookup(c.body.ip), await cl.myIp(), (await cl.lookupBatch([c.body.ip])).get(c.body.ip)]) {
            assert.equal(result.isVpn, false, c.name);
            assert.ok(!('is_vpn' in result.raw), c.name);
            assert.deepEqual(result.raw, c.body, `${c.name}: raw is as served`);
        }
    }
});

test('the in-memory cache and a store give the same reading as the network', async () => {
    const entries = new Map();
    const store = {
        get: (key) => entries.get(key),
        set: (key, result) => void entries.set(key, structuredClone(result)),
    };
    const server = api(() => BASICS);
    const first = client(server, { cache: { store: store } });
    assertBasics(await first.lookup(IP), 'network');
    assertBasics(await first.lookup(IP), 'memory');
    assert.equal(server.state.calls, 1, 'the second lookup was a cache hit');

    const second = client(server, { cache: { store: store } });
    assertBasics(await second.lookup(IP), 'store');
    assert.equal(server.state.calls, 1, 'the store answered without a request');

    const batch = await client(server, { cache: { store: store } }).lookupBatch([IP]);
    assertBasics(batch.get(IP), 'store through a batch');
    assert.equal(server.state.calls, 1, 'the store answered the batch without a request');
});

test('a present is_vpn reads as served', async () => {
    for (const isVpn of [true, false]) {
        const c = client(api((ip) => served(ip, { is_vpn: isVpn })), { cache: false });
        for (const result of [await c.lookup(IP), await c.myIp(), (await c.lookupBatch([IP])).get(IP)]) {
            assert.equal(result.isVpn, isVpn);
            assert.equal(result.raw.is_vpn, isVpn);
        }
    }
});

test('an is_vpn that is null or not a boolean is a retried server_error', async () => {
    for (const isVpn of [null, 'no', 1, 0, {}, []]) {
        const label = JSON.stringify(isVpn);
        for (const [name, call] of [['lookup', (c) => c.lookup(IP)], ['myIp', (c) => c.myIp()]]) {
            const server = api((ip) => served(ip, { is_vpn: isVpn }));
            await assert.rejects(() => call(client(server, { cache: false })), (err) => {
                assert.equal(err.kind, 'server_error', `${name} ${label}: ${err.message}`);
                assert.equal(err.status, 200, `${name} ${label}`);
                return true;
            });
            assert.equal(server.state.calls, 3, `${name} ${label} is retried`);
        }
        // One entry it cannot read is that address's error alone, beside one it can.
        const server = api((ip) => (ip === IP ? BASICS : served(ip, { is_vpn: isVpn })));
        const out = await client(server, { cache: false }).lookupBatch([IP, OTHER]);
        assertBasics(out.get(IP), `batch ${label}`);
        assert.equal(out.get(OTHER).kind, 'server_error', `batch entry ${label}`);
    }
});

test('an answer without its ip is still a retried server_error', async () => {
    const { ip: _gone, ...noIp } = BASICS;
    for (const [name, call] of [['lookup', (c) => c.lookup(IP)], ['myIp', (c) => c.myIp()]]) {
        const server = api(() => noIp);
        await assert.rejects(() => call(client(server, { cache: false })), (err) => err.kind === 'server_error');
        assert.equal(server.state.calls, 3, `${name} is retried`);
    }
    const out = await client(api((ip) => (ip === IP ? BASICS : noIp)), { cache: false }).lookupBatch([IP, OTHER]);
    assert.equal(out.get(OTHER).kind, 'server_error');
});

// The checked members are held to the spec: `ip` alone is required, and `is_vpn` may be absent, never null.
const GENERATED = readFileSync(new URL('../src/generated/types.gen.ts', import.meta.url), 'utf8');

test('is_vpn is an optional member of the generated type, and listed as never null', async () => {
    const shapes = await import('../dist/shapes.js');
    const block = GENERATED.split('export type LookupResponse = {\n')[1]?.split('\n};')[0];
    assert.ok(block !== undefined, 'types.gen.ts has no LookupResponse');
    const optional = [...block.matchAll(/^ {4}(is_vpn)\?: (.*)$/gm)].filter((m) => !/\| null;$/.test(m[2])).map((m) => m[1]);
    assert.deepEqual(optional, ['is_vpn']);
    assert.deepEqual([...shapes.LOOKUP_NOT_NULL], ['is_vpn']);
    assert.deepEqual([...shapes.LOOKUP_MEMBERS], ['ip']);
});

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROGRAM = `${ROOT}held-is-vpn-check.ts`;

// Typed as the previous release typed them: each assignment is a compile error once `isVpn` moves.
const SOURCE = `
import type { LookupResponse, Result } from './dist/index.js';

export function held(r: Result, raw: LookupResponse): void {
    const flags: boolean[] = [r.isVpn, r.raw.is_vpn, raw.is_vpn];
    const whole: LookupResponse = { ip: '', is_vpn: false };
    const vpn: boolean = r.isVpn === true || raw.is_vpn === true;
    void [flags, whole, vpn];
}
`;

test('a program typed against the previous release still compiles: isVpn stays a boolean', () => {
    const options = {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
        strict: true, noEmit: true, skipLibCheck: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    };
    const host = ts.createCompilerHost(options);
    const read = host.getSourceFile.bind(host);
    host.getSourceFile = (name, ...rest) => (
        name === PROGRAM ? ts.createSourceFile(name, SOURCE, ts.ScriptTarget.ES2022) : read(name, ...rest)
    );
    const exists = host.fileExists.bind(host);
    host.fileExists = (name) => name === PROGRAM || exists(name);

    const program = ts.createProgram([PROGRAM], options, host);
    const errors = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    assert.deepEqual(errors, []);
});
