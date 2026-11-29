// The staging fixtures the test files share: one client per tier, one lookup
// per tier, and the shape rules that hold whatever the plan.
//
// The package runs here under Node, which has fetch and Web Crypto as a browser
// does; what only a browser can show is the repo's own browser test.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { VPNDetection, VPNDetectionError } from 'vpndetection-web';

import { keyFor } from './tiers.mjs';

export const STAGING = 'https://api-staging.vpndetection.io';

// A stable VPN address, and the one the README teaches.
export const PROBE = '45.83.91.1';

const require = createRequire(import.meta.url);
export const INSTALLED_VERSION = require('vpndetection-web/package.json').version;

// One entry per dataset the API answers about. `required` is what a POPULATED
// detail object carries on every tier; `optional` is the max-only remainder,
// which is absent rather than empty on a lower plan.
const CLASS_KEYS = ['provider', 'provider_name', 'confidence', 'last_seen'];
const PROXY_KEYS = [
    'provider', 'provider_name', 'first_seen', 'last_seen', 'hits', 'hits_days_pct', 'providers_num',
];
export const MEMBERS = {
    vpn: { required: ['provider', 'provider_name', 'last_seen'], optional: ['confidence'] },
    hosting: { required: CLASS_KEYS, optional: [] },
    relay: { required: CLASS_KEYS, optional: [] },
    tor: { required: CLASS_KEYS, optional: [] },
    cdn: { required: CLASS_KEYS, optional: [] },
    resproxy: { required: PROXY_KEYS, optional: [] },
    dcproxy: { required: PROXY_KEYS, optional: [] },
    mobproxy: { required: PROXY_KEYS, optional: [] },
    pubproxy: {
        required: ['entry', 'exit', 'protocols', 'num_ports', 'num_proxies', 'last_seen', 'last_usable'],
        optional: [],
    },
};

// The network and service members, read by the client from 1.6.0: an older
// install drops them, so they join the lists only once it reads them.
export const READS_NETWORK_MEMBERS = needsVersion('1.6.0', 'the network and service members') === false;
const WEB_KEYS = [
    'port', 'tls_ok', 'session_ok', 'status_code', 'server', 'location', 'title', 'cert_subject_cn',
    'cert_subject_o', 'cert_issuer_dn', 'cert_browser_trusted', 'tls_version', 'first_seen', 'last_seen',
];
if (READS_NETWORK_MEMBERS) {
    Object.assign(MEMBERS, {
        carrier: { required: ['name', 'mcc', 'mnc', 'country', 'confidence'], optional: [] },
        satellite: {
            required: ['provider', 'provider_name', 'orbit', 'segment', 'country', 'asn', 'confidence'], optional: [],
        },
        ssh: { required: ['port', 'banner', 'host_key_fp', 'session_ok', 'first_seen', 'last_seen'], optional: [] },
        smtp: { required: ['port', 'banner', 'session_ok', 'first_seen', 'last_seen'], optional: [] },
        dns_resolver: {
            required: ['port', 'recursion_available', 'rcode', 'answer_correct', 'first_seen', 'last_seen'],
            optional: [],
        },
        bittorrent: {
            required: [
                'verified', 'id_matches_ip', 'first_seen', 'last_seen', 'last_reachable', 'days_seen', 'num_ports',
                'peak_num_ports', 'indexer', 'clients',
            ],
            optional: [],
        },
    });
}

// is_bot and bot, read by the client from 1.7.0. A populated bot carries its ten
// documented keys. Both are a paid plan's: the basics may carry is_bot while the API still
// serves it, never bot, so every check here takes either present or absent.
if (needsVersion('1.7.0', 'is_bot and bot') === false) {
    MEMBERS.bot = {
        required: [
            'provider', 'provider_name', 'agents', 'categories', 'verified', 'identity', 'verified_by', 'confidence',
            'first_seen', 'last_seen',
        ],
        optional: [],
    };
}

// The AS's type, a paid plan's member the basics may carry or omit while the API still
// serves it. The client reads an answer without it from 1.9.0, and from 2.0.0 a Result's `asn.type`
// is absent where the wire left it out, never an empty string.
export const READS_KEYLESS_ASN = needsVersion('1.9.0', 'an answer without the AS type') === false;

// user_agent, sent and read by the client from 1.8.0: present only when a lookup
// sent a user agent, with every field, and then carrying its three documented keys.
export const SENDS_USER_AGENT = needsVersion('1.8.0', 'user_agent');
export const USER_AGENT_KEYS = ['agent', 'kind', 'verdict'];

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

// Wire name to the property the client maps it onto, which is what lets a test
// say "this field is absent" about both halves at once.
export const RESULT_PROP = { ip: 'ip' };
for (const name of Object.keys(MEMBERS)) {
    RESULT_PROP[`is_${name}`] = flagProp(name);
    RESULT_PROP[name] = detailProp(name);
}
if (READS_NETWORK_MEMBERS) {
    for (const name of ['is_anycast', 'is_web', 'web', 'company', 'hostname', 'abuse']) {
        RESULT_PROP[name] = camel(name);
    }
}
if (SENDS_USER_AGENT === false) {
    RESULT_PROP.user_agent = 'userAgent';
}

export function flagProp(name) {
    const c = camel(name);
    return `is${c[0].toUpperCase()}${c.slice(1)}`;
}

export function detailProp(name) {
    return camel(name);
}


// The suite runs against whatever the REGISTRY offers, which lags the working
// tree between releases. A method added since the last publish is not a
// failure, so its tests name the version they need and skip until it lands.
export function needsVersion(min, what) {
    const have = triple(INSTALLED_VERSION);
    const want = triple(min);
    for (let i = 0; i < 3; i++) {
        if (have[i] === want[i]) {
            continue;
        }
        if (have[i] > want[i]) {
            return false;
        }
        return `${what} landed in ${min}, and the registry currently offers ${INSTALLED_VERSION}`;
    }
    return false;
}

function triple(version) {
    const parts = version.split(/[-+]/)[0].split('.');
    return [0, 1, 2].map((i) => Number(parts[i]) || 0);
}


export function clientFor(rung, onRequest = () => {}) {
    const key = keyFor(rung);
    return new VPNDetection({
        baseUrl: STAGING,
        ...(key === '' ? {} : { apiKey: key }),
        fetch: async (...args) => {
            onRequest({ ...requestFacts(args, key), ips: await batchAddresses(args) });
            return fetch(...args);
        },
    });
}

// The addresses a POST carried, read off a CLONE so the request still sends its
// body; undefined for anything else. Addresses are the one part of a body worth
// remembering, and they are not a secret.
async function batchAddresses(args) {
    const input = args[0];
    if (typeof input === 'string' || input.method !== 'POST') {
        return undefined;
    }
    return JSON.parse(await input.clone().text()).ips;
}

/**
 * What a test is allowed to remember about a request it made.
 *
 * Only derived facts leave here. An assertion that fails prints its operands,
 * so holding on to the Request itself is how a key ends up in a public CI log:
 * whether the key was carried is a boolean, and the caller never sees the key.
 */
export function requestFacts(args, key) {
    const input = args[0];
    const url = typeof input === 'string' ? input : (input.url ?? String(input));
    const headers = input?.headers ?? new Headers(args[1]?.headers ?? {});
    const carriedKey = key !== ''
        && (url.includes(key) || [...headers.values()].some((v) => v.includes(key)));
    const parsed = new URL(url);
    return { origin: parsed.origin, path: parsed.pathname, carriedKey: carriedKey };
}

// One lookup per tier for the whole file. The client caches, so a second reader
// of the same tier costs no request at all.
const answers = new Map();

export function answerFor(rung) {
    let pending = answers.get(rung.tier);
    if (pending === undefined) {
        pending = lookupOnce(rung);
        answers.set(rung.tier, pending);
    }
    return pending;
}

async function lookupOnce(rung) {
    const facts = [];
    const client = clientFor(rung, (fact) => facts.push(fact));
    const { result, capped } = await readLookup(rung, () => client.lookup(PROBE));
    return {
        rung: rung,
        result: result,
        capped: capped,
        carriedKey: facts.some((fact) => fact.carriedKey),
    };
}

/**
 * A lookup's answer, or, past the organization's allowance, the answer inside the
 * `quota_exceeded` it raises. Staging's free key may be past its day's full answers, and which
 * half a run sees depends on that day's count, so the free rung takes either: a full answer with
 * `cap_reached` false, or the raised error whose `result` has it true. No other rung's key is
 * ever capped, and an error there fails the run.
 */
export async function readLookup(rung, call) {
    try {
        return { result: await call(), capped: false };
    } catch (err) {
        if (rung.tier === 'free' && err instanceof VPNDetectionError && err.kind === 'quota_exceeded'
            && err.result !== undefined) {
            assert.equal(err.status, 200, 'a capped answer raises with the status it was served with');
            assert.equal(err.retryable, false, 'a capped answer is never retried');
            assert.equal(err.result.capReached, true, 'the error carries the capped answer');
            return { result: err.result, capped: true };
        }
        throw err;
    }
}

export function assertServedByTier(fixture) {
    assert.equal(fixture.result.ip, PROBE);
    assert.equal(fixture.result.isBogon, false, 'a served answer is not a local one');
    if (fixture.rung.secret !== null) {
        // Without this the tier is indistinguishable from an unauthenticated
        // one, and every comparison the ladder makes against it is vacuous.
        assert.ok(fixture.carriedKey, 'the key never reached the wire');
    }
    assertShape(fixture.result);
}

// Holds on every plan: presence is the plan, the value is the answer.
export function assertShape(r) {
    assert.equal(typeof r.ip, 'string');
    assertIsVpn(r);

    for (const name of Object.keys(MEMBERS)) {
        const flag = flagProp(name);
        if (flag in r) {
            assert.equal(typeof r[flag], 'boolean', `${flag} is present, so it must be a real boolean`);
        }
        if (!(detailProp(name) in r)) {
            continue;
        }
        // A detail object without its flag would leave a caller reading the
        // object to find out whether the address is flagged at all.
        assert.ok(flag in r, `${name} is served without ${flag}`);
        assertDetail(r, name, MEMBERS[name]);
    }
    if (READS_NETWORK_MEMBERS) {
        assertWeb(r);
    }
    if (READS_KEYLESS_ASN && r.asn !== undefined && !r.isBogon) {
        // Present or absent on the wire, and as it is in the result.
        assert.equal(r.asn.type, r.raw.asn.type, 'asn.type is what was served, absent when not served');
        assert.equal('type' in r.asn, 'type' in r.raw.asn, 'asn.type is never made up');
    }
}

// Every answer carries is_vpn but a capped one, the basics a key past its organization's allowance
// gets, which `cap_reached` marks and the client raises as `quota_exceeded`: its `result` reads
// `isVpn` absent from 2.0.0, and raw shows it was left out.
function assertIsVpn(r) {
    if (r.raw.cap_reached === true) {
        assert.ok(!('is_vpn' in r.raw), 'a capped answer has no is_vpn');
        assert.equal(r.isVpn, undefined, 'isVpn is absent where the answer has no is_vpn');
        return;
    }
    assert.equal(typeof r.raw.is_vpn, 'boolean', 'is_vpn is on every answer that is not capped, a real boolean');
    assert.equal(r.isVpn, r.raw.is_vpn, 'isVpn is what was served');
}

// A row per port that answered, and an empty list when no web server did.
function assertWeb(r) {
    if ('isWeb' in r) {
        assert.equal(typeof r.isWeb, 'boolean', 'isWeb is present, so it must be a real boolean');
    }
    if (!('web' in r)) {
        return;
    }
    assert.ok('isWeb' in r, 'web is served without isWeb');
    assert.ok(Array.isArray(r.web), 'web must be a list when present');
    assert.equal(r.web.length > 0, r.isWeb, 'web has a row exactly when isWeb is true');
    for (const row of r.web) {
        assert.deepEqual(Object.keys(row).sort(), [...WEB_KEYS].sort(), 'a web row carries exactly its documented keys');
    }
}

function assertDetail(r, name, spec) {
    const detail = r[detailProp(name)];
    assert.equal(typeof detail, 'object', `${name} must be an object when present`);
    const keys = Object.keys(detail);
    if (keys.length === 0) {
        assert.equal(r[flagProp(name)], false, `${name} is empty, so ${flagProp(name)} must be false`);
        return;
    }
    for (const key of spec.required) {
        assert.ok(key in detail, `${name} is populated but carries no ${key}`);
    }
    for (const key of keys) {
        const known = spec.required.includes(key) || spec.optional.includes(key);
        assert.ok(known, `${name}.${key} is not a documented key of this detail object`);
    }
}
