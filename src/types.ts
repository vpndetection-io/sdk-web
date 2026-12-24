import type {
    AbuseContact, Asn as WireAsn, BitTorrentDetail, BotDetail, CarrierDetail, ClassDetail, Company, DnsResolverDetail,
    IspproxyDetail, Location, LookupResponse as WireLookupResponse, ProxyDetail, PubproxyDetail, SatelliteDetail,
    SmtpDetail, SshDetail, UserAgentVerdict, VpnDetail as WireVpnDetail, WebDetail,
} from './generated/types.gen.js';

export type {
    AbuseContact, BitTorrentDetail, BotDetail, CarrierDetail, ClassDetail, Company, DnsResolverDetail, IspproxyDetail,
    Location, ProxyDetail, PubproxyDetail, SatelliteDetail, SmtpDetail, SshDetail, UserAgentVerdict, WebDetail,
};

// Members every answer carries that an `Asn` written out by hand before 1.7.0
// lacks. They stay optional in this type, so such code still compiles; the
// client still refuses an answer without them. `Pick` fails to compile once the
// spec drops either member, and the suite fails once it stops requiring them.

/**
 * Which VPN an address belongs to. A populated object has every key your plan answers, even one
 * with nothing in it. `method`, which no answer carries, is not named here.
 */
export type VpnDetail = Omit<WireVpnDetail, 'method'>;

/**
 * The AS announcing an address. Every answer carries `country` and `rpki_status`. `type` is a
 * paid plan's: a free key's answers omit it, so it is absent from a `Result`'s `asn` then,
 * and from `raw.asn`.
 */
export type Asn = Omit<WireAsn, 'country' | 'rpki_status'> & Partial<Pick<WireAsn, 'country' | 'rpki_status'>>;

/**
 * A lookup's answer as it came off the wire. `is_vpn` is absent from an answer whose
 * `cap_reached` is true (none is today), and such an answer raises `quota_exceeded` with this
 * as the error's `result.raw`.
 */
export type LookupResponse = Omit<WireLookupResponse, 'asn'> & { asn?: Asn };

/**
 * What a lookup answers.
 *
 * An **optional** member is one your plan does not include. It never means "we
 * could not check", so `undefined` and `false` are genuinely different answers:
 * `undefined` is "not in your plan", `false` is "checked, and no". Use
 * `?? false` when you only care whether the address is flagged. The same holds
 * inside `location` and `asn`, whose paid members are absent on a free key, `asn.type`
 * among them.
 *
 * An answer with `capReached` true (none is today) is never returned: the call raises
 * `quota_exceeded`, and that error's `result` is the answer.
 *
 * A detail object that is present but empty (`{}`, and `web`'s `[]`) means the
 * flag above it is false. A populated one carries every key your plan answers,
 * even one with nothing in it.
 */
export interface Result {
    /** The address that was looked up, normalized. */
    ip: string;
    /**
     * Whether the address is VPN infrastructure. Every answer carries this but one whose
     * `capReached` is true (none is today), which leaves it out: `undefined` there means "not
     * in this answer", never "not a VPN", and `raw.is_vpn` is absent.
     */
    isVpn?: boolean;
    /**
     * Whether the address is reserved space (private, loopback, documentation and the like), which
     * this package answers locally without a request. A served answer carries the API's own `is_bogon`.
     */
    isBogon: boolean;

    isHosting?: boolean;
    isRelay?: boolean;
    isTor?: boolean;
    isCdn?: boolean;
    isResproxy?: boolean;
    isDcproxy?: boolean;
    isMobproxy?: boolean;
    /**
     * Whether an ISP proxy service sold the address, or ran on it, in the last 90 days: a server in a
     * datacenter, on addresses that an internet provider registers or announces. On a paid plan: absent on a
     * free key. `ispproxy` says whose and how sure.
     */
    isIspproxy?: boolean;
    isPubproxy?: boolean;
    /** Whether the address is announced from many places at once. Every plan includes this. */
    isAnycast?: boolean;
    isCarrier?: boolean;
    isSatellite?: boolean;
    isSsh?: boolean;
    isSmtp?: boolean;
    isWeb?: boolean;
    isDnsResolver?: boolean;
    isBittorrent?: boolean;
    /**
     * Whether an automated client works from the address: a search engine's crawler, an AI company's,
     * an uptime monitor, an internet scanner or a webhook sender. On a paid plan: absent on a free key.
     * `bot` says whose.
     */
    isBot?: boolean;
    /**
     * On every answer, `false`: a key past its organization's quota, or a paid key's overage cap,
     * is refused with a 429 rather than answered, and the member stays for the clients that read
     * it. A `true` answer would leave out `isVpn` and `asn.type` and raise `quota_exceeded`, so a
     * `true` is read from the error's `result`.
     */
    capReached?: boolean;

    vpn?: VpnDetail;
    hosting?: ClassDetail;
    relay?: ClassDetail;
    tor?: ClassDetail;
    cdn?: ClassDetail;
    resproxy?: ProxyDetail;
    dcproxy?: ProxyDetail;
    mobproxy?: ProxyDetail;
    /**
     * Detail for `isIspproxy`: `{}` when it is false, and every key when it is true. `provider` is the
     * proxy service's ID: our best guess below `high` confidence, and empty when we have none.
     * `confidence` is how sure we are that this is an ISP proxy: `high` is sure, `medium` is likely, and
     * `low` is a maybe, too weak to refuse anybody on by itself; a value the API adds comes back as
     * served. Not a `ProxyDetail`: it has no `hits`, `hits_days_pct` or `providers_num`.
     */
    ispproxy?: IspproxyDetail;
    pubproxy?: PubproxyDetail;
    carrier?: CarrierDetail;
    satellite?: SatelliteDetail;
    ssh?: SshDetail;
    smtp?: SmtpDetail;
    /** A row per port that answered, lowest first. */
    web?: WebDetail[];
    dnsResolver?: DnsResolverDetail;
    bittorrent?: BitTorrentDetail;
    /**
     * Whose bot works from the address, what it does and whether it is what it says.
     * On a paid plan. `agents` and `categories` keep the API's order.
     */
    bot?: BotDetail;
    /**
     * The agent the lookup's `userAgent` names, and whether this address bears it out: `verified`,
     * `spoofed`, `unverifiable` or `not_bot`. Only when the lookup sent a user agent and your plan
     * answers it; never on a bogon, which is answered locally.
     */
    userAgent?: UserAgentVerdict;

    /**
     * Where the address is, on every answer: every key present, empty strings where it is not
     * known. The region, city, postal code, coordinates and the rest
     * after `flag_unicode` come with a paid plan.
     */
    location?: Location;
    /**
     * The AS announcing the address, on every answer: `asn` is 0 where none does. `country` and
     * `rpki_status` are on every plan too; `type` is a paid plan's, absent on a free key.
     */
    asn?: Asn;
    /** The organization using the address, often a customer of the network in `asn`. */
    company?: Company;
    /**
     * The name reverse DNS (PTR) gives the address, empty when we know of none. Whoever runs the
     * network can put anything there, so take it as a hint. Every plan includes this.
     */
    hostname?: string;
    /** Where to report abuse from the address. */
    abuse?: AbuseContact;

    /** The response exactly as it came off the wire, with its original names. */
    raw: LookupResponse;
}

// The one place the wire's snake_case becomes idiomatic camelCase. Every member
// is copied when its key is PRESENT rather than truthy, so a plan that includes a
// field and answers `false` keeps it, and a plan that does not include it stays
// undefined. A member the spec adds fails to compile here until it is named.
const RESULT_NAMES: Record<Exclude<keyof LookupResponse, 'is_bogon'>, Exclude<keyof Result, 'raw' | 'isBogon'>> = {
    ip: 'ip', is_vpn: 'isVpn', is_hosting: 'isHosting', is_relay: 'isRelay', is_tor: 'isTor', is_cdn: 'isCdn',
    is_resproxy: 'isResproxy', is_dcproxy: 'isDcproxy', is_mobproxy: 'isMobproxy', is_ispproxy: 'isIspproxy',
    is_pubproxy: 'isPubproxy', is_anycast: 'isAnycast', is_carrier: 'isCarrier', is_satellite: 'isSatellite',
    is_ssh: 'isSsh', is_smtp: 'isSmtp', is_web: 'isWeb', is_dns_resolver: 'isDnsResolver',
    is_bittorrent: 'isBittorrent', is_bot: 'isBot', cap_reached: 'capReached', bot: 'bot', user_agent: 'userAgent',
    vpn: 'vpn', hosting: 'hosting', relay: 'relay', tor: 'tor', cdn: 'cdn', resproxy: 'resproxy', dcproxy: 'dcproxy',
    mobproxy: 'mobproxy', ispproxy: 'ispproxy', pubproxy: 'pubproxy', carrier: 'carrier', satellite: 'satellite',
    ssh: 'ssh', smtp: 'smtp', web: 'web', dns_resolver: 'dnsResolver', bittorrent: 'bittorrent', location: 'location',
    asn: 'asn', company: 'company', hostname: 'hostname', abuse: 'abuse',
};

export function toResult(body: WireLookupResponse): Result {
    const out: Record<string, unknown> = {};
    for (const [from, to] of Object.entries<string>(RESULT_NAMES)) {
        if (from in body && body[from as keyof LookupResponse] !== undefined) {
            out[to] = body[from as keyof LookupResponse];
        }
    }
    out['isBogon'] = body.is_bogon === true;
    out['raw'] = body;
    return out as unknown as Result;
}
