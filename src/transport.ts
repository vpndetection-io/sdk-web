import pRetry from 'p-retry';

import { errorFromResponse, VPNDetectionError } from './errors.js';
import type { Client } from './generated/client/index.js';

// The generated client puts a non-2xx body on `error` rather than `data`, and
// types `response` as optional because a transport failure produces neither.
export interface Res { data?: unknown, error?: unknown, response?: Response }

export function unwrap<T>(res: Res): T {
    if (res.response === undefined) {
        throw noResponse(res.error);
    }
    if (!res.response.ok) {
        throw errorFromResponse(res.response.status, res.response.headers, res.error ?? res.data);
    }
    return res.data as T;
}

// A user and password in a URL, after the scheme or a leading `//`. The URL parser reads any run of either
// slash there, and drops tabs, newlines and leading blanks wherever they are.
const LOGIN = /^([a-z][a-z0-9+.-]*:[/\\]*|[/\\]{2,})[^/\\?#]*@/i;

// Any `@` in a URL naming a host, a login without its `//` included. `s`, so that a line separator in a
// password does not hide it.
const AT = /^([a-z][a-z0-9+.-]*:|[/\\]{2}).*@/is;

// A scheme and its slashes, or a `//`, and the host after them: what is left is the path, query and
// fragment. A relative URL has none of it.
const AUTHORITY = /^([a-z][a-z0-9+.-]*:\/*|\/{2,})[^/?#]*/i;

function parsedText(url: string): string {
    return url.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+/, '');
}

/**
 * The base URL as given, or refused where it holds an `@` past its host, or a login this runtime cannot
 * send: the `Request` of Node.js and of a browser takes no URL with one, so every call would fail. Deno's
 * sends it as basic auth, and there it stays. The message never repeats any of the URL.
 */
export function checkBaseUrl(baseUrl: string): string {
    if (AT.test(parsedText(baseUrl))) {
        try {
            new Request(baseUrl);
        } catch {
            throw new VPNDetectionError(
                'bad_request', 'baseUrl must not hold a user or password, which fetch cannot send',
            );
        }
    }
    // A password holding a raw `/`, `?` or `#` ends the host early and leaves its `@` past it:
    // `https://alice:123/456@api.vpndetection.io` names the host `alice`, and the key would go there.
    if (parsedText(baseUrl).replace(/\\/g, '/').replace(AUTHORITY, '').includes('@')) {
        throw new VPNDetectionError(
            'bad_request',
            'baseUrl must not hold an @ past its host: percent-encode a password holding /, ? or #, '
            + 'and write an @ in a path as %40',
        );
    }
    return baseUrl;
}

/** A URL less any user and password in it, for a link meant for a visitor's browser. */
export function withoutLogin(url: string): string {
    const text = parsedText(url);
    // An empty login, a bare `@`, is left as it is: it names nobody.
    const cut = text.replace(LOGIN, (all, before: string) => (/[^:@]/.test(all.slice(before.length)) ? before : all));
    return cut === text ? url : cut;
}

/**
 * The client as the generated calls may use it. They pass their options, `client` among them, to
 * `get` and `post`, which spread them into `new Request()`, and Deno's Request reads a `client` of its
 * own there and throws on ours, before anything is sent.
 */
export function withoutClientOption(client: Client): Client {
    const drop = (send: Client['get']) => ((options: Parameters<Client['get']>[0]) => {
        const sent = { ...options, client: undefined };
        return send(sent);
    }) as Client['get'];
    return { ...client, get: drop(client.get), post: drop(client.post) };
}

/**
 * The request never got an answer: offline, refused by the browser (a CORS
 * failure, an extension blocking it, a page's Content-Security-Policy), or cut
 * off. Browsers say little about which, and what they say is kept.
 */
export function noResponse(cause: unknown): VPNDetectionError {
    const detail = cause instanceof Error && cause.message !== '' ? `: ${cause.message}` : '';
    return new VPNDetectionError('network', `no response from the API${detail}`);
}

/**
 * A 2xx the call cannot read as its answer: a proxy's HTML page, a cut-off,
 * empty or non-object body, or an object without what the call returns. The
 * server's fault, so a retried `server_error` carrying the status.
 */
export function readable<T>(res: Res, valid: (data: unknown) => boolean): T {
    const data = unwrap<unknown>(res);
    if (!valid(data)) {
        const status = res.response!.status;
        throw new VPNDetectionError(
            'server_error', `unreadable answer from the API, status ${status}`, status,
        );
    }
    return data as T;
}

/** An object holding every member named, none of them missing. */
export function hasMembers(value: unknown, members: readonly string[]): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        && members.every((member) => (value as Record<string, unknown>)[member] !== undefined);
}

// The longest delay setTimeout runs as asked, in every browser as in Node. It runs
// anything longer, and anything that is not a positive number, as at once.
export const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Refuses a timeout no attempt can meet where it is set, on the client or the
 * call, rather than failing every call as a timeout 1 ms in.
 */
export function checkTimeout(timeoutMs: number | undefined): number | undefined {
    if (timeoutMs !== undefined
        && !(typeof timeoutMs === 'number' && timeoutMs >= 1 && timeoutMs <= MAX_TIMEOUT_MS)) {
        throw new VPNDetectionError(
            'bad_request',
            `timeoutMs must be from 1 to ${MAX_TIMEOUT_MS} milliseconds, got ${String(timeoutMs)}`,
        );
    }
    return timeoutMs;
}

/**
 * A retry count p-retry can run, refused where it is set, on the client or the
 * call: p-retry checks one only inside the call, so a negative, NaN or
 * non-number would fail every call with its own TypeError, and a fraction would
 * end a failing call as one. `Infinity` is p-retry's own unbounded count, and
 * `null` reads as unset.
 */
export function checkRetries(retries: number | null | undefined): number | undefined {
    if (retries === undefined || retries === null) {
        return undefined;
    }
    if (!(typeof retries === 'number' && retries >= 0
        && (Number.isInteger(retries) || retries === Infinity))) {
        throw new VPNDetectionError(
            'bad_request', `retries must be a whole number from 0, got ${String(retries)}`,
        );
    }
    return retries;
}

/** How many batch requests may be in flight, refused where it is set: p-limit throws a bare TypeError. */
export function checkConcurrency(concurrency: number | null | undefined): number | undefined {
    if (concurrency === undefined || concurrency === null) {
        return undefined;
    }
    if (!(typeof concurrency === 'number' && concurrency >= 1
        && (Number.isInteger(concurrency) || concurrency === Infinity))) {
        throw new VPNDetectionError(
            'bad_request', `concurrency must be a whole number of at least 1, got ${String(concurrency)}`,
        );
    }
    return concurrency;
}

/** A `signal` that cannot cancel anything, refused where it is passed. `null` reads as unset. */
export function checkSignal(signal: unknown): AbortSignal | undefined {
    if (signal === undefined || signal === null) {
        return undefined;
    }
    const given = signal as AbortSignal;
    if (typeof given.aborted !== 'boolean' || typeof given.addEventListener !== 'function') {
        throw new VPNDetectionError('bad_request', 'signal must be an AbortSignal');
    }
    return given;
}

/**
 * What `promise` settles to, or the signal's reason as soon as it aborts, `stop` run first. For one
 * caller of work that may go on for others.
 */
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined, stop?: () => void): Promise<T> {
    if (signal === undefined) {
        return promise;
    }
    return new Promise<T>((resolve, reject) => {
        const cancel = () => {
            stop?.();
            reject(signal.reason);
        };
        if (signal.aborted) {
            cancel();
        } else {
            signal.addEventListener('abort', cancel, { once: true });
        }
        void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    });
}

/**
 * Bound one attempt, and report an expiry as our own error rather than the
 * runtime's `TimeoutError`, whose message says nothing about which call gave up.
 *
 * The signal is built per call, so a retried request gets a fresh budget: the
 * bound is per attempt. Aborting `cancel` ends the attempt at once, rejecting with
 * its reason, and one already aborted sends nothing.
 */
export async function deadline<T>(
    timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>, cancel?: AbortSignal,
): Promise<T> {
    cancel?.throwIfAborted();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Raced, not left to the signal alone: aborting releases the connection, but
    // only a transport that HONORS the signal then settles, and a substituted
    // `fetch` need not. Clearing the timer stops the losing side rejecting into nothing.
    const expiry = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new VPNDetectionError('network', `request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
    });
    try {
        return await untilAborted(Promise.race([fn(controller.signal), expiry]), cancel, () => controller.abort());
    } finally {
        clearTimeout(timer);
    }
}

// p-retry owns the backoff schedule; the extra sleep here is what honors a
// server-supplied Retry-After, which p-retry has no way to know about. A 429
// carrying that header is the only 429 worth retrying, which is why the wait
// and the retry decision both key off the same field. One past what setTimeout
// runs as asked is waited out on the backoff alone, still a throttle.
export async function withRetry<T>(retries: number, fn: () => Promise<T>, cancel?: AbortSignal): Promise<T> {
    try {
        return await pRetry(fn, {
            retries: retries,
            // Ends the backoff between two attempts, and the attempts.
            signal: cancel,
            shouldRetry: ({ error }) => !(error instanceof VPNDetectionError) || error.retryable,
            onFailedAttempt: async ({ error, retriesLeft }) => {
                // p-retry runs this hook before it checks retriesLeft, so with no
                // retry left a wait here would only delay the failure.
                if (retriesLeft <= 0) {
                    return;
                }
                const seconds = error instanceof VPNDetectionError ? error.retryAfterSeconds : undefined;
                if (seconds !== undefined && seconds > 0 && seconds * 1000 <= MAX_TIMEOUT_MS) {
                    await pause(seconds * 1000, cancel);
                }
            },
        });
    } catch (err) {
        // A canceled call rejects with the caller's reason, never as a failure of the API.
        cancel?.throwIfAborted();
        throw asError(err);
    }
}

// A wait a cancel ends, its timer with it.
function pause(ms: number, cancel: AbortSignal | undefined): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
    });
    return untilAborted(waited, cancel, () => clearTimeout(timer));
}

/**
 * `encodeURIComponent`, and `!'()*` too, so every reserved character goes out
 * percent-encoded: `+` among them, which a server reads as a space.
 */
export function strictEncode(value: string): string {
    return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function asError(err: unknown): VPNDetectionError {
    if (err instanceof VPNDetectionError) {
        return err;
    }
    const cause = (err as { cause?: unknown })?.cause;
    if (cause instanceof VPNDetectionError) {
        return cause;
    }
    return new VPNDetectionError('network', err instanceof Error ? err.message : String(err));
}
