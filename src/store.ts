import type { LookupResponse } from './generated/types.gen.js';
import { isLookup } from './shapes.js';
import { strictEncode } from './transport.js';
import { toResult, type Result } from './types.js';

/**
 * A persistent tier behind the client's in-memory cache, for answers that should
 * outlive the client: a page reload, or an extension's service worker, which the
 * browser stops once it sits idle and starts again on the next event.
 *
 * `key` is the address with a hash of the client's API key and base URL in front of
 * it, so clients holding different keys, and so entitled to different fields, can
 * share one store without ever reading each other's answers. A lookup sending a user
 * agent appends it, `?user_agent=` and the agent percent-encoded, since its answer
 * carries that agent's verdict. `set` is handed how long
 * the answer stays fresh; dropping it once that has passed is the store's job.
 *
 * A `get` that has not answered within a second reads as a miss, and the API is
 * asked. A `set` is waited for a second at most.
 */
export interface CacheStore {
    get(key: string): Promise<Result | undefined> | Result | undefined;
    set(key: string, result: Result, ttlMs: number): Promise<void> | void;
}

// The longest a lookup waits for one call to a store.
const STORE_WAIT_MS = 1000;

// How many of a batch's entries are read at once.
const READS_AT_ONCE = 100;

// What a `get` still pending after STORE_WAIT_MS reads as.
const UNANSWERED = Symbol('unanswered');

/**
 * The client's side of a `CacheStore`. A store is a cache, never a source of
 * errors: one that throws, rejects or is too slow to answer reads as a miss, and a
 * write that fails is dropped, so either costs a request and never an answer. An
 * entry it hands back is read the way an answer off the wire is, so one that is not
 * a lookup answer is a miss too.
 */
export class StoreTier {
    constructor(
        private readonly store: CacheStore,
        private readonly scope: string,
        private readonly ttlMs: number,
    ) {}

    async get(ip: string, agent: string | undefined): Promise<Result | undefined> {
        return readEntry(await this.ask(ip, agent));
    }

    /**
     * A batch's entries, in the order asked. Read in groups, so that each `get` has its second from
     * about when the store starts on it rather than from the back of a long queue. A group of which
     * none answered ends the reading, so a store that hangs costs a batch one wait.
     */
    async getAll(ips: readonly string[], agents: ReadonlyMap<string, string>): Promise<(Result | undefined)[]> {
        const found: (Result | undefined)[] = [];
        for (let i = 0; i < ips.length; i += READS_AT_ONCE) {
            const group = ips.slice(i, i + READS_AT_ONCE);
            const stored = await Promise.all(group.map((ip) => this.ask(ip, agents.get(ip))));
            if (stored.every((entry) => entry === UNANSWERED)) {
                break;
            }
            found.push(...stored.map(readEntry));
        }
        return found;
    }

    async set(ip: string, agent: string | undefined, result: Result): Promise<void> {
        try {
            await within(STORE_WAIT_MS, this.store.set(this.keyFor(ip, agent), result, lifeMs(result, this.ttlMs)));
        } catch {
            // Costs a request on the next miss, nothing more.
        }
    }

    private async ask(ip: string, agent: string | undefined): Promise<unknown> {
        try {
            return await within(STORE_WAIT_MS, this.store.get(this.keyFor(ip, agent)));
        } catch {
            return undefined;
        }
    }

    private keyFor(ip: string, agent: string | undefined): string {
        const key = `${this.scope}:${ip}`;
        return agent === undefined ? key : `${key}?user_agent=${strictEncode(agent)}`;
    }
}

function readEntry(stored: unknown): Result | undefined {
    if (typeof stored !== 'object' || stored === null) {
        return undefined;
    }
    const raw = (stored as { raw?: unknown }).raw;
    return isLookup(raw) ? toResult(raw as LookupResponse) : undefined;
}

// What `value` settles to, or `UNANSWERED` once `ms` have passed without it.
function within<T>(ms: number, value: Promise<T> | T): Promise<T | typeof UNANSWERED> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(UNANSWERED), ms);
        void Promise.resolve(value).then(resolve, reject).finally(() => clearTimeout(timer));
    });
}

/**
 * How long an answer stays cached: the TTL, or at most a minute for one marked
 * `capReached`, which can change as soon as the organization's quota or plan
 * does. Still cached, so a busy page does not send every repeat to the API; each
 * read of it raises again.
 */
export function lifeMs(result: Result, ttlMs: number): number {
    if (result.capReached === true) {
        return Math.min(ttlMs, REDUCED_TTL_MS);
    }
    return ttlMs;
}

const REDUCED_TTL_MS = 60_000;

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = (1n << 64n) - 1n;

/**
 * What tells one client's entries from another's: FNV-1a over the base URL and the
 * key, as 16 hex digits. It tells keys apart and keeps the key itself out of the
 * store; it is not a way to keep a key secret.
 */
export function storeScope(baseUrl: string, apiKey: string | undefined): string {
    let hash = FNV_OFFSET;
    for (const byte of new TextEncoder().encode(`${baseUrl}\n${apiKey ?? ''}`)) {
        hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & MASK_64;
    }
    return hash.toString(16).padStart(16, '0');
}

/** A store is two functions; anything else is refused where the client is built. */
export function isCacheStore(store: unknown): store is CacheStore {
    return typeof store === 'object' && store !== null
        && typeof (store as CacheStore).get === 'function' && typeof (store as CacheStore).set === 'function';
}
