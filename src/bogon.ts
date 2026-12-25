import { BOGON_V4, BOGON_V6 } from './bogons.gen.js';
import type { LookupResponse, Result } from './types.js';

/**
 * Whether an address is a bogon: private, loopback, link-local, documentation,
 * multicast or otherwise not routable on the public internet, including the
 * IPv6 equivalents and the 6to4 and Teredo ranges that wrap them.
 *
 * These can never be VPN or proxy infrastructure, so the client answers them
 * itself and they never cost a request. An IPv6 address with a zone
 * (`fe80::1%eth0`) is judged without it, and an IPv4-mapped address
 * (`::ffff:8.8.8.8`) as the IPv4 address it carries.
 */
export function isBogon(ip: string): boolean {
    // A caller without types can pass anything, and what is no string is no address.
    if (typeof ip !== 'string') {
        return false;
    }
    const addr = unmapped(unzoned(ip));
    if (addr.includes(':')) {
        const a = v6ToInt(addr);
        return a === null ? false : v6().some((r) => (a & r.mask) === r.net);
    }
    const a = v4ToInt(addr);
    return a === null ? false : v4().some((r) => (a & r.mask) >>> 0 === r.net);
}

/**
 * Whether a string is an IPv4 or an IPv6 address, as `isBogon` reads one: an IPv6 address may carry a
 * zone.
 */
export function isAddress(ip: string): boolean {
    const addr = unzoned(ip);
    return addr.includes(':') ? v6ToInt(addr) !== null : v4ToInt(addr) !== null;
}

/**
 * An IPv6 address without its zone, which names an interface of the machine that wrote it and is no
 * part of the address, and any other string as given. For judging alone: what is sent, cached and
 * answered keeps the zone. Done on the text, so nothing resolves the interface.
 */
function unzoned(ip: string): string {
    const at = ip.indexOf('%');
    return at !== -1 && at < ip.length - 1 && ip.slice(0, at).includes(':') ? ip.slice(0, at) : ip;
}

/**
 * The IPv4 address an IPv4-mapped IPv6 address carries, dotted, and any other
 * string as given. A server listening on `::` sees every IPv4 visitor in the
 * mapped form, which is inside `::ffff:0:0/96` and so read whole would answer
 * every one of them as a bogon, with no request made.
 */
export function unmapped(ip: string): string {
    if (!ip.includes(':')) {
        return ip;
    }
    const a = v6ToInt(ip);
    if (a === null || a >> 32n !== 0xffffn) {
        return ip;
    }
    const n = Number(a & 0xffffffffn);
    return [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join('.');
}

/**
 * The text an address is sent and cached as, so every spelling of one address is one cache entry and
 * one request: {@link unmapped}, and then a valid IPv6 address in its canonical text (RFC 5952:
 * lowercase, no leading zeros, the first longest run of zero groups as `::`). A bogon keeps the text
 * `unmapped` gives it, which is what its answer carries, and a string that is no address is left as
 * given.
 */
export function wireAddress(ip: string): string {
    const addr = unmapped(ip);
    return isBogon(addr) ? addr : canonical(addr);
}

/**
 * A valid IPv6 address in RFC 5952 text, and any other string as given. The URL parser writes that
 * form, and refuses what is not an address, which the lenient `v6ToInt` would not.
 */
export function canonical(ip: string): string {
    if (!ip.includes(':') || !/^[0-9a-fA-F:.]+$/.test(ip)) {
        return ip;
    }
    try {
        return new URL(`http://[${ip}]`).hostname.slice(1, -1);
    } catch {
        return ip;
    }
}

/**
 * The answer a bogon gets, in the full shape the API serves at its widest plan:
 * every flag present and false, every detail object present and empty, `web` an
 * empty list, `hostname` an empty string, and `location`, `asn`, `company` and
 * `abuse` with every key empty or zero, as the API answers a bogon.
 *
 * `isBogon` is true, as the API answers reserved space. Note this is deliberately the WIDEST shape regardless of your
 * plan, so do not infer which fields your plan includes from a bogon answer.
 */
export function bogonResult(ip: string): Result {
    return {
        ip: ip,
        isBogon: true,
        isVpn: false,
        isHosting: false,
        isRelay: false,
        isTor: false,
        isCdn: false,
        isResproxy: false,
        isDcproxy: false,
        isMobproxy: false,
        isIspproxy: false,
        isPubproxy: false,
        isAnycast: false,
        isCarrier: false,
        isSatellite: false,
        isSsh: false,
        isSmtp: false,
        isWeb: false,
        isDnsResolver: false,
        isBittorrent: false,
        isBot: false,
        vpn: {},
        hosting: {},
        relay: {},
        tor: {},
        cdn: {},
        resproxy: {},
        dcproxy: {},
        mobproxy: {},
        ispproxy: {},
        pubproxy: {},
        carrier: {},
        satellite: {},
        ssh: {},
        smtp: {},
        web: [],
        dnsResolver: {},
        bittorrent: {},
        bot: {},
        location: {
            continent: '',
            continent_name: '',
            country: '',
            country_name: '',
            timezone: '',
            currency_code: '',
            currency_name: '',
            currency_symbol: '',
            flag_emoji: '',
            flag_unicode: '',
            region: '',
            region_code: '',
            city: '',
            postal_code: '',
            latitude: 0,
            longitude: 0,
            accuracy_radius: 0,
            geoname_id: '',
            dma_code: '',
            last_changed: '',
        },
        asn: { asn: 0, name: '', domain: '', type: '', prefix: '', country: '', rpki_status: '' },
        company: { name: '', domain: '', type: '', country: '' },
        hostname: '',
        abuse: {
            email: '',
            name: '',
            phone: '',
            address: '',
            country: '',
            network: '',
            validated: false,
            unvalidated_since: '',
        },
        raw: {} as LookupResponse,
    };
}

// Parsed once on first use rather than at import: a consumer that never looks
// up an address should not pay for the table, and module-scope work is what
// makes a library expensive to import.
let v4Cache: { net: number, mask: number }[] | null = null;
let v6Cache: { net: bigint, mask: bigint }[] | null = null;

function v4() {
    if (!v4Cache) {
        v4Cache = BOGON_V4.map((c) => {
            const [net, bits] = c.split('/');
            const mask = bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0;
            return { net: ((v4ToInt(net) as number) & mask) >>> 0, mask: mask };
        });
    }
    return v4Cache;
}

function v6() {
    if (!v6Cache) {
        v6Cache = BOGON_V6.map((c) => {
            const [net, bits] = c.split('/');
            const mask = bits === '0' ? 0n : (~0n << BigInt(128 - Number(bits))) & MAX128;
            return { net: (v6ToInt(net) as bigint) & mask, mask: mask };
        });
    }
    return v6Cache;
}

const MAX128 = (1n << 128n) - 1n;

function v4ToInt(ip: string): number | null {
    const p = ip.split('.');
    if (p.length !== 4) {
        return null;
    }
    let n = 0;
    for (const part of p) {
        // By pattern, not `Number`, which also reads hex, an exponent and blanks around digits.
        if (!OCTET.test(part) || Number(part) > 255) {
            return null;
        }
        n = ((n << 8) | Number(part)) >>> 0;
    }
    return n;
}

// Decimal with no leading zero, which some systems read as octal.
const OCTET = /^(?:0|[1-9][0-9]{0,2})$/;

// The longest text an IPv6 address takes: six groups of four and a dotted tail.
const MAX_V6_TEXT = 45;

// Handles the `::` run and a trailing IPv4 literal (::ffff:1.2.3.4), which
// several of the canonical ranges use.
function v6ToInt(ip: string): bigint | null {
    // The tail pattern below costs time quadratic in the length, and a caller may pass thousands of characters.
    if (ip.length > MAX_V6_TEXT) {
        return null;
    }
    let a = ip;
    const v4Tail = a.match(/(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Tail) {
        const n = v4ToInt(v4Tail[1]);
        if (n === null) {
            return null;
        }
        const hi = (n >>> 16).toString(16).padStart(4, '0');
        const lo = (n & 0xffff).toString(16).padStart(4, '0');
        a = `${a.slice(0, v4Tail.index)}${hi}:${lo}`;
    }
    const dbl = a.indexOf('::');
    let groups: string[];
    if (dbl === -1) {
        groups = a.split(':');
        if (groups.length !== 8) {
            return null;
        }
    } else {
        // An empty group is read only as the `::` itself, so a colon left over at either end, or a
        // second `::`, leaves an empty group that fails below. The `::` stands for one group or more.
        const head = groupsOf(a.slice(0, dbl));
        const tail = groupsOf(a.slice(dbl + 2));
        const fill = 8 - head.length - tail.length;
        if (fill < 1) {
            return null;
        }
        groups = [...head, ...Array(fill).fill('0'), ...tail];
    }
    let n = 0n;
    for (const g of groups) {
        if (!/^[0-9a-fA-F]{1,4}$/.test(g)) {
            return null;
        }
        n = (n << 16n) | BigInt(parseInt(g, 16));
    }
    return n;
}

function groupsOf(text: string): string[] {
    return text === '' ? [] : text.split(':');
}
