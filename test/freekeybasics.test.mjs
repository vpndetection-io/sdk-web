// An answer past a reached cap comes with the basics: no `is_vpn` (the spec stopped requiring it in
// 2026.11.28), no AS `type`, and `cap_reached` true. Such an answer raises `quota_exceeded` from a
// lookup, `myIp`, a batch entry, the cache and a store, with the answer as the error's `result`,
// where `isVpn` and `asn.type` read as absent, never `false` or an empty string, and `raw` shows what
// was served. A present `is_vpn` reads as served, and one that is null or not a boolean is still no
// answer.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import ts from 'typescript';

import { CappedAnswerError, VPNDetection, VPNDetectionError } from '../dist/index.js';

const IP = '146.70.116.130';
const OTHER = '9.9.9.9';

const corpus = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
// The free key's basics: `cap_reached` true and no `is_vpn`.
const BASICS = corpus.lookup.find((c) => c.name === 'free-key-basics').body;

const served = (ip, extra = {}) => ({ ip: ip, is_relay: false, is_tor: false, cap_reached: false, ...extra });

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

const CAPPED = 'the organization\'s quota is used up; this answer has the basics';

// The error a capped answer raises, whose `result` is the basics and nothing more.
function assertCapped(err, label) {
    assert.ok(err instanceof VPNDetectionError, `${label}: raised ${String(err)}`);
    assert.equal(err.kind, 'quota_exceeded', `${label}: kind`);
    assert.equal(err.status, 200, `${label}: status`);
    assert.equal(err.retryable, false, `${label}: retryable`);
    assert.equal(err.message, CAPPED, `${label}: message`);
    const result = err.result;
    assert.equal(result.isVpn, undefined, `${label}: isVpn is absent, not false`);
    assert.ok(!('isVpn' in result), `${label}: isVpn is not a member`);
    assert.ok(!('is_vpn' in result.raw), `${label}: raw shows is_vpn was left out`);
    assert.equal(result.asn.type, undefined, `${label}: asn.type is absent, not an empty string`);
    assert.equal(result.capReached, true, `${label}: capReached is served`);
    assert.equal(result.isHosting, undefined, `${label}: a member the answer lacks stays absent`);
    assert.equal(result.ip, BASICS.ip, `${label}: ip`);
    assert.deepEqual(result.raw, BASICS, `${label}: raw is what was served`);
}

// What a call raises, or the answer it returned, as a value to judge.
async function outcome(call) {
    try {
        return { answer: await call() };
    } catch (err) {
        return { err: err };
    }
}

const calls = (c) => ({
    lookup: () => c.lookup(IP),
    myIp: () => c.myIp(),
    // A batch entry's value is its error, returned rather than thrown: raised here to judge it alike.
    batch: async () => {
        const entry = (await c.lookupBatch([IP, OTHER])).get(IP);
        if (entry instanceof VPNDetectionError) {
            throw entry;
        }
        return entry;
    },
});

test('an answer without is_vpn raises from a lookup, myIp and a batch, each sent once', async () => {
    const server = api((ip) => ({ ...BASICS, ip: ip === OTHER ? OTHER : BASICS.ip }));
    const c = client(server, { cache: false });

    for (const [name, call] of Object.entries(calls(c))) {
        const { answer, err } = await outcome(call);
        assert.equal(answer, undefined, `${name}: nothing is returned past the cap`);
        assertCapped(err, name);
    }
    const other = (await c.lookupBatch([OTHER])).get(OTHER);
    assert.equal(other.kind, 'quota_exceeded', 'batch other');
    assert.equal(other.result.isVpn, undefined, 'batch other');
    assert.ok(!('is_vpn' in other.result.raw), 'batch other: left out');
    assert.equal(server.state.calls, 4, 'a lookup, myIp and two batch requests, none retried');
});

test('every corpus answer without is_vpn reads absent, and raises when it is capped', async () => {
    const cases = corpus.lookup.filter((c) => !('is_vpn' in c.body) && c.status === 200);
    assert.ok(cases.some((c) => c.body.cap_reached === true), 'the corpus holds a capped answer without is_vpn');
    for (const c of cases) {
        const cl = client(api(() => c.body), { cache: false });
        for (const [name, call] of Object.entries(calls(cl))) {
            const { answer, err } = await outcome(call);
            const result = c.body.cap_reached === true ? err.result : answer;
            assert.equal(err === undefined, c.body.cap_reached !== true, `${c.name} ${name}: raises exactly when capped`);
            assert.equal(result.isVpn, undefined, `${c.name} ${name}`);
            assert.ok(!('is_vpn' in result.raw), `${c.name} ${name}`);
            assert.deepEqual(result.raw, c.body, `${c.name} ${name}: raw is as served`);
        }
    }
});

test('the in-memory cache and a store raise as the network does', async () => {
    const entries = new Map();
    const store = {
        get: (key) => entries.get(key),
        set: (key, result) => void entries.set(key, structuredClone(result)),
    };
    const server = api(() => BASICS);
    const first = client(server, { cache: { store: store } });
    assertCapped((await outcome(() => first.lookup(IP))).err, 'network');
    assertCapped((await outcome(() => first.lookup(IP))).err, 'memory');
    assert.equal(server.state.calls, 1, 'the second lookup was a cache hit');

    const second = client(server, { cache: { store: store } });
    assertCapped((await outcome(() => second.lookup(IP))).err, 'store');
    assert.equal(server.state.calls, 1, 'the store answered without a request');

    const batch = await client(server, { cache: { store: store } }).lookupBatch([IP]);
    assertCapped(batch.get(IP), 'store through a batch');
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
        assertCapped(out.get(IP), `batch ${label}`);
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

test('is_vpn is an optional member of the generated type, and served as null is no answer', async () => {
    const shapes = await import('../dist/shapes.js');
    const block = GENERATED.split('export type LookupResponse = {\n')[1]?.split('\n};')[0];
    assert.ok(block !== undefined, 'types.gen.ts has no LookupResponse');
    const optional = [...block.matchAll(/^ {4}(is_vpn)\?: (.*)$/gm)].filter((m) => !/\| null;$/.test(m[2])).map((m) => m[1]);
    assert.deepEqual(optional, ['is_vpn']);
    assert.equal(shapes.isLookup({ ip: IP }), true);
    assert.equal(shapes.isLookup({ ip: IP, is_vpn: null }), false);
    assert.deepEqual([...shapes.LOOKUP_MEMBERS], ['ip']);
});

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROGRAM = `${ROOT}held-members-check.ts`;

// The messages a program's compile errors give, for a source file written beside `dist`.
function compileErrors(source) {
    const options = {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
        strict: true, noEmit: true, skipLibCheck: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    };
    const host = ts.createCompilerHost(options);
    const read = host.getSourceFile.bind(host);
    host.getSourceFile = (name, ...rest) => (
        name === PROGRAM ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022) : read(name, ...rest)
    );
    const exists = host.fileExists.bind(host);
    host.fileExists = (name) => name === PROGRAM || exists(name);

    const program = ts.createProgram([PROGRAM], options, host);
    return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

test('a held member is typed as absence, and a catch has the answer typed as Result', () => {
    assert.deepEqual(compileErrors(`
import { CappedAnswerError, VPNDetectionError } from './dist/index.js';
import type { LookupResponse, Result } from './dist/index.js';

export function held(r: Result, raw: LookupResponse, err: VPNDetectionError, raised: CappedAnswerError): void {
    const answer: Result = raised.result;
    void answer;
    const vpn: boolean | undefined = r.isVpn;
    const flagged: boolean = r.isVpn === true || raw.is_vpn === true || (r.isVpn ?? false);
    const type: string | undefined = r.asn?.type;
    const basics: Result | undefined = err.result;
    const capped: boolean | undefined = basics?.capReached;
    const whole: LookupResponse = { ip: '' };
    void [vpn, flagged, type, capped, whole];
}
`), []);
});

test('how a proxy matched is typed as the two values the spec lists', () => {
    assert.deepEqual(compileErrors(`
import type { Result } from './dist/index.js';

export function matched(r: Result): void {
    const resproxy: 'address' | 'block' | undefined = r.resproxy?.match;
    const mobproxy: 'address' | 'block' | undefined = r.mobproxy?.match;
    void [resproxy, mobproxy, r.raw.resproxy?.match === 'block'];
}
`), []);
});

test('a program that reads isVpn or asn.type as always present no longer compiles', () => {
    for (const [line, message] of [
        ['const vpn: boolean = r.isVpn;', /undefined/],
        ['const vpn: boolean = r.raw.is_vpn;', /undefined/],
        ['const type: string = r.asn!.type;', /undefined/],
        ['const gone = r.trialExpired;', /trialExpired/],
        ['const method = r.vpn?.method;', /method/],
    ]) {
        const errors = compileErrors(`
import type { Result } from './dist/index.js';

export function held(r: Result): void {
    ${line}
}
`);
        assert.equal(errors.length > 0, true, `${line} compiles`);
        assert.match(errors.join('\n'), message, line);
    }
});
