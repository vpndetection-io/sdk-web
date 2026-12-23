# [<img src="https://s3.vpndetection.io/vpndetection-public/brand/mark.svg" alt="VPNDetection" height="28"/>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) VPNDetection Web Client Library

[![npm](https://img.shields.io/npm/v/vpndetection-web.svg)](https://www.npmjs.com/package/vpndetection-web)
[![license](https://img.shields.io/npm/l/vpndetection-web.svg)](LICENSE)

The official browser client library for the [VPNDetection](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) API, for a page's own scripts and for browser extensions.

It tells you whether an IP address is a VPN, residential proxy, Tor node, relay or hosting server.

## Getting Started

**An API key in a web page is public.** Anyone who opens the page can read it from the page's source or its network requests and use it as you would: spend your organization's quota and, if the key may download databases, download every database your organization is licensed for. In a page, call the API from your own server and hand the page its answer. A key belongs only where the person it belongs to is the only one who can read it, such as their own browser extension or an internal tool, and there a key that may only look up. A page that must hold one anyway holds a key that may only look up, on an organization whose quota you can spare.

```bash
npm install vpndetection-web
```

Or, with no build step, import it from jsDelivr in a module script:

```html
<script type="module">
    import { VPNDetection } from 'https://cdn.jsdelivr.net/npm/vpndetection-web@2/+esm';

    // A page has no environment, so the key sits in its source: see above.
    const client = new VPNDetection({ apiKey: 'your-api-key' });

    const me = await client.myIp();
    console.log(me.isVpn);
</script>
```

It runs in Chrome and Edge 109, Firefox 115 ESR and Safari 16.4 or newer. TypeScript types are included.

## Usage

**Start with a free API key**, no card needed: create one in the [console](https://app.vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) and pass it in. A free key returns the core fields on its organization's quota: `ip`, `is_vpn`, Tor and relay detection, `is_anycast`, `hostname` (the reverse DNS name), and country-level `location` and `asn` with the AS's country and RPKI status. Past the quota, each lookup raises `quota_exceeded` until the quota resets. A paid plan answers more fields, at the volume you need ([pricing](https://vpndetection.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web)). A browser has no `process.env`: `import.meta.env.VPNDETECTION_API_KEY` stands for the key your bundler injects at build time (Vite exposes only variables whose names start with its `envPrefix`), and an extension reads its key from its own storage. In a page the address calling is the visitor's, so `myIp` tells you about the visitor:

```js
import { VPNDetection, VPNDetectionError } from 'vpndetection-web';

const client = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY });

const me = await client.myIp();
console.log(me.isVpn);       // is this visitor on a VPN?

try {
    const result = await client.lookup('45.83.91.1');
    console.log(result.isVpn);              // true
    console.log(result.location?.country);  // the ISO 3166 country code
    console.log(result.asn?.name);          // who runs the announcing network
} catch (err) {
    if (err instanceof VPNDetectionError && err.kind === 'quota_exceeded') {
        // The organization's quota is spent: lookups fail until it resets.
        console.log(err.message);
    } else {
        throw err;
    }
}
```

### On a paid plan

Where the key stays private (see above), a paid plan answers more fields, each plan its own set ([pricing](https://vpndetection.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web)): `is_hosting`, `is_cdn`, `is_bot` and the five proxy flags as well, ISP proxies (`is_ispproxy`, with its `ispproxy` detail) among them, the carrier and satellite flags, the five service flags (SSH, SMTP, web, DNS resolver and BitTorrent), `bot` (whose bot it is and whether its operator vouches for the address), `user_agent` (whether a user agent you send is borne out by the address: see below), city-level `location`, the AS's `type`, the `company` and the `abuse` contact, and the provider (its ID and its name), confidence and last-seen detail behind each flag. A field your plan does not answer is absent from the answer. A lookup raises `quota_exceeded` once a key's organization has spent its quota, or a paid key has reached its overage cap (see Errors):

```js
const client = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY });

const result = await client.lookup('45.83.91.1');
console.log(result.isVpn);              // true
console.log(result.isHosting);          // on a plan that answers it
console.log(result.vpn?.provider);      // on a plan that answers it
```

An extension can sign its user in rather than ask them to paste a key: see Sign in with OAuth below.

### Your own address

```js
const result = await client.myIp();
console.log(result.ip);   // the address we saw this call come from: in a page, the visitor's
```

It is never cached, since which address the browser is calling from is the question, and a laptop moves between networks.

### A visitor's user agent

Pass the `User-Agent` of the client you are deciding on, and on a plan that answers it, the answer's `userAgent` names the agent it claims to be and whether this address bears that out: `verified` when the agent's operator vouches for the address, `spoofed` when it does not, `unverifiable` for a bot nothing can confirm, `not_bot` for a browser, an app or a script. Check for the values you know: one the API adds later comes back as the string it served.

```js
const result = await client.lookup('66.249.66.1', {
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
});
console.log(result.userAgent);   // { agent: 'Googlebot', kind: 'bot', verdict: 'verified' }

const mine = await client.myIp({ userAgent: navigator.userAgent });

const results = await client.lookupBatch(['66.249.66.1', '45.83.91.1'], {
    userAgents: { '66.249.66.1': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
});
```

`userAgents` is keyed by each address as you pass it in the list, as an object or a `Map`. Two spellings of one address are sent as one, with one user agent: the last you give. An empty user agent sends none, a long one is sent whole, one holding a lone UTF-16 surrogate is a `bad_request`, and the agent is never kept. An answer to a user agent is cached apart from the address's plain answer and from another agent's. A private or reserved address is still answered locally and carries no `userAgent`; neither does an answer from a free key.

### Your plan and usage

```js
const ent = await client.myEntitlement();
console.log(ent.plan.name);         // the plan's name, what to show
console.log(ent.plan.key);          // the plan's key, what to compare against
console.log(ent.usage.requests);    // 580
console.log(ent.usage.window_end);  // when the quota resets
```

Usage counts against your organization's quota, from `window_start` to `window_end`: the same number a lookup is gated on. `hard_limit` is where answers stop (on the free plan, the quota); null means never, the normal state of a paid plan with no overage cap, which is not the same as zero. It needs a key, so it belongs where a key does.

Show `plan.name` and compare against `plan.key`: a plan's name can change, and its key never does. A `tier` the API adds later comes back as the string it served, so check for the values you know rather than assuming the list is complete.

### Batch lookup

Look up as many addresses as you like in one call. Bogons and cached answers are handled locally, and the rest go to the batch endpoint in chunks of up to 1000, in parallel. The batch endpoint needs a paid plan:

```js
const results = await client.lookupBatch(['45.83.91.1', '8.8.8.8', '1.1.1.1']);

for (const [ip, result] of results) {
    if (result instanceof Error) {
        console.log(`${ip}: ${result.message}`);
        continue;
    }
    console.log(`${ip}: ${result.isVpn}`);
}
```

Results are keyed by address, in the order you first listed each one, so duplicates in your list collapse into a single entry and one address failing never loses the rest: it carries its error as its value, with the status the API would have given that address on its own. An address the API answers with a `429` carries its own `quota_exceeded`, and the rest of the batch is answered. An answer whose `capReached` is true (none is today) is that address's `CappedAnswerError`, with the answer as its `result`.

How many chunks are in flight at once, how many times a failed chunk is retried, and how long each request may take are configurable per call:

```js
const results = await client.lookupBatch(manyIps, { concurrency: 4, retries: 4, timeoutMs: 10_000 });
```

### Caching

Answers are cached in memory by default, so repeat lookups of the same address are free, and lookups of one address made at the same moment share a single request:

```js
const client = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY });

const result = await client.lookup('45.83.91.1');
console.log(result.isVpn);   // true, API request

const result2 = await client.lookup('45.83.91.1');
console.log(result2.isVpn);  // true, no API request, result was cached
```

You can change the default cache variables (max size, TTL, etc) on initialization, or even disable it. Each is a whole number from 1, and `max` is at most 16,777,216 (no more than 8,388,608 addresses are held, past which a full cache cannot reliably evict). Room for them is set aside when the client is built, so keep `max` near what you need:

```js
const client = new VPNDetection({
    apiKey: import.meta.env.VPNDETECTION_API_KEY,
    cache: { max: 50_000, ttlMs: 6 * 60 * 60 * 1000 },
});
const clientNoCache = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY, cache: false });
```

An answer whose `capReached` is true (none is today) is cached for a minute at most, in memory and in a `store`, and each read of it raises `quota_exceeded` again.

### Keeping answers across a reload

The in-memory cache lasts as long as the client, so a page reload starts with an empty one, and so does an extension's service worker, which the browser stops once it sits idle. Give the cache a `store` and answers outlive the client: it is read when the in-memory cache misses, before the network, and written after each answer the API serves. In a page, `sessionStorage` keeps them for the tab:

```js
const store = {
    get(key) {
        const saved = JSON.parse(sessionStorage.getItem(`vpndetection:${key}`) ?? 'null');
        return saved !== null && saved.expires > Date.now() ? saved.result : undefined;
    },
    set(key, result, ttlMs) {
        const saved = { result: result, expires: Date.now() + ttlMs };
        sessionStorage.setItem(`vpndetection:${key}`, JSON.stringify(saved));
    },
};

const client = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY, cache: { store: store } });
```

In an extension's service worker, `chrome.storage.session` does the same. A store's methods may return promises, as these do:

```js
const store = {
    async get(key) {
        const saved = (await chrome.storage.session.get(key))[key];
        return saved !== undefined && saved.expires > Date.now() ? saved.result : undefined;
    },
    async set(key, result, ttlMs) {
        await chrome.storage.session.set({ [key]: { result: result, expires: Date.now() + ttlMs } });
    },
};

const client = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY, cache: { store: store } });
```

`set` is told how long the answer stays fresh, and dropping it after that is the store's job. Each `key` carries a hash of the client's API key and base URL beside the address, and the user agent sent with it, if any, so clients holding different keys can share one store without reading each other's answers. Bogons, errors, `myIp` and `myEntitlement` are never stored, and a store that fails costs a request, never an answer: a `get` that throws reads as a miss, and a `set` that throws is ignored.

### Private and reserved addresses

Private, loopback, link-local, documentation and multicast addresses (and their IPv6 equivalents, including the 6to4 and Teredo ranges) can never be VPN or proxy infrastructure. The library answers them locally, so they cost no request and no quota. An IPv6 address with a zone, such as `fe80::1%eth0`, is judged without it:

```js
const result = await client.lookup('192.168.1.1');
result.isBogon;   // true, this answer was computed rather than served
result.isVpn;     // false
```

The check is available on the client, which is handy when your inputs are addresses anyway:

```js
client.isBogon('10.0.0.1');    // true
client.isBogon('8.8.8.8');     // false
```

It is also importable on its own, if you want it without a client:

```js
import { isBogon } from 'vpndetection-web';

isBogon('10.0.0.1');    // true
```

### Errors

Failures throw a `VPNDetectionError` carrying a `kind` and a `retryable` flag:

```js
import { VPNDetectionError } from 'vpndetection-web';

try {
    await client.lookup('1.1.1.1');
} catch (err) {
    if (err instanceof VPNDetectionError) {
        console.error(err.kind, err.retryable);
    }
}
```

`kind` is one of `bad_request`, `unauthorized`, `forbidden`, `rate_limited`, `quota_exceeded`, `server_error` or `network`. An address holding a lone UTF-16 surrogate is a `bad_request` and is never sent: in a batch, that address's alone.

Note that `rate_limited` and `quota_exceeded` both arrive as HTTP 429 and are not the same thing. A rate limit is when the API faces extreme traffic bursts and so retrying later works; but a spent quota lasts until the quota resets (or, for a paid key's overage cap, until it is raised). The library retries rate limits for you, but not if your quota is spent: a `429` without `Retry-After` is sent once and arrives as `quota_exceeded` with the API's own message.

The API answers a spent quota with a `429`, raised as `quota_exceeded`. An answer whose `capReached` is true (none is today) raises a `CappedAnswerError`, a `VPNDetectionError` with status 200 and `retryable` false, so an integration never runs on without the fields it was built on. It is never retried and carries the answer as `result`, a `Result`, so a catch still has it:

```js
import { CappedAnswerError } from 'vpndetection-web';

try {
    await client.lookup('45.83.91.1');
} catch (err) {
    if (err instanceof CappedAnswerError) {
        console.log(err.result.capReached);     // true
        console.log(err.result.location?.country);
    }
}
```

`myIp` raises it the same way, and so does each read of a cached answer. In a batch the address's value is the error, and the rest of the batch is answered. No option turns it off, and a private address, answered locally, never raises it.

A request the browser never got an answer to is a retryable `network` error carrying what the browser said: offline, blocked by an extension, or refused by the page's Content-Security-Policy.

### Timeouts

A request that hasn't finished after 30 seconds is abandoned and surfaces as a retryable `network` error. The limit applies to each attempt, so a call that gets retried can take longer in total. Set it for the client, or for a single lookup:

```js
const client = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY, timeoutMs: 10_000 });

const result = await client.lookup('45.83.91.1', { timeoutMs: 2000 });
```

### Sign in with OAuth (authorization code)

An app or an extension that can take a browser redirect signs the person in there, with a PKCE pair made for that one sign-in. None of the sign-in requests carries the client's API key:

```js
const client = new VPNDetection({ apiKey: import.meta.env.VPNDETECTION_API_KEY });
const redirectUri = 'https://your-app.example/callback';
const pkce = await client.oauth.createPkce();

const url = client.oauth.authorizationUrl('your-client-id', redirectUri, pkce.challenge, {
    scope: 'apikeys.use', state: 'your-state',
});
// Send the browser to url. Its redirect to redirectUri carries code and state.
const token = await client.oauth.exchangeAuthorizationCode('your-client-id', code, pkce.verifier, redirectUri);
```

Check that `state` came back as you sent it before you exchange `code`, which works once. The client ID can also be the https URL of a client metadata document your app serves, and such an app is never handed a key, so `token.apikey` stays absent.

`createPkce` and `pkceChallenge` return promises, as Web Crypto does, and need a secure context: a page served over https or from localhost, or an extension. `exchangeRefreshToken` trades the refresh token for a new pair, and `revoke` with it signs the person out. Any app can sign people in this way without asking us first: its client ID is the https URL of a client metadata document it serves.

### Browser support

The library is ES2022 and needs only what a browser has, `fetch` and, for PKCE, Web Crypto, so it runs in Chrome and Edge 109, Firefox 115 ESR and Safari 16.4 or newer: in a page, a web worker, or an extension's service worker. Every endpoint it calls answers CORS for any origin, so a page needs nothing from your server. A page whose Content-Security-Policy restricts `connect-src` must allow `https://api.vpndetection.io`. For Node.js, use [vpndetection](https://www.npmjs.com/package/vpndetection) instead.

### Absent is not false

A free key's answers leave out `isHosting`, `isCdn`, `isBot`, the five proxy flags (`isIspproxy` among them), the carrier, satellite and service flags, `bot`, `company` and `abuse`, and of the detail behind each flag they carry only Tor's and relay's; they leave out the AS's `type` too. A field your key's plan does not include is `undefined`, which means "not in your plan" rather than "checked, and no". `capReached` is `false` on every answer today. An answer whose `capReached` is true would also leave out `isVpn`, and would raise `quota_exceeded`, so in the error's `result` `isVpn` and `asn.type` are `undefined`, never `false` or an empty string: `result.raw` shows they were not served.

```js
result.isHosting ?? false        // when you only want the flag
result.isHosting === undefined   // on a free key: not in your plan
result.isVpn === undefined       // only in a capped answer, which raises: read it from err.result
result.asn?.type === undefined   // a free key's answers leave out the AS's type
```

## Other Libraries

There are official VPNDetection client libraries available for many languages including PHP, Python, Go, Java, Ruby, and many popular frameworks such as Django, Rails, and Laravel. See our GitHub at https://github.com/vpndetection-io for more.

## About VPNDetection

VPN Detection API: Accurate anonymity detection identifying VPNs, residential proxies, hosting servers, Tor nodes, CDNs, relays and more.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.vpndetection.io/vpndetection-public/brand/logo-dark.svg"><img src="https://s3.vpndetection.io/vpndetection-public/brand/logo.svg" alt="VPNDetection" height="40"/></picture>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web)

## License

This project is licensed under the [MIT License](LICENSE).
