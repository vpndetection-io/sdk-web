# [<img src="https://s3.vpndetection.io/vpndetection-public/brand/mark.svg" alt="VPNDetection" height="28"/>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) VPNDetection Web Client Library

[![npm](https://img.shields.io/npm/v/vpndetection-web.svg)](https://www.npmjs.com/package/vpndetection-web)
[![license](https://img.shields.io/npm/l/vpndetection-web.svg)](LICENSE)

Ask from a web page or a browser extension what the visitor's own address hides: a VPN, a proxy, Tor or a relay. Read first who can see your key. This is the official browser library for the [VPNDetection](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) API.

## Getting Started

**A key in a web page is public.** Everybody who opens the page can copy it from the source or the network tab, then spend your organization's quota with it and, unless you took that permission away, download the databases you hold a license for. So where your code runs decides who asks:

| Your code runs in | Who can read the key | Do this |
| --- | --- | --- |
| a public page | every visitor | let your own server ask, and give the page [the decision](#on-a-public-page-ask-your-own-server) |
| a browser extension | the person who installed it | ask each person for a key of their own |
| an internal page | your colleagues | use a key that can do one thing, [from one place](#on-an-internal-page) |

The library is for the last two:

```bash
npm install vpndetection-web
```

Here is the popup of an extension that warns its user before a bank or a ticket shop does. It reads the key the person saved on your options page, and opens that page if there is none yet. A [free key](https://app.vpndetection.io/auth/signup?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) is enough, no card needed. What the popup asks about is the address its user is browsing from:

```js
// popup.js
import { VPNDetection } from 'vpndetection-web';

// What a strict site tends to do with somebody on this connection.
async function outcome(apiKey) {
    const client = new VPNDetection({ apiKey: apiKey, timeoutMs: 5000 });
    try {
        const me = await client.myIp();
        if (me.isRelay) {
            return 'allow'; // iCloud Private Relay, or an office
        }
        if (me.isTor) {
            return 'refuse';
        }
        return me.isVpn ? 'ask' : 'allow';
    } catch (err) {
        console.warn(err.kind, err.message);
        return undefined;
    }
}

const WARNINGS = {
    allow: 'Nothing about your connection stands out.',
    ask: 'Sites can tell you are on a VPN. Expect an extra code when you sign in.',
    refuse: 'Sites can tell you are on Tor, and some will turn you away.',
};
const { apiKey } = await chrome.storage.local.get('apiKey');
if (apiKey) {
    const warning = WARNINGS[await outcome(apiKey)] ?? 'Your connection could not be checked.';
    document.querySelector('#status').textContent = warning;
} else {
    await chrome.runtime.openOptionsPage();
}
```

Bundle that file, since an extension may not load code from elsewhere, and give its script tag `type="module"`. The manifest needs the `storage` permission and an options page, and no host permission, because the API answers any origin.

## On a public page, ask your own server

Your server sees the visitor's address with every request, so it can look it up with a key nobody else reads. With [Express](https://docs.vpndetection.io/sdks/express?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web), for instance:

```js
import express from 'express';
import { vpndetection } from 'vpndetection-express';

const app = express();

app.get('/visitor-check', vpndetection({ apiKey: process.env.VPNDETECTION_API_KEY }), (req, res) => {
    const visitor = req.vpndetection?.result;
    const hides = visitor && !visitor.isRelay && (visitor.isVpn || visitor.isTor);
    res.json({ decision: hides ? 'ask' : 'allow' });
});
```

Behind nginx or a load balancer, [tell Express which address is the visitor's](https://docs.vpndetection.io/get-started/visitor-address?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) first, or it asks about your own proxy.

The page itself needs no library of ours:

```js
const { decision } = await (await fetch('/visitor-check')).json();
document.querySelector('#email-code').hidden = decision !== 'ask';
```

Use that to show the right form, and check again in the handler that takes it. Anything that runs in the browser is the visitor's to change, a lookup made there included.

## On an internal page

Make a key for this page alone. In the console, leave only **IP lookup** ticked under its **Permissions**, and put your office's range in **Allowed source addresses**. Copied and used from anywhere else, such a key is answered `403`.

A bundler can put the key in at build time. Vite passes on only the variables whose names start with `VITE_`, which is why the samples below read `VITE_VPNDETECTION_API_KEY`. A page without a build step takes the library from jsDelivr:

```html
<script type="module">
    import { VPNDetection } from 'https://cdn.jsdelivr.net/npm/vpndetection-web@2/+esm';

    const client = new VPNDetection({ apiKey: 'your-api-key' });
    const result = await client.lookup('146.70.236.144');
    document.body.append(result.isVpn ? 'On a VPN' : 'Not on a VPN');
</script>
```

If the page has a Content-Security-Policy, add `https://api.vpndetection.io` to its `connect-src`, and the CDN to its `script-src`.

## Keep answers when the page reloads

The client remembers an answer for an hour, but a reload starts a new client, and Chrome stops an extension's service worker once it's idle. Answers outlive both when the cache has a `store`. In a page, `sessionStorage` holds them for as long as the tab is open:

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

const client = new VPNDetection({ apiKey: import.meta.env.VITE_VPNDETECTION_API_KEY, cache: { store: store } });
```

In an extension, use `chrome.storage.session`, whose methods return promises, and a store's may too:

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
```

`ttlMs` says how long the answer is good for, and dropping it after that is the store's work. The `key` holds a hash of your API key, never the key. A store that throws, or hasn't answered a `get` within a second, costs you a request and nothing else, and a `set` is waited for a second at most. `myIp()` is never kept anywhere, since a laptop changes networks and the question is which one it's on now. So the popup above uses one lookup each time it opens.

## When there is no answer

Every failure is a `VPNDetectionError`, and its `kind` tells you whose problem it is:

| `err.kind` | In a browser it means | Do |
| --- | --- | --- |
| `network` | offline, too slow, stopped by an ad blocker, or refused by the page's own Content-Security-Policy. The browser won't say which | carry on without an answer; look in the developer tools |
| `quota_exceeded` | the organization's quota is used, or its overage cap | don't ask again [until it resets](https://docs.vpndetection.io/api/rate-limits?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web#past-your-quota) |
| `rate_limited` | too many requests at once; the client has already waited and tried again | ask less often |
| `unauthorized` | the key was mistyped, or it has been revoked or has expired | ask the person for a new one |
| `forbidden` | the key may not look up, or not from this address | change it in the console |
| `bad_request` | not an IP address, or a batch on a key without a paid plan | fix the call |
| `server_error` | our side | carry on without an answer |

`err.retryable` is `true` for the kinds that may pass by themselves. A `CappedAnswerError` is a `quota_exceeded` too, for an answer cut short, which the API doesn't send today.

## Check a pasted list

An abuse report rarely names one address. `lookupBatch` takes any number and answers with a `Map`, where an address that failed holds its error and spoils nothing for the rest. It needs a paid plan ([pricing](https://vpndetection.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web)):

```js
import { VPNDetectionError } from 'vpndetection-web';

function behind(result) {
    if (result instanceof VPNDetectionError) {
        return result.message;
    }
    if (result.isRelay) {
        return 'a relay';
    }
    return result.isTor ? 'Tor' : result.isVpn ? 'a VPN' : 'no VPN, Tor or relay';
}

const pasted = document.querySelector('textarea').value;
for (const [ip, result] of await client.lookupBatch(pasted.split(/\s+/).filter(Boolean))) {
    const row = document.querySelector('tbody').insertRow();
    row.insertCell().textContent = ip;
    row.insertCell().textContent = behind(result);
}
```

## A log line that says Bingbot

Pass the user agent from that line together with its address. On a paid plan that answers it, `userAgent.verdict` is `verified`, `spoofed`, `unverifiable` or `not_bot`:

```js
const agent = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';
const { userAgent } = await client.lookup('157.55.39.1', { userAgent: agent });
console.log(userAgent); // { agent: 'bingbot', kind: 'bot', verdict: 'verified' }
```

What to do with each is in the [guide to real crawlers](https://docs.vpndetection.io/guides/verify-crawlers?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web). In a batch, `userAgents` holds an agent for each address.

## What the client does for you

| | Default | Change it with |
| --- | --- | --- |
| Remembers answers | 10,000 addresses, an hour each | `cache: { max, ttlMs }`, or `cache: false` |
| Sends one request when several parts of a page ask about an address together | always | |
| Answers private addresses itself, with no request | always | `client.isBogon(ip)` asks the same, and so does the exported `isBogon` |
| Tries again after a rate limit or a failure | twice | `retries` |
| Abandons an attempt that hangs | after 30 seconds | `timeoutMs`; a person looking at a popup won't wait that long |
| Sends a long list in parts of up to 1,000 addresses and 3 MB | 8 at once | `concurrency` |

`retries` and `timeoutMs` also go in the options of a single call, and `concurrency` in a batch's.

Every call that makes a request takes a `signal` there too, the sign-in ones included, for an answer nobody wants any more:

```js
const controller = new AbortController();
closeButton.addEventListener('click', () => controller.abort());
const answer = await client.lookup('45.83.91.1', { signal: controller.signal });
```

Aborting it rejects the call with the signal's `reason` and ends its request and retries, and a batch sends none of the parts still waiting. A lookup that another part of the page is waiting on as well goes on for that part.

## What the key has left

```js
const { plan, usage } = await client.myEntitlement();
const resets = new Date(usage.window_end).toLocaleDateString();
document.querySelector('#usage').textContent = `${plan.name}: ${usage.requests} of ${usage.quota} lookups, resets ${resets}`;
```

Compare `plan.key` in code and keep `plan.name` for people, since we may rename a plan. `usage.hard_limit` is where the answers stop, and `null` means that they don't.

## For apps that sign people in

### Sign in with OAuth (authorization code)

A web app can send a person to VPNDetection to approve it, and get a token back. An app that isn't ours is given leave to use one of the person's keys and never sees the key, so the token works with our [MCP server](https://docs.vpndetection.io/integrations/mcp?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web) and not with the lookups above. For those, an extension still asks for a key.

```js
const clientId = 'https://app.example.com/oauth-client.json';
const redirectUri = 'https://app.example.com/callback';
const { verifier, challenge } = await client.oauth.createPkce();
const state = crypto.randomUUID();
sessionStorage.setItem('sign-in', JSON.stringify({ verifier, state }));
location.assign(client.oauth.authorizationUrl(clientId, redirectUri, challenge, { scope: 'apikeys.use', state: state }));
```

Back on `redirectUri`, compare the `state` and trade the code, which works once:

```js
const { verifier, state } = JSON.parse(sessionStorage.getItem('sign-in'));
const query = new URLSearchParams(location.search);
if (query.get('state') !== state) {
    throw new Error('This sign-in was not started here');
}
const token = await client.oauth.exchangeAuthorizationCode(clientId, query.get('code'), verifier, redirectUri);
```

`clientId` is a file you serve over `https`, on the same origin as `redirectUri`, that [describes your app](https://docs.vpndetection.io/api/auth?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web#oauth-tokens). It is JSON with a `client_id` (the file's own address), a `client_name` for the person to read and a list of `redirect_uris`, and there is nothing to apply for. `exchangeRefreshToken` renews the token and spends the old one, and `revoke` signs the person out. `createPkce` needs a page on `https` or `localhost`, or an extension.

## Which browsers

Chrome and Edge from 109, Firefox from 115 ESR and Safari from 16.4. It runs in a page, in a web worker and in an extension's service worker, and TypeScript types come with the package. In Node.js use [`vpndetection`](https://www.npmjs.com/package/vpndetection), which also downloads the databases.

## A proxy next door

On an IPv6 address, a residential or mobile proxy can match because of a neighbor. `result.resproxy?.match` and `result.mobproxy?.match` read `'block'` when another address in the same home's or phone's /64 was in the network in the last 7 days, which is weaker evidence than `'address'`, this address itself: ask for more rather than refuse on it.

## `undefined` is not `false`

`false` means that we checked and it isn't so, while `undefined` means that your key's plan doesn't cover the field. A free key knows VPNs, Tor and relays, so there `!result.isHosting` is true for every server and `!result.isResproxy` for every residential proxy. [Plans and fields](https://docs.vpndetection.io/get-started/plans-and-fields?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web#a-missing-field-is-not-false) has the list.

## Other Libraries

There are official VPNDetection client libraries available for many languages including PHP, Python, Go, Java, Ruby, and many popular frameworks such as Django, Rails, and Laravel. See our GitHub at https://github.com/vpndetection-io for more.

## About VPNDetection

VPN Detection API: Accurate anonymity detection identifying VPNs, residential proxies, hosting servers, Tor nodes, CDNs, relays and more.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.vpndetection.io/vpndetection-public/brand/logo-dark.svg"><img src="https://s3.vpndetection.io/vpndetection-public/brand/logo.svg" alt="VPNDetection" height="40"/></picture>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-web)

## License

This project is licensed under the [MIT License](LICENSE).
