import { LRUCache } from 'lru-cache';
import pLimit from 'p-limit';

import { createClient, createConfig } from './generated/client/index.js';
import type { Client } from './generated/client/index.js';
import { lookupBatch, lookupIp, lookupMyIp, myEntitlement } from './generated/sdk.gen.js';
import type {
    BatchLookupRequest, BatchLookupResponse, Entitlement, LookupResponse,
} from './generated/types.gen.js';

import { bogonResult, canonical, isAddress, isBogon, unmapped, wireAddress } from './bogon.js';
import { CappedAnswerError, errorFromEntry, VPNDetectionError } from './errors.js';
import { OauthApi } from './oauth.js';
import { isBatch, isBatchError, isEntitlement, isLookup } from './shapes.js';
import { isCacheStore, lifeMs, storeScope, StoreTier, type CacheStore } from './store.js';
import {
    asError, checkBaseUrl, checkConcurrency, checkRetries, checkSignal, checkTimeout, deadline, readable, strictEncode,
    untilAborted, withoutClientOption, withoutLogin, withRetry,
} from './transport.js';
import { toResult, type Result } from './types.js';

export const DEFAULT_BASE_URL = 'https://api.vpndetection.io';

// fetch has no whole-request limit of its own, so without this a hung API would
// hold a caller for as long as the browser keeps the connection open.
const DEFAULT_TIMEOUT_MS = 30_000;

// The most addresses POST /batch takes in one call; a larger batch is sent in
// chunks of this size.
const BATCH_MAX = 1000;

// The longest body POST /batch reads: a longer one is refused whole, with a 413.
const BATCH_MAX_BYTES = 3 * 1024 * 1024;

// A batch's body before any entry is in it.
const BATCH_ENVELOPE = '{"ips":[],"user_agents":{}}';

// The most entries a Map holds in V8, so a larger cache could never fill. lru-cache sets room for
// `max` aside at construction, so one far past it exhausts memory or throws a bare RangeError.
const MAX_CACHE_ENTRIES = 2 ** 24;

// A Map counts a deleted entry until it compacts, and a full cache deletes one for each it adds, so it
// holds only half as many for certain: past that it threw "Map maximum size exceeded" once evicting.
const MAX_CACHE_HELD = 2 ** 23;

export interface CacheOptions {
    /**
     * Maximum number of addresses held in memory, a whole number from 1 to 16777216 (2^24, the most
     * entries a Map holds in V8). Default 10000. A full cache drops one entry to add another, which a
     * Map does reliably only to half that, so no more than 8388608 (2^23) are ever held. Room for them
     * is set aside when the client is built.
     */
    max?: number;
    /**
     * How long an answer stays fresh, in whole milliseconds from 1. Default 1 hour. An answer
     * marked `capReached` stays a minute at most, and raises each time it is read.
     */
    ttlMs?: number;
    /**
     * Where answers outlive this client: read after the in-memory cache misses and
     * before the network, and written after each answer the API serves. Bogons,
     * errors, `myIp` and `myEntitlement` are never stored. A `get` that has not
     * answered within a second reads as a miss, and a `set` is waited for a
     * second at most.
     */
    store?: CacheStore;
}

export interface Options {
    /**
     * Your API key, made in the console at https://app.vpndetection.io. A free key answers the
     * core answer on your organization's quota: `ip`, `is_vpn`, the Tor and relay members,
     * `is_anycast`, `hostname`, `location` to the country and `asn` without its `type`. Past the
     * quota each lookup raises `quota_exceeded` until the quota resets. A paid plan answers
     * more fields. An answer with `cap_reached` true (none is today) raises `quota_exceeded`,
     * carrying it as `result`. A batch needs a paid plan, and `myEntitlement` a key. A key in a
     * web page is readable by anyone who opens the page.
     */
    apiKey?: string;
    /**
     * Default `https://api.vpndetection.io`. A user and password in it are refused where `fetch` cannot
     * send them, as in a browser, and are left out of `oauth.authorizationUrl` elsewhere. With an
     * `apiKey`, a request that carries the key sends it alone, not the login. An `@` past the host is
     * refused as `bad_request`, since a password holding a raw `/`, `?` or `#` leaves one there:
     * percent-encode such a password, and write an `@` in a path as `%40`.
     */
    baseUrl?: string;
    /** Pass `false` to disable caching. */
    cache?: CacheOptions | false;
    /** Concurrent batch requests - chunks of up to 1000 addresses and 3 MB - during a batch. Default 8. */
    concurrency?: number;
    /** Retry attempts for a transient failure, a whole number from 0. Default 2. */
    retries?: number;
    /**
     * How long one request may take before it is abandoned, in milliseconds.
     * Default 30000. Applies per attempt, so a retried call may take longer in
     * total.
     */
    timeoutMs?: number;
    /** Override the HTTP implementation, mostly for tests. Defaults to the global `fetch`. */
    fetch?: typeof globalThis.fetch;
}

/** Per-call overrides for one call. Anything omitted falls back to the client's setting. */
export interface CallOptions {
    /** Retry attempts for a transient failure, a whole number from 0. */
    retries?: number;
    /** How long one attempt may take before it is abandoned, in milliseconds. */
    timeoutMs?: number;
    /**
     * Cancels the call: aborting it rejects with `signal.reason` and ends its request and retries, and a
     * signal already aborted sends nothing. A request other calls are also waiting on goes on for them.
     */
    signal?: AbortSignal;
}

/** Per-call options for `lookup` and `myIp`. */
export interface LookupOptions extends CallOptions {
    /**
     * The `User-Agent` of the client that came from this address. On a plan that
     * answers it, the answer's `userAgent` then names the agent it claims
     * to be and whether this address bears that out. The empty string sends none, and a longer
     * one than the API's 1024 characters is sent whole for the API to cut. One holding a lone
     * surrogate, which is not well-formed Unicode, is refused as `bad_request`.
     */
    userAgent?: string;
}

/**
 * Per-call overrides for one batch. Anything omitted falls back to the client's setting. A batch canceled
 * by its `signal` rejects as a whole, and sends none of the chunks still waiting.
 */
export interface BatchOptions extends CallOptions {
    /** Concurrent batch requests for THIS batch only. */
    concurrency?: number;
    /**
     * Each address's `User-Agent`, keyed by the address as you pass it in `ips`, sent as
     * `lookup`'s `userAgent` is. An address left out, or given the empty string, sends none.
     * Spellings of one address are sent as one, with one user agent: the last given.
     */
    userAgents?: Readonly<Record<string, string>> | ReadonlyMap<string, string>;
}

/**
 * A client for the VPNDetection API, for a browser: a page's own scripts, a web
 * worker or an extension.
 *
 * The cache is per instance, so an answer is never shared between two clients
 * holding different API keys and therefore entitled to different fields.
 */
export class VPNDetection {
    private readonly client: Client;
    // Keyed by address, and by the user agent sent with it (`cacheKey`): an
    // answer to one carries that agent's verdict. The context is how a call
    // sends the request when the key has none in flight: `fetch()` runs it
    // synchronously, so a batch knows which addresses it leads before it builds
    // a chunk.
    private readonly cache: LRUCache<string, Result, () => Promise<Result>> | null;
    private readonly store: StoreTier | null;
    // The requests in flight behind the cache, so the last caller to cancel one can end it.
    private readonly flights = new Map<string, Flight>();
    private readonly limit: ReturnType<typeof pLimit>;
    private readonly retries: number;
    private readonly timeoutMs: number;

    /**
     * Sign a person in through their browser with the OAuth authorization code
     * flow and PKCE. Its requests never carry the client's API key.
     */
    readonly oauth: OauthApi;

    constructor(options: Options = {}) {
        const apiKey = checkApiKey(options.apiKey);
        // Every path appended starts with a slash, and a second one is another
        // path, which the API answers with a redirect.
        const baseUrl = checkBaseUrl((options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ''));
        // Looked up on each request rather than bound here, so a script that wraps
        // the page's fetch after this client is built still sees its requests.
        const send: typeof globalThis.fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
        const connect = (url: string, key: string | undefined) => withoutClientOption(createClient(createConfig({
            baseUrl: url,
            ...(key === undefined ? {} : { auth: bearerOnly(key) }),
            fetch: send,
        })));
        // A runtime that takes a login in a URL, as Deno does, sends it as Basic auth in an
        // `Authorization` header of its own, ahead of the key's.
        const keyedUrl = apiKey === undefined ? baseUrl : withoutLogin(baseUrl);
        this.client = connect(keyedUrl, apiKey);
        this.retries = checkRetries(options.retries) ?? 2;
        this.timeoutMs = checkTimeout(options.timeoutMs) ?? DEFAULT_TIMEOUT_MS;
        this.limit = pLimit(checkConcurrency(options.concurrency) ?? 8);

        const cache = options.cache === false ? null : (options.cache ?? {});
        const ttlMs = checkCacheOption('ttlMs', cache?.ttlMs) ?? 60 * 60 * 1000;
        this.cache = cache === null ? null : new LRUCache<string, Result, () => Promise<Result>>({
            max: Math.min(checkCacheOption('max', cache.max) ?? 10_000, MAX_CACHE_HELD),
            ttl: ttlMs,
            // The clock is read on every look-up of an entry. By default lru-cache holds it for a
            // millisecond and lets a timer clear it, and a Cloudflare Worker drops that timer when its
            // request ends first, so nothing expired after that.
            ttlResolution: 0,
            // Concurrent misses for one address share one request: every
            // `fetch()` while it is in flight gets the same promise, and a
            // failure rejects them all and is cached for none.
            fetchMethod: async (_ip, _stale, { context, options }) => {
                const result = await context();
                options.ttl = lifeMs(result, ttlMs);
                return result;
            },
            // An eviction must not fail the callers awaiting a request.
            ignoreFetchAbort: true,
        });
        // `null` is no store, as it is no key.
        const store = cache?.store ?? undefined;
        if (store !== undefined && !isCacheStore(store)) {
            throw new VPNDetectionError('bad_request', 'cache.store must have a get and a set function');
        }
        this.store = store === undefined ? null : new StoreTier(store, storeScope(baseUrl, apiKey), ttlMs);
        // The OAuth calls send no key, so a login in the base URL still goes with them.
        this.oauth = new OauthApi(
            keyedUrl === baseUrl ? this.client : connect(baseUrl, undefined), this.retries, this.timeoutMs,
        );
    }

    /**
     * Whether an address is private, loopback, link-local, documentation,
     * multicast or otherwise not routable, including the IPv6 equivalents and
     * the 6to4 and Teredo ranges.
     *
     * These are the addresses `lookup` answers locally. Exposed here so the
     * check is reachable from the client you already hold; the same function is
     * also importable on its own.
     */
    isBogon(ip: string): boolean {
        return isBogon(ip);
    }

    /**
     * Classify one address.
     *
     * A bogon is answered locally and never reaches the network, one with a zone
     * (`fe80::1%eth0`) under the text as passed. Everything else is served, then
     * cached for this instance, and kept in the cache's `store` when it has one.
     * Calls that miss the cache while a request for their address is in flight, a
     * batch's included, await that request rather than sending their own, and take
     * its answer, sent under the options of the call that led it. An IPv4-mapped
     * address (`::ffff:8.8.8.8`) is the IPv4 address it carries: judged, sent and
     * cached as that, so the answer names `8.8.8.8`. Any other IPv6 address is
     * judged, sent and cached in its canonical text (RFC 5952), so every spelling of
     * one address is one cache entry, one stored entry and one request.
     *
     * With `userAgent`, the answer is cached, stored and shared on the address and
     * that agent together: apart from the address's plain answer and from another
     * agent's. A bogon's answer carries no `userAgent`.
     *
     * An answer with `cap_reached` true (none is today) raises `quota_exceeded`, never
     * retried, with the answer as the error's `result`. It is cached a minute at most and
     * raises on each read of it.
     *
     * An `ip` that is not a string, holds a lone surrogate or is no IPv4 or IPv6 address (`myip`, a
     * hostname, a CIDR block, an address with blanks around it) is refused as `bad_request` before any
     * request. A zone on an IPv6 address is not refused here: a public one is sent as passed, and the
     * API refuses it.
     */
    async lookup(ip: string, options: LookupOptions = {}): Promise<Result> {
        checkAddress(ip);
        // First, or a bogon and a cached address would answer any value.
        checkTimeout(options.timeoutMs);
        checkRetries(options.retries);
        const agent = checkUserAgent(options.userAgent);
        const signal = checkSignal(options.signal);
        if (!isWellFormed(ip)) {
            throw illFormed('ip');
        }
        signal?.throwIfAborted();
        const carried = unmapped(ip);
        if (isBogon(carried)) {
            return bogonResult(carried);
        }
        // The address is a path of its own on the API, so a few words are other calls: `myip` answers
        // for the caller. The API's own words, and never the caller's text, which a visitor may have written.
        if (!isAddress(carried)) {
            throw new VPNDetectionError('bad_request', 'not a valid IP address');
        }
        const addr = canonical(carried);
        // Raised here, past the cache and the retries: the answer is held and shared like any
        // other, and each read of it raises again.
        if (this.cache === null) {
            return uncapped(await this.serve(addr, agent, options, signal));
        }
        const key = cacheKey(addr, agent);
        const answer = this.cache.fetch(key, {
            context: () => this.lead(key, (abandoned) => this.answer(addr, agent, options, abandoned)),
        });
        const flight = this.join(key);
        return uncapped((await untilAborted(answer, signal, () => this.leave(key, flight, signal!.reason)))!);
    }

    // Starts the request behind a key with none in flight.
    private lead(key: string, run: (abandoned: AbortSignal) => Promise<Result>): Promise<Result> {
        const flight: Flight = { waiting: 0, abandoned: new AbortController() };
        this.flights.set(key, flight);
        return run(flight.abandoned.signal).finally(() => {
            if (this.flights.get(key) === flight) {
                this.flights.delete(key);
            }
        });
    }

    // Counts one more caller waiting on the key's request, if it has one in flight.
    private join(key: string): Flight | undefined {
        const flight = this.flights.get(key);
        if (flight !== undefined) {
            flight.waiting++;
        }
        return flight;
    }

    // One caller canceled. The last to do so ends the request and takes it out of the cache, so that no
    // later call joins it and its answer is not kept.
    private leave(key: string, flight: Flight | undefined, reason: unknown): void {
        if (flight === undefined || --flight.waiting > 0) {
            return;
        }
        if (this.flights.get(key) === flight) {
            this.flights.delete(key);
            this.cache?.delete(key);
        }
        flight.abandoned.abort(reason);
    }

    // A miss in memory: the store's answer if it holds one, else the API's, kept.
    private async answer(
        ip: string, agent: string | undefined, options: CallOptions, abandoned: AbortSignal,
    ): Promise<Result> {
        const stored = await this.store?.get(ip, agent);
        if (stored !== undefined) {
            return stored;
        }
        const served = await this.serve(ip, agent, options, abandoned);
        await this.store?.set(ip, agent, served);
        return served;
    }

    private async serve(
        ip: string, agent: string | undefined, options: CallOptions, cancel: AbortSignal | undefined,
    ): Promise<Result> {
        const timeoutMs = options.timeoutMs ?? this.timeoutMs;
        return withRetry(options.retries ?? this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => lookupIp({
                client: this.client, path: { ip: ip }, signal: signal, ...agentQuery(agent),
            }), cancel);
            return toResult(readable<LookupResponse>(res, isLookup));
        }, cancel);
    }

    /**
     * Classify the address this client is calling from: in a page, the visitor's
     * own.
     *
     * The same answer `lookup` would give for that address, at the same cost
     * against your organization's quota. The address is the one our edge observed, so a
     * call made through a proxy or a VPN reports the exit it left through -
     * usually the point of asking.
     *
     * Deliberately NOT cached. The cache is keyed by address, and which
     * address this is IS the question: a device that moves between networks
     * would otherwise be told where it used to be. `userAgent` is sent as
     * `lookup` sends it. A capped answer raises as `lookup`'s does.
     */
    async myIp(options: LookupOptions = {}): Promise<Result> {
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        const retries = checkRetries(options.retries) ?? this.retries;
        const agent = checkUserAgent(options.userAgent);
        const cancel = checkSignal(options.signal);
        return uncapped(await withRetry(retries, async () => {
            const res = await deadline(timeoutMs, (signal) => lookupMyIp({
                client: this.client, signal: signal, ...agentQuery(agent),
            }), cancel);
            return toResult(readable<LookupResponse>(res, isLookup));
        }, cancel));
    }

    /**
     * What this client's key is entitled to, and how much of it has been used.
     *
     * Named for what it answers rather than `me`, which sits one letter from
     * `myIp` and means something quite different: one is which address you are
     * calling FROM, the other is what the key you are calling WITH may spend.
     *
     * It answers for the key the client holds, so it needs one.
     *
     * Usage counts against your organization's quota, from `window_start` to
     * `window_end`, and it is the same number a lookup is gated on. It can lag
     * by a few seconds, because requests are counted in memory and flushed in
     * aggregate.
     *
     * Deliberately NOT cached: the whole point is what has been spent, and a
     * cached answer is a wrong one within seconds of the next request.
     */
    async myEntitlement(options: CallOptions = {}): Promise<Entitlement> {
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        const cancel = checkSignal(options.signal);
        return withRetry(checkRetries(options.retries) ?? this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => myEntitlement({
                client: this.client, signal: signal,
            }), cancel);
            return readable<Entitlement>(res, isEntitlement);
        }, cancel);
    }

    /**
     * Classify many addresses in as few requests as possible.
     *
     * Bogons are answered locally, cached answers are reused, the cache's `store`
     * is read for the rest, and an address with a request already in flight, a
     * lookup's or another batch's, awaits that request; everything else goes to
     * the batch endpoint in chunks of up to 1000 addresses and 3 MB of body, so an
     * over-long line never fails the others, with at most `concurrency` chunks in
     * flight, and a lookup arriving meanwhile awaits this batch's answer for its
     * address. Keyed by address rather than positional, so duplicates in the input
     * collapse to a single entry and the caller never has to line two lists up.
     * An address that fails carries its error as its value,
     * so one bad entry cannot lose the rest of the answers: the API reports a
     * per-entry failure with the status the single lookup would have answered,
     * and a chunk that fails as a whole marks every address in it. An entry
     * answered with `cap_reached` true (none is today) is that entry's `quota_exceeded`,
     * with its answer as the error's `result`, fresh or cached. A per-call
     * `concurrency` below 1 is refused as `bad_request` before anything is sent,
     * and so is an `ips` that is a string or not iterable, or holds anything but
     * strings. An address holding a lone surrogate is that entry's `bad_request`,
     * never sent; other text that is no address is sent, and the API's refusal of it
     * is that entry's error.
     * An IPv4-mapped address is looked up as the IPv4 address it carries, and its
     * answer keyed as you passed it. So is an IPv6 address, looked up in its
     * canonical text (RFC 5952): several spellings of one address send it once,
     * and each is a key of the answer. The batch endpoint needs a paid plan: a
     * free-plan key's request of two or more addresses is a `bad_request`
     * (HTTP 402). A request of one address is answered as its lookup would be.
     *
     * `userAgents` sends each address's agent, as `user_agents` keyed by the address
     * as the request sends it (an IPv4-mapped one as the IPv4 address it carries),
     * and only in a request where one of its addresses has one. Each address's
     * answer is cached, stored and shared on the address and its agent together,
     * as `lookup`'s is.
     */
    async lookupBatch(
        ips: Iterable<string>, options: BatchOptions = {},
    ): Promise<Map<string, Result | VPNDetectionError>> {
        const concurrency = checkConcurrency(options.concurrency);
        checkTimeout(options.timeoutMs);
        checkRetries(options.retries);
        const agents = checkUserAgents(options.userAgents);
        const signal = checkSignal(options.signal);
        signal?.throwIfAborted();
        const asked = [...new Set(checkAddresses(ips))];
        const sent = asked.map(wireAddress);
        const unique = [...new Set(sent)];
        const out = new Map<string, Result | VPNDetectionError>();
        const pending: string[] = [];
        // Every address that is neither a bogon nor cached goes through
        // `fetch()` in one synchronous pass: one with a request in flight joins
        // it, and for the rest `fetchMethod` runs at once, which is how this
        // batch learns the addresses it leads before building any chunk.
        const shared: Promise<void>[] = [];
        const led = new Map<string, Deferred<Result>>();
        const joined: [string, Flight | undefined][] = [];
        // For each address this batch leads, the signal that nobody waits for it any longer.
        const abandoned = new Map<string, AbortSignal>();
        for (const ip of unique) {
            // Its own error, never sent: one bad entry cannot lose the rest.
            if (!isWellFormed(ip)) {
                out.set(ip, illFormed('ip'));
                continue;
            }
            if (isBogon(ip)) {
                out.set(ip, bogonResult(ip));
                continue;
            }
            const key = cacheKey(ip, agents.get(ip));
            const hit = this.cache?.get(key);
            if (hit !== undefined) {
                out.set(ip, hit);
                continue;
            }
            if (this.cache === null) {
                pending.push(ip);
                continue;
            }
            const answer = this.cache.fetch(key, {
                context: () => {
                    const landing = deferred<Result>();
                    led.set(ip, landing);
                    pending.push(ip);
                    return this.lead(key, (gone) => {
                        abandoned.set(ip, gone);
                        return landing.promise;
                    });
                },
            });
            joined.push([key, this.join(key)]);
            // Handled from the start: one may fail while the store is still being read.
            shared.push(answer.then(
                (result) => {
                    out.set(ip, result!);
                },
                (err) => {
                    out.set(ip, asError(err));
                },
            ));
        }
        const send = async () => {
            const sending = this.store === null ? pending : await this.unstored(pending, agents, led);
            // A per-call concurrency gets its own limiter; without one the call
            // would share the instance's budget and silently ignore the override.
            const limit = concurrency === undefined ? this.limit : pLimit(concurrency);
            const chunks = batchChunks(sending, agents);
            await Promise.all([
                ...chunks.map((chunk) => limit(async () => {
                    // A canceled batch still asks for what other calls are waiting on, and for no more.
                    const unwanted = (ip: string) => abandoned.get(ip) ?? signal;
                    const wanted = chunk.filter((ip) => unwanted(ip)?.aborted !== true);
                    if (wanted.length === 0) {
                        return;
                    }
                    const cancel = this.cache === null ? signal : allAborted(wanted.map((ip) => abandoned.get(ip)!));
                    const still = () => wanted.filter((ip) => unwanted(ip)?.aborted !== true);
                    const kept: Promise<void>[] = [];
                    for (const [ip, answer] of await this.lookupChunk(wanted, still, agents, options, cancel)) {
                        const landing = led.get(ip);
                        if (landing === undefined) {
                            out.set(ip, answer);
                        } else if (answer instanceof VPNDetectionError) {
                            landing.reject(answer);
                        } else {
                            landing.resolve(answer);
                        }
                        if (this.store !== null && !(answer instanceof VPNDetectionError)
                            && unwanted(ip)?.aborted !== true) {
                            kept.push(this.store.set(ip, agents.get(ip), answer));
                        }
                    }
                    await Promise.all(kept);
                })),
                ...shared,
            ]);
        };
        await untilAborted(send(), signal, () => {
            for (const [key, flight] of joined) {
                this.leave(key, flight, signal!.reason);
            }
        });
        // Reinstated in input order, under the addresses as passed: chunks
        // settle in completion order, and a caller iterating the map should see
        // what they passed in. A capped answer is that address's error here, past
        // the cache and the store, which hold it as the answer it is.
        return new Map(asked.map((ip, i) => {
            const entry = out.get(sent[i])!;
            return [ip, entry instanceof VPNDetectionError || entry.capReached !== true ? entry : new CappedAnswerError(entry)];
        }));
    }

    // The addresses this batch leads that the store does not hold, in the order
    // given. One the store holds lands at once, as a request's answer would.
    private async unstored(
        ips: string[], agents: Map<string, string>, led: Map<string, Deferred<Result>>,
    ): Promise<string[]> {
        const stored = await this.store!.getAll(ips, agents);
        return ips.filter((ip, i) => {
            const hit = stored[i];
            if (hit === undefined) {
                return true;
            }
            led.get(ip)!.resolve(hit);
            return false;
        });
    }

    // One POST /batch, mapped back onto the addresses it was asked about. A
    // chunk-level failure - the call refused, the transport failing, the
    // retries exhausted - becomes every address's error, exactly as it would
    // have been had each been looked up alone.
    private async lookupChunk(
        chunk: string[], still: () => string[], agents: Map<string, string>, options: CallOptions,
        cancel: AbortSignal | undefined,
    ): Promise<Map<string, Result | VPNDetectionError>> {
        const out = new Map<string, Result | VPNDetectionError>();
        const timeoutMs = options.timeoutMs ?? this.timeoutMs;
        let body: BatchLookupResponse;
        try {
            body = await withRetry(options.retries ?? this.retries, async () => {
                const res = await deadline(timeoutMs, (signal) => lookupBatch({
                    // Read on each attempt: a retry asks for nothing a cancel has since dropped.
                    client: this.client, body: batchRequest(still(), agents), signal: signal,
                }), cancel);
                return readable<BatchLookupResponse>(res, isBatch);
            }, cancel);
        } catch (err) {
            const failure = asError(err);
            for (const ip of chunk) {
                out.set(ip, failure);
            }
            return out;
        }
        // An entry is judged alone: one the client cannot read is that address's
        // error, and the rest of the chunk keeps its answers. Each map is read by
        // its own keys alone, so an address spelled `__proto__`, `constructor` or
        // `toString` never reads the object's prototype as an answer.
        for (const ip of chunk) {
            const served = Object.hasOwn(body.results, ip) ? body.results[ip] : undefined;
            if (served !== undefined) {
                out.set(ip, isLookup(served) ? toResult(served) : unreadableEntry(ip));
                continue;
            }
            const failed = Object.hasOwn(body.errors, ip) ? body.errors[ip] : undefined;
            if (failed !== undefined) {
                out.set(ip, isBatchError(failed) ? errorFromEntry(failed) : unreadableEntry(ip));
                continue;
            }
            out.set(ip, new VPNDetectionError(
                'server_error', `the batch answer did not include ${ip}`, 200,
            ));
        }
        return out;
    }
}

// The request in flight behind one cache key: how many calls wait on it, and what ends it once the last
// of them has canceled.
interface Flight {
    waiting: number;
    readonly abandoned: AbortController;
}

// Aborts once every one of `signals` has: a chunk goes on while any of its addresses is wanted.
function allAborted(signals: AbortSignal[]): AbortSignal {
    const controller = new AbortController();
    let left = signals.length;
    for (const signal of signals) {
        signal.addEventListener('abort', () => {
            if (--left === 0) {
                controller.abort(signal.reason);
            }
        }, { once: true });
    }
    return controller.signal;
}

// The answer, or the error an answer with `cap_reached` true raises.
function uncapped(result: Result): Result {
    if (result.capReached === true) {
        throw new CappedAnswerError(result);
    }
    return result;
}

interface Deferred<T> {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(reason: unknown): void;
}

// Promise.withResolvers by hand: it is newer than the browsers this library supports.
function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise: promise, resolve: resolve, reject: reject };
}

/**
 * The key without the blanks around it, and no key at all for blanks alone,
 * which would go out as `Authorization: Bearer`. A control character inside it
 * is refused here, since fetch refuses such a header and every call would fail
 * with nothing sent. `null` is no key.
 */
function checkApiKey(apiKey: unknown): string | undefined {
    if (apiKey === undefined || apiKey === null) {
        return undefined;
    }
    if (typeof apiKey !== 'string') {
        throw new VPNDetectionError('bad_request', `apiKey must be a string, got ${typeof apiKey}`);
    }
    const key = apiKey.trim();
    if (/[\u0000-\u001f\u007f]/.test(key)) {
        throw new VPNDetectionError('bad_request', 'apiKey must not contain a control character');
    }
    // fetch sends a header as Latin-1 and refuses anything past it.
    if (/[^\u0000-\u00ff]/.test(key)) {
        throw new VPNDetectionError('bad_request', 'apiKey must not contain a character past U+00FF');
    }
    return key === '' ? undefined : key;
}

function checkAddress(ip: unknown): void {
    if (typeof ip !== 'string') {
        throw new VPNDetectionError('bad_request', 'ip must be a string');
    }
}

/** A batch's addresses, listed. A string is iterable too, and read so is a batch of its characters. */
function checkAddresses(ips: unknown): string[] {
    const iterable = typeof ips !== 'string'
        && typeof (ips as Partial<Iterable<unknown>> | null | undefined)?.[Symbol.iterator] === 'function';
    const listed = iterable ? [...(ips as Iterable<unknown>)] : null;
    if (listed === null || !listed.every((ip): ip is string => typeof ip === 'string')) {
        throw new VPNDetectionError('bad_request', 'ips must be an array of address strings');
    }
    return listed;
}

/**
 * A cache size or TTL refused where it is set, `null` reading as unset. lru-cache
 * reads a zero or NaN TTL as none, which would keep every answer for good, and a
 * zero size as no bound; anything else not whole it throws a bare TypeError for.
 */
function checkCacheOption(name: 'max' | 'ttlMs', value: number | null | undefined): number | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (!(typeof value === 'number' && Number.isSafeInteger(value) && value >= 1)) {
        throw new VPNDetectionError('bad_request', `cache.${name} must be a whole number from 1, got ${String(value)}`);
    }
    if (name === 'max' && value > MAX_CACHE_ENTRIES) {
        throw new VPNDetectionError('bad_request', `cache.max must be at most ${MAX_CACHE_ENTRIES}`);
    }
    return value;
}

/** The agent a call sends, `undefined` for none: the empty string is none, as the API reads `user_agent=`. */
function checkUserAgent(userAgent: unknown): string | undefined {
    if (userAgent === undefined || userAgent === null || userAgent === '') {
        return undefined;
    }
    if (typeof userAgent !== 'string') {
        throw new VPNDetectionError('bad_request', `userAgent must be a string, got ${typeof userAgent}`);
    }
    if (!isWellFormed(userAgent)) {
        throw illFormed('userAgent');
    }
    return userAgent;
}

// A lone surrogate has no UTF-8 form, so no request carries it as written. By hand, as
// `String.prototype.isWellFormed` is newer than the browsers this library supports.
function isWellFormed(value: string): boolean {
    return !/\p{Surrogate}/u.test(value);
}

function illFormed(name: string): VPNDetectionError {
    return new VPNDetectionError('bad_request', `${name} must be well-formed Unicode, with no lone surrogate`);
}

/** A batch's user agents, keyed by each address as the batch sends it, every empty one dropped. */
function checkUserAgents(userAgents: unknown): Map<string, string> {
    const agents = new Map<string, string>();
    if (userAgents === undefined || userAgents === null) {
        return agents;
    }
    if (typeof userAgents !== 'object') {
        throw new VPNDetectionError('bad_request', `userAgents must map addresses to agents, got ${typeof userAgents}`);
    }
    const entries = userAgents instanceof Map ? [...userAgents.entries()] : Object.entries(userAgents);
    for (const [ip, agent] of entries) {
        const checked = checkUserAgent(agent);
        if (checked !== undefined) {
            agents.set(wireAddress(keyText(ip)), checked);
        }
    }
    return agents;
}

// A Map's key may be anything, and `String` throws a bare TypeError for one it cannot read, such as an
// object with no prototype.
function keyText(key: unknown): string {
    try {
        return String(key);
    } catch {
        throw new VPNDetectionError('bad_request', 'userAgents must be keyed by address strings');
    }
}

// An answer to an address with an agent carries that agent's verdict, so it is
// never served for the address alone or for another agent. The address alone
// stays the key of a lookup sending none.
function cacheKey(ip: string, agent: string | undefined): string {
    return agent === undefined ? ip : JSON.stringify([ip, agent]);
}

/**
 * One chunk's body: `user_agents` only when an address of THIS chunk has one, never
 * `{}`, keyed by each address exactly as `ips` sends it.
 */
function batchRequest(chunk: string[], agents: Map<string, string>): BatchLookupRequest {
    const sent = chunk.filter((ip) => agents.has(ip)).map((ip) => [ip, agents.get(ip)!] as const);
    return sent.length === 0 ? { ips: chunk } : { ips: chunk, user_agents: Object.fromEntries(sent) };
}

/**
 * The requests a batch is sent in, each of at most BATCH_MAX addresses and a body the API reads, so
 * over-long lines never take the rest down with them. One too long on its own is sent alone, and the
 * API's 413 is its error. Measured entry by entry and never throwing: many enormous lines together are
 * more than one string holds, and a throw here would leave the lookups awaiting this batch unsettled.
 */
function batchChunks(ips: string[], agents: Map<string, string>): string[][] {
    const utf8 = new TextEncoder();
    // The bytes of the text as JSON writes it. A string longer than any body is not serialized at all.
    const size = (text: string) => (
        text.length > BATCH_MAX_BYTES ? text.length : utf8.encode(JSON.stringify(text)).length
    );
    const chunks: string[][] = [];
    let chunk: string[] = [];
    let bytes = BATCH_ENVELOPE.length;
    for (const ip of ips) {
        const agent = agents.get(ip);
        // Its text and a comma in `ips`, and the text again beside its agent in `user_agents`.
        const entry = size(ip) + 1 + (agent === undefined ? 0 : size(ip) + size(agent) + 2);
        if (chunk.length === BATCH_MAX || (chunk.length > 0 && bytes + entry > BATCH_MAX_BYTES)) {
            chunks.push(chunk);
            chunk = [];
            bytes = BATCH_ENVELOPE.length;
        }
        chunk.push(ip);
        bytes += entry;
    }
    if (chunk.length > 0) {
        chunks.push(chunk);
    }
    return chunks;
}

/**
 * The query a lookup sends its agent in, every reserved character percent-encoded,
 * `+` among them, which a server reads as a space. Set by hand, so nothing checks
 * the spec's 1024-character bound before the API cuts it.
 */
function agentQuery(agent: string | undefined): {
    query?: { user_agent: string };
    querySerializer?: (query: Record<string, unknown>) => string;
} {
    if (agent === undefined) {
        return {};
    }
    return { query: { user_agent: agent }, querySerializer: strictQuery };
}

function strictQuery(query: Record<string, unknown>): string {
    return Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
        .map(([name, value]) => `${strictEncode(name)}=${strictEncode(String(value))}`).join('&');
}

function unreadableEntry(ip: string): VPNDetectionError {
    return new VPNDetectionError('server_error', `unreadable batch answer for ${ip}, status 200`, 200);
}

/**
 * Sends the key in the `Authorization` header and nowhere else.
 *
 * The API accepts three credential forms and the spec documents all three, so
 * the generator applies EVERY one of them - putting the key in the query string
 * of every request alongside the headers. A query string is the one place a
 * secret should never be: it lands in access logs, proxy logs and browser
 * history, none of which we control.
 *
 * Returning undefined for the other schemes is what suppresses them; the
 * generated `getAuthToken` drops a scheme whose callback yields nothing.
 */
function bearerOnly(apiKey: string): (auth: { scheme?: string }) => string | undefined {
    return (auth) => (auth.scheme === 'bearer' ? apiKey : undefined);
}
