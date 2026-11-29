# [<img src="https://s3.vpndetection.io/vpndetection-public/brand/mark.svg" alt="VPNDetection" height="28"/>](https://vpndetection.io/) VPNDetection Web Client Library

[![npm](https://img.shields.io/npm/v/vpndetection-web.svg)](https://www.npmjs.com/package/vpndetection-web)
[![license](https://img.shields.io/npm/l/vpndetection-web.svg)](LICENSE)

The official browser client library for the [VPNDetection](https://vpndetection.io) API, for a page's own scripts and for browser extensions.

It tells you whether an IP address is a VPN, residential proxy, Tor node, relay or hosting server.

## Getting Started

**An API key in a web page is public.** Anyone who opens the page can read it from the page's source or its network requests and use it as you would: spend your plan's lookups and, if the key may download databases, download every database your organization is licensed for. In a page, use no key, or call the API from your own server and hand the page its answer. A key belongs only where the person it belongs to is the only one who can read it, such as their own browser extension or an internal tool, and there a key that may only look up.

```bash
npm install vpndetection-web
```

Or, with no build step, import it from jsDelivr in a module script:

```html
<script type="module">
    import { VPNDetection } from 'https://cdn.jsdelivr.net/npm/vpndetection-web@2/+esm';

    const me = await new VPNDetection().myIp();
    console.log(me.isVpn);
</script>
```

It runs in Chrome and Edge 109, Firefox 115 ESR and Safari 16.4 or newer. TypeScript types are included.

## Usage

**Lookups need no API key to try:** the free plan answers each address's first lookups of the day without one, with `ip`, `is_vpn`, Tor and relay detection, `is_anycast`, `hostname` (the reverse DNS name), and country-level `location` and `asn` with the AS's country and RPKI status. A free API key answers your organization's first lookups each day with every field; past them a lookup raises `quota_exceeded`, with the basics in the error. The Data plan answers every field on every lookup until its quota or overage cap is reached. In a page the address calling is the visitor's, so `myIp` tells you about the visitor:

```js
import { VPNDetection, VPNDetectionError } from 'vpndetection-web';

const client = new VPNDetection();

const me = await client.myIp();
console.log(me.isVpn);       // is this visitor on a VPN?

try {
    const result = await client.lookup('45.83.91.1');
    console.log(result.isVpn);              // true
    console.log(result.location?.country);  // the ISO 3166 country code
    console.log(result.asn?.name);          // who runs the announcing network
} catch (err) {
    if (err instanceof VPNDetectionError && err.kind === 'quota_exceeded') {
        // The allowance is used up. With a key, err.result has the basics.
        console.log(err.result?.location?.country);
    } else {
        throw err;
    }
}
```

### With an API key

Where the key stays private (see above), a paid plan answers every field: `is_hosting`, `is_cdn`, `is_bot` and the four proxy flags as well, the carrier and satellite flags, the five service flags (SSH, SMTP, web, DNS resolver and BitTorrent), `bot` (whose bot it is and whether its operator vouches for the address), `user_agent` (whether a user agent you send is borne out by the address: see below), city-level `location`, the AS's `type`, the `company` and the `abuse` contact, and the provider (its ID and its name), confidence and last-seen detail behind each flag. Its quotas differ only in how many lookups they include, and a free key answers your organization's first lookups each day with every field. A lookup past your allowance raises `quota_exceeded` (see Errors). Create a key in the [console](https://app.vpndetection.io), then pass it in:

```js
const client = new VPNDetection({ apiKey: 'your-api-key' });

const result = await client.lookup('45.83.91.1');
console.log(result.isVpn);              // true
console.log(result.isHosting);          // on a paid plan
console.log(result.vpn?.provider);      // on a paid plan
```

An extension can sign its user in rather than ask them to paste a key: see Sign in with OAuth below.

### Your own address

```js
const result = await client.myIp();
console.log(result.ip);   // the address we saw this call come from: in a page, the visitor's
```

It is never cached, since which address the browser is calling from is the question, and a laptop moves between networks.

### A visitor's user agent

Pass the `User-Agent` of the client you are deciding on, and on a paid plan or a free key's full answers the answer's `userAgent` names the agent it claims to be and whether this address bears that out: `verified` when the agent's operator vouches for the address, `spoofed` when it does not, `unverifiable` for a bot nothing can confirm, `not_bot` for a browser, an app or a script. Check for the values you know: one the API adds later comes back as the string it served.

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

`userAgents` is keyed by each address as you pass it in the list, as an object or a `Map`. An empty user agent sends none, a long one is sent whole, and the agent is never kept. An answer to a user agent is cached apart from the address's plain answer and from another agent's. A private or reserved address is still answered locally and carries no `userAgent`; neither does an answer without every field.

### Your plan and usage

```js
const ent = await client.myEntitlement();
console.log(ent.plan.name);         // Data, what to show
console.log(ent.plan.key);          // data_4, what to compare against
console.log(ent.usage.requests);    // 580
console.log(ent.usage.window_end);  // when the allowance resets
```

Usage counts against the anniversary of your subscription on a paid plan, not the calendar month and not the billing period, and against the UTC day's lookups answered with every field on the free plan; it is the same number a lookup is gated on. `hard_limit` is null on an uncapped plan, which is not the same as zero. It needs a key, so it belongs where a key does.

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

Results are keyed by address, in the order you first listed each one, so duplicates in your list collapse into a single entry and one address failing never loses the rest: it carries its error as its value, with the status the API would have given that address on its own. An address answered past your allowance is the same: its value is that entry's `quota_exceeded`, with its answer as `result`.

How many chunks are in flight at once, how many times a failed chunk is retried, and how long each request may take are configurable per call:

```js
const results = await client.lookupBatch(manyIps, { concurrency: 4, retries: 4, timeoutMs: 10_000 });
```

### Caching

Answers are cached in memory by default, so repeat lookups of the same address are free, and lookups of one address made at the same moment share a single request:

```js
const client = new VPNDetection();

const result = await client.lookup('45.83.91.1');
console.log(result.isVpn);   // true, API request

const result2 = await client.lookup('45.83.91.1');
console.log(result2.isVpn);  // true, no API request, result was cached
```

You can change the default cache variables (max size, TTL, etc) on initialization, or even disable it. Each is a whole number from 1:

```js
const client = new VPNDetection({ cache: { max: 50_000, ttlMs: 6 * 60 * 60 * 1000 } });
const clientNoCache = new VPNDetection({ cache: false });
```

An answer with `capReached` true is cached for a minute at most, in memory and in a `store`, so the next UTC day's full answers, a changed plan or a lifted cap reach you within a minute. Each read of it raises `quota_exceeded` again, so a busy address past your allowance costs one request a minute, never one per call.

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

const client = new VPNDetection({ cache: { store: store } });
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

const client = new VPNDetection({ cache: { store: store } });
```

`set` is told how long the answer stays fresh, and dropping it after that is the store's job. Each `key` carries a hash of the client's API key and base URL beside the address, and the user agent sent with it, if any, so clients holding different keys can share one store without reading each other's answers. Bogons, errors, `myIp` and `myEntitlement` are never stored, and a store that fails costs a request, never an answer: a `get` that throws reads as a miss, and a `set` that throws is ignored.

### Private and reserved addresses

Private, loopback, link-local, documentation and multicast addresses (and their IPv6 equivalents, including the 6to4 and Teredo ranges) can never be VPN or proxy infrastructure. The library answers them locally, so they cost no request and no quota:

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

`kind` is one of `bad_request`, `unauthorized`, `forbidden`, `rate_limited`, `quota_exceeded`, `server_error` or `network`.

Note that `rate_limited` and `quota_exceeded` both arrive as HTTP 429 and are not the same thing. A rate limit is when the API faces extreme traffic bursts and so retrying later works; but a spent quota needs your allowance raised or the window to roll over. The library retries rate limits for you, but not if your quota is exceeded. A lookup with no key past its address's lookups for the day is a spent quota: it is sent once and arrives as `quota_exceeded` with the API's own message, which says where to get a free key.

`quota_exceeded` is also what a lookup raises once your organization's lookups with every field are used up: a free key's for the UTC day, a paid key's quota with overage off, or its overage cap. The API keeps answering such a key with the basics and `cap_reached: true`, and the library raises on that answer rather than let your code run on without the fields it was built on. The error is a `CappedAnswerError`, a `VPNDetectionError` with status 200 and `retryable` false. It is never retried and carries the answer as `result`, a `Result`, so a catch still has the basics:

```js
import { CappedAnswerError } from 'vpndetection-web';

try {
    await client.lookup('45.83.91.1');
} catch (err) {
    if (err instanceof CappedAnswerError) {
        console.log(err.message);               // the organization's lookups with every field are used; this answer has the basics
        console.log(err.result.capReached);     // true
        console.log(err.result.location?.country);
    }
}
```

`myIp` with a key raises it the same way, and so does each read of a cached answer. In a batch the address's value is the error, and the rest of the batch is answered. No option turns it off, and a private address, answered locally, never raises it.

A request the browser never got an answer to is a retryable `network` error carrying what the browser said: offline, blocked by an extension, or refused by the page's Content-Security-Policy.

### Timeouts

A request that hasn't finished after 30 seconds is abandoned and surfaces as a retryable `network` error. The limit applies to each attempt, so a call that gets retried can take longer in total. Set it for the client, or for a single lookup:

```js
const client = new VPNDetection({ timeoutMs: 10_000 });

const result = await client.lookup('45.83.91.1', { timeoutMs: 2000 });
```

### Sign in with OAuth (authorization code)

An app or an extension that can take a browser redirect signs the person in there, with a PKCE pair made for that one sign-in:

```js
const client = new VPNDetection();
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

The basics, which a lookup without a key and an answer past your organization's allowance both have, leave out `isHosting`, `isCdn`, `isBot`, the four proxy flags, the carrier, satellite and service flags, `bot`, `company` and `abuse`, and of the detail behind each flag they carry only Tor's and relay's; they leave out the AS's `type` too. An answer past your allowance, which raises `quota_exceeded`, also leaves out `is_vpn` and carries `capReached` true, so in the error's `result` `isVpn` and `asn.type` are `undefined`, never `false` or an empty string: `result.raw` shows they were not served. Every answer to a key carries `capReached`, `false` while the answer has every field. A field your key does not include is `undefined`, which means "not in your plan" rather than "checked, and no".

```js
result.isHosting ?? false        // when you only want the flag
result.isHosting === undefined   // in the basics: not in your plan
result.isVpn === undefined       // only in a capped answer, which raises: read it from err.result
result.asn?.type === undefined   // the basics leave out the AS's type
```

## Other Libraries

There are official VPNDetection client libraries available for many languages including PHP, Python, Go, Java, Ruby, and many popular frameworks such as Django, Rails, and Laravel. See our GitHub at https://github.com/vpndetection-io for more.

## About VPNDetection

VPN Detection API: Accurate anonymity detection identifying VPNs, residential proxies, hosting servers, Tor nodes, CDNs, relays and more.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.vpndetection.io/vpndetection-public/brand/logo-dark.svg"><img src="https://s3.vpndetection.io/vpndetection-public/brand/logo.svg" alt="VPNDetection" height="40"/></picture>](https://vpndetection.io/)

## License

This project is licensed under the [MIT License](LICENSE).
