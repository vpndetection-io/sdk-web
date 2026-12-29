# Changelog

What each release changed for you, newest first. Each line is a commit's summary, linked to its full description and diff.

## 2.4.0 - 2026-12-29

### Features

- Cancel any call with an AbortSignal ([`54568c0`](https://github.com/vpndetection-io/sdk-web/commit/54568c0d7ded78ad2f435cf3766b15d9c1095d34))

### Fixes

- Refuse a base URL whose password holds a raw /, ? or # ([`960d27e`](https://github.com/vpndetection-io/sdk-web/commit/960d27e11119f959d5cd852c0825ef95975c156a))
- Never quote a password holding a line separator in an error ([`b31b641`](https://github.com/vpndetection-io/sdk-web/commit/b31b641a2537b66b28f72f4cc0c5b14d7ab41e43))
- Stop waiting on a cache store that never answers ([`7f7b7c9`](https://github.com/vpndetection-io/sdk-web/commit/7f7b7c9f3f3ca5c9a01b41a98c8c7ea8250a0ecd))

## 2.3.0 - 2026-12-28

### Features

- Type how a residential or mobile proxy matched ([`6a5264d`](https://github.com/vpndetection-io/sdk-web/commit/6a5264df37936edf72e7c0559c6cd95bae934b2e))

### Fixes

- Keep over-long batch lines from failing the addresses sent with them ([`cb64f7a`](https://github.com/vpndetection-io/sdk-web/commit/cb64f7a772a0ca088c1a19193e1d259652f7871a))
- Send the API key alone when the base URL also holds a login ([`537c6f3`](https://github.com/vpndetection-io/sdk-web/commit/537c6f3e78a3917d3af9e65a2738e79d98921168))

## 2.2.2 - 2026-12-27

### Fixes

- Expire cached answers where a runtime drops pending timers ([`70bdf3a`](https://github.com/vpndetection-io/sdk-web/commit/70bdf3a8769b2c12ac1103003009cd37ab402469))
- Refuse a base URL with a login where it cannot be sent ([`2fb6318`](https://github.com/vpndetection-io/sdk-web/commit/2fb63187ac0d7d0cfc6c9401fd58d4c1cdb5e2e7))

## 2.2.1 - 2026-12-26

### Fixes

- Refuse a null text, flag or number in a lookup answer ([`3a95d39`](https://github.com/vpndetection-io/sdk-web/commit/3a95d394e929821de0519da7623caf9023451fe2))

## 2.2.0 - 2026-12-25

### Fixes

- Refuse to look up text that is no IP address ([`5d6f87c`](https://github.com/vpndetection-io/sdk-web/commit/5d6f87c50057a9661c0226f7d69b8bdf63a0044e))
- Refuse a userAgents key that cannot be read, not a TypeError ([`8cd7283`](https://github.com/vpndetection-io/sdk-web/commit/8cd7283f0ab2fa1834cf94eecb23c2b602832c94))
- Refuse an answer that sends a detail object or a list as null ([`8886e34`](https://github.com/vpndetection-io/sdk-web/commit/8886e343da6da70a2af6fb951001c1d4b9b0b101))

## 2.1.3 - 2026-12-24

### Fixes

- Spec 2026.12.23: the field descriptions rewritten ([`1eadadc`](https://github.com/vpndetection-io/sdk-web/commit/1eadadca400ed5a9031530108635b651ce94b054))
- Read the reason beside an empty error ([`047d895`](https://github.com/vpndetection-io/sdk-web/commit/047d895b07a814ce25756a75d8cb716ff9e2003c))
- Read only a well-formed address, not hex, an exponent or a stray colon ([`cb57be4`](https://github.com/vpndetection-io/sdk-web/commit/cb57be43ada109a54c8bc02aca08fec110a59741))

## 2.1.2 - 2026-12-23

### Fixes

- Judge an address of thousands of characters at once ([`41de394`](https://github.com/vpndetection-io/sdk-web/commit/41de394d2ccc6e43e5c20c06e7660dd241759345))
- Refuse an address holding a lone surrogate ([`b88544b`](https://github.com/vpndetection-io/sdk-web/commit/b88544be6963e53ee57d9d7f877b67343fa0781c))
- Send requests under Deno, where every call failed with nothing sent ([`1a2d5a1`](https://github.com/vpndetection-io/sdk-web/commit/1a2d5a1cddecfb571324e401f857a4ab7c1466a8))
- Spec 2026.12.22.2: a spent quota, in place of an allowance ([`54db43a`](https://github.com/vpndetection-io/sdk-web/commit/54db43ae9ca774259a9e8e621a94bfee557967ec))

## 2.1.1 - 2026-12-22

### Fixes

- Cache: hold at most 8,388,608 addresses, so a full one can evict ([`21b26cf`](https://github.com/vpndetection-io/sdk-web/commit/21b26cf8c0f2d7ce364761349588314efc772225))
- Spec 2026.12.22: the ISP proxy confidence levels reworded ([`13ea088`](https://github.com/vpndetection-io/sdk-web/commit/13ea0884ff72a654ab9d5296e8536fb98487ac0e))
- Refuse a user agent holding a lone surrogate ([`43e2631`](https://github.com/vpndetection-io/sdk-web/commit/43e2631fe1c68bac251e4a41d2366176124724a2))
- Refuse an address that is not a string ([`4d90026`](https://github.com/vpndetection-io/sdk-web/commit/4d900266f57ac4c81ef0997642f79c15afec371e))
- Refuse a cache size above 16,777,216 ([`b909e15`](https://github.com/vpndetection-io/sdk-web/commit/b909e152a14792fe7811adf2856604b8655b0a91))
- A zoned IPv6 address is judged without its zone ([`acd6497`](https://github.com/vpndetection-io/sdk-web/commit/acd6497d8b5e136a23bc527d515c7c40b267748b))
- README: a free key returns the core fields ([`0b2c51f`](https://github.com/vpndetection-io/sdk-web/commit/0b2c51f3d4f9c4bd8f2a35a89f552cbc9b295c0a))
- Capped answer: say the organization's quota is used up ([`7054bb8`](https://github.com/vpndetection-io/sdk-web/commit/7054bb8c078a2d66e6a565d0ec9360056d10fde9))
- Docs: a paid plan answers more fields, each plan its own ([`e84c6e5`](https://github.com/vpndetection-io/sdk-web/commit/e84c6e53e765436ec9f6562b014f5cf8ab6b9ec2))
- Spec 2026.12.14.3: a paid plan answers its own fields ([`4117415`](https://github.com/vpndetection-io/sdk-web/commit/4117415f5b0495d1ec183e17c00bda656cd41722))
- Spec 2026.12.14: an ISP proxy's medium confidence names no confirmed seller ([`c2d1ebe`](https://github.com/vpndetection-io/sdk-web/commit/c2d1ebed4026b24971afca2ba9e62807fc6d7503))
- Cache: one entry for every spelling of an IPv6 address ([`ec9557f`](https://github.com/vpndetection-io/sdk-web/commit/ec9557f932a597464c27f4ff2c8190b91c802050))
- Spec 2026.12.06: a public proxy flag turns false 90 days after the last sighting ([`9fa31a3`](https://github.com/vpndetection-io/sdk-web/commit/9fa31a3ff1f9769a466188ccc6977445b9a29002))
- Spec 2026.12.05.2: a proxy flag turns false 90 days after the last sighting ([`0186ccf`](https://github.com/vpndetection-io/sdk-web/commit/0186ccf4a16b8ee81b0a4b3a9708e95c5c7b0df2))

## 2.1.0 - 2026-12-05

### Features

- ISP Proxy IP: is_ispproxy and ispproxy on every answer ([`3384207`](https://github.com/vpndetection-io/sdk-web/commit/338420713139521561f13a2e3af4970af374253b))

## 2.0.0 - 2026-11-29

### Breaking changes

- A capped answer raises quota_exceeded; trialExpired and vpn.method go; isVpn and asn.type read absent ([`ab2b26d`](https://github.com/vpndetection-io/sdk-web/commit/ab2b26d51dc2c430d1499b4deaf50bd028d30cf8))

## 1.10.0 - 2026-11-29

### Features

- Read an answer without is_vpn: a free key's basics past its day's full answers ([`4376c43`](https://github.com/vpndetection-io/sdk-web/commit/4376c43e640440651f6aaaa980c7b29b463a9330))

### Fixes

- README and doc comments: the free plan, its full answers each day and its basics ([`3065a82`](https://github.com/vpndetection-io/sdk-web/commit/3065a82a93de1c82e17d1506a1898fcdea537fbd))

## 1.9.0 - 2026-11-27

### Features

- Read a keyless answer without the AS's type ([`7446809`](https://github.com/vpndetection-io/sdk-web/commit/7446809748f4104d39585c8e8c13869ce659fa47))

## 1.8.1 - 2026-11-25

### Fixes

- README: one paid plan, Data; the entitlement example names it ([`6687d06`](https://github.com/vpndetection-io/sdk-web/commit/6687d06a6d67a6b68244be5820eb20bf853e25ac))
- Spec 2026.11.25: doc comments name a paid plan, the entitlement example the Data plan ([`e444316`](https://github.com/vpndetection-io/sdk-web/commit/e444316b7d73475817a43611fcca39528a5ce7b2))
- Doc comments: the bot detail comes on a paid plan ([`b229dc7`](https://github.com/vpndetection-io/sdk-web/commit/b229dc74614a5060bc8b7ca81dff7ffc5a42a0d0))

## 1.8.0 - 2026-11-24

### Features

- Send a visitor's user agent with a lookup, myIp or a batch ([`a091f21`](https://github.com/vpndetection-io/sdk-web/commit/a091f218f44eb1252efd083e7f96acb1dbb6f33b))

### Fixes

- Read the days of a bot, SSH, SMTP, web, DNS resolver or BitTorrent detail as dates ([`196428c`](https://github.com/vpndetection-io/sdk-web/commit/196428ceddc333aab346c78029c0e8f0b7bbb889))

## 1.7.0 - 2026-11-22

### Features

- Read whether a bot uses an address, and whose: isBot and bot ([`bffeb43`](https://github.com/vpndetection-io/sdk-web/commit/bffeb43d45942c37dc789534347b19e38ef33b7c))

### Fixes

- Refuse an answer whose AS lacks its country or RPKI status ([`67a071a`](https://github.com/vpndetection-io/sdk-web/commit/67a071a1ff9318aa2a69fde76c77c28fcca5d616))

## 1.6.1 - 2026-11-22

### Fixes

- Refuse a cache TTL or size that is not a whole number from 1 ([`329144d`](https://github.com/vpndetection-io/sdk-web/commit/329144d843305ac858ebb362ffc0cdb9b5a1f37a))

## 1.6.0 - 2026-11-20

### Features

- Read the network, service, company and abuse members of a lookup ([`860bbe3`](https://github.com/vpndetection-io/sdk-web/commit/860bbe30b14051f8da844d1a8fdd5d5585aae346))
- Re-pin the spec to 2026.11.20 and check each member it adds to a lookup ([`886f763`](https://github.com/vpndetection-io/sdk-web/commit/886f763dcf2d840b81ac72c727dd374e7c0ad325))

## 1.5.2 - 2026-11-19

### Fixes

- Cache a spent trial's or a reached cap's answer for a minute at most ([`439b54a`](https://github.com/vpndetection-io/sdk-web/commit/439b54a8fbe2846b4d262d15fa82fd46a0176752))

## 1.5.1 - 2026-11-19

### Fixes

- Re-pin the spec to 2026.11.18: a key over plain HTTP is refused ([`5a9efa1`](https://github.com/vpndetection-io/sdk-web/commit/5a9efa12d7bfa6de5567907f1215380c66c3281d))

## 1.5.0 - 2026-11-18

### Features

- Read cap_reached past a paid plan's overage cap, and re-pin the spec ([`00dc953`](https://github.com/vpndetection-io/sdk-web/commit/00dc95344c737bfa2d324ba9f9b258e4948ad707))

## 1.4.0 - 2026-11-16

### Features

- Read the plan's name, and pin a tier handed back as served ([`6ad7fa1`](https://github.com/vpndetection-io/sdk-web/commit/6ad7fa1af68c790dde3d1ef34269657cf812a052))

## 1.3.1 - 2026-11-15

### Fixes

- Read a null concurrency as unset, as the Node.js SDK does ([`4f12306`](https://github.com/vpndetection-io/sdk-web/commit/4f12306e24fc17d48c3e30eb5f3268c4df939bba))
- README: warn that a key in a page is public at the head of Getting Started ([`0e53224`](https://github.com/vpndetection-io/sdk-web/commit/0e532245cc34aa812df3a42e10173040ab5ce42f))

## 1.3.0 - 2026-11-14

### Features

- Re-pin the spec to 2026.11.14: is_bogon on every answer, and provider_name beside each provider ([`0af41f2`](https://github.com/vpndetection-io/sdk-web/commit/0af41f24f13b8a1d2b2774b16cc6d03e7e1c76eb))

### Fixes

- Re-pin the spec to 2026.11.12: plainer words on the 401 and the batch rate limit ([`7313e17`](https://github.com/vpndetection-io/sdk-web/commit/7313e1712fb564acbe7df88aa12773af6cdda1b2))
- Say that a batch request of one address is answered as its lookup ([`43f516f`](https://github.com/vpndetection-io/sdk-web/commit/43f516f572d2e5a44c7aa052a323f07d04f4fae1))

## 1.2.2 - 2026-11-11

### Fixes

- Say Unlimited, the free plan, never the Unlimited tier, and re-pin the spec ([`733c842`](https://github.com/vpndetection-io/sdk-web/commit/733c8420db722748896446a4b663ac8c7156d3b8))

## 1.2.1 - 2026-11-11

### Fixes

- Say the free plan's daily trial, never a trial key, and re-pin the spec ([`a526fdf`](https://github.com/vpndetection-io/sdk-web/commit/a526fdfc20533f009037aabd7d90dcd8b87934cd))

## 1.2.0 - 2026-11-11

### Features

- Add trialExpired for a trial key's answers, and re-pin the spec ([`7ad7fa1`](https://github.com/vpndetection-io/sdk-web/commit/7ad7fa19adea105059ac3e591108089825139750))

### Fixes

- Re-pin the spec's 2026.11.11 rebuild: plainer words on lookups without a key ([`8a879f6`](https://github.com/vpndetection-io/sdk-web/commit/8a879f6a2c0621ae9fa5229642baa3008725df14))
- Name the Unlimited tier and its terms, and re-pin the spec ([`c07954a`](https://github.com/vpndetection-io/sdk-web/commit/c07954a9b49f30fef9f3b6cc3d689e274da44b30))

## 1.1.0 - 2026-11-11

### Features

- Re-pin the spec to 2026.11.11: a lookup without a key answers more ([`5e9e697`](https://github.com/vpndetection-io/sdk-web/commit/5e9e697510866323355301fe436579331306d403))

## 1.0.0 - 2026-11-06

### Features

- Look up an address, or many in one call, from a browser: `lookup` and `lookupBatch`, with bogons answered locally, retries, per-attempt timeouts and the errors every VPNDetection library raises ([`15ac1bd`](https://github.com/vpndetection-io/sdk-web/commit/15ac1bd0baa5ecd2729e708ade9d633edf88c04c))
- Ask about the address the browser calls from with `myIp`, and what a key may spend with `myEntitlement` ([`15ac1bd`](https://github.com/vpndetection-io/sdk-web/commit/15ac1bd0baa5ecd2729e708ade9d633edf88c04c))
- Cache answers per client, concurrent misses sharing one request, with an optional `store` that keeps them across a page reload or an extension's worker restart ([`15ac1bd`](https://github.com/vpndetection-io/sdk-web/commit/15ac1bd0baa5ecd2729e708ade9d633edf88c04c))
- Sign a person in with the OAuth authorization code flow: `authorizationUrl`, `exchangeAuthorizationCode`, `exchangeRefreshToken`, `revoke`, `metadata`, and PKCE from Web Crypto with `createPkce` and `pkceChallenge` ([`15ac1bd`](https://github.com/vpndetection-io/sdk-web/commit/15ac1bd0baa5ecd2729e708ade9d633edf88c04c))
- ES modules with types and nothing of Node.js, from npm or from jsDelivr in a module script ([`15ac1bd`](https://github.com/vpndetection-io/sdk-web/commit/15ac1bd0baa5ecd2729e708ade9d633edf88c04c))
