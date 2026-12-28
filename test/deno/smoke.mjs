// Loads dist in Deno and makes each call the library sends a request for, against a local origin:
// `pnpm run build`, then `deno test --no-check --no-lock --node-modules-dir=manual --allow-net test/deno/smoke.mjs`.

import assert from 'node:assert/strict';

import { VPNDetection } from '../../dist/index.js';

const ANSWERS = {
    'GET /8.8.8.8': { ip: '8.8.8.8', is_vpn: true },
    'GET /myip': { ip: '1.1.1.1', is_vpn: false },
    'GET /api/v1/entitlement': {
        org_id: 'org_1',
        apikey: { id: 'key_1', allowed_cidrs: [] },
        plan: { key: 'free', name: 'Free', tier: 'free' },
        usage: { requests: 1, quota: 2, window_start: '2026-01-01T00:00:00Z', window_end: '2026-02-01T00:00:00Z' },
    },
    'POST /batch': { results: { '9.9.9.9': { ip: '9.9.9.9', is_vpn: false } }, errors: {} },
    'GET /.well-known/oauth-authorization-server': {
        issuer: 'i', authorization_endpoint: 'a', token_endpoint: 't',
    },
    'POST /oauth/token': { access_token: 'mo_at', token_type: 'Bearer', expires_in: 3600 },
    'POST /oauth/revoke': {},
};

Deno.test('every call reaches the origin and reads its answer', async () => {
    const seen = [];
    const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (request) => {
        await request.body?.cancel();
        const call = `${request.method} ${new URL(request.url).pathname}`;
        seen.push(call);
        return Response.json(ANSWERS[call] ?? { error: 'not found' }, { status: call in ANSWERS ? 200 : 404 });
    });
    try {
        const client = new VPNDetection({
            baseUrl: `http://127.0.0.1:${server.addr.port}`, apiKey: 'key', retries: 0,
        });
        assert.equal((await client.lookup('8.8.8.8')).isVpn, true);
        assert.equal((await client.lookup('8.8.8.8', { userAgent: 'a b' })).isVpn, true);
        assert.equal((await client.myIp()).ip, '1.1.1.1');
        assert.equal((await client.myEntitlement()).org_id, 'org_1');
        assert.equal((await client.lookupBatch(['9.9.9.9'])).get('9.9.9.9').isVpn, false);
        assert.equal((await client.oauth.metadata()).issuer, 'i');
        const { verifier } = await client.oauth.createPkce();
        const tokens = await client.oauth.exchangeAuthorizationCode('c', 'code', verifier, 'https://app.example/cb');
        assert.equal(tokens.access_token, 'mo_at');
        assert.equal((await client.oauth.exchangeRefreshToken('c', 'mo_rt')).access_token, 'mo_at');
        await client.oauth.revoke('c', 'mo_rt');
        assert.deepEqual(seen, [
            'GET /8.8.8.8', 'GET /8.8.8.8', 'GET /myip', 'GET /api/v1/entitlement', 'POST /batch',
            'GET /.well-known/oauth-authorization-server', 'POST /oauth/token', 'POST /oauth/token',
            'POST /oauth/revoke',
        ]);
    } finally {
        await server.shutdown();
    }
});

// Deno's Request takes a login in a URL and sends it as Basic auth, which the API would read in place of
// the key. `headers.get` joins the values when a request carries two.
Deno.test('with an API key, a login in the base URL is not sent beside it', async () => {
    const seen = [];
    const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, (request) => {
        seen.push(request.headers.get('authorization'));
        return Response.json({ ip: '8.8.8.8', is_vpn: true });
    });
    try {
        const baseUrl = `http://user:pass@127.0.0.1:${server.addr.port}`;
        await new VPNDetection({ baseUrl: baseUrl, apiKey: 'key', retries: 0 }).lookup('8.8.8.8');
        await new VPNDetection({ baseUrl: baseUrl, retries: 0 }).lookup('8.8.8.8');
        assert.deepEqual(seen, ['Bearer key', `Basic ${btoa('user:pass')}`]);
    } finally {
        await server.shutdown();
    }
});
