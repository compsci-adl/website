import { NextRequest } from 'next/server';
import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach, mock } from 'node:test';

let getHandlerImpl: (req: NextRequest) => Promise<Response> = async () =>
    new Response('ok', { status: 200 });
let postHandlerImpl: (req: NextRequest) => Promise<Response> = async () =>
    new Response('ok', { status: 200 });
let authImpl: () => Promise<{ user?: { id?: string } } | null> = async () => null;

const handlersGetMock = mock.fn((req: NextRequest) => getHandlerImpl(req));
const handlersPostMock = mock.fn((req: NextRequest) => postHandlerImpl(req));
const authMock = mock.fn(() => authImpl());

mock.module('@/auth', {
    exports: {
        handlers: {
            GET: handlersGetMock,
            POST: handlersPostMock,
        },
        auth: authMock,
    },
});

const { GET, POST } = await import('@/app/api/auth/[...nextauth]/route');

describe('NextAuth Route Handler', () => {
    const originalTrustHost = process.env.AUTH_TRUST_HOST;

    beforeEach(() => {
        delete process.env.AUTH_TRUST_HOST;
        handlersGetMock.mock.resetCalls();
        handlersPostMock.mock.resetCalls();
        authMock.mock.resetCalls();
        getHandlerImpl = async () => new Response('ok', { status: 200 });
        postHandlerImpl = async () => new Response('ok', { status: 200 });
        authImpl = async () => null;
    });

    afterEach(() => {
        if (originalTrustHost === undefined) {
            delete process.env.AUTH_TRUST_HOST;
        } else {
            process.env.AUTH_TRUST_HOST = originalTrustHost;
        }
    });

    it('passes non-callback GET and POST requests through with trusted origin when configured', async () => {
        const directReq = new NextRequest('http://localhost:3000/api/auth/session');
        const directRes = await GET(directReq);
        assert.strictEqual(directRes.status, 200);
        assert.strictEqual(
            handlersGetMock.mock.calls[0].arguments[0].url,
            'http://localhost:3000/api/auth/session'
        );

        process.env.AUTH_TRUST_HOST = 'true';
        const trustedReq = new NextRequest('http://localhost:3000/api/auth/signin/keycloak', {
            method: 'POST',
            headers: {
                'x-forwarded-proto': 'https',
                'x-forwarded-host': 'csclub.org.au',
            },
        });
        await POST(trustedReq);
        assert.strictEqual(
            handlersPostMock.mock.calls[0].arguments[0].url,
            'https://csclub.org.au/api/auth/signin/keycloak'
        );

        // Missing forwarded headers warns and falls back to original request
        const warnMock = mock.method(console, 'warn', () => {});
        const missingHeaderReq = new NextRequest('http://localhost:3000/api/auth/session');
        await GET(missingHeaderReq);
        assert.strictEqual(warnMock.mock.callCount(), 1);
        assert.strictEqual(
            handlersGetMock.mock.calls[1].arguments[0].url,
            'http://localhost:3000/api/auth/session'
        );
        warnMock.mock.restore();
    });

    it('deduplicates concurrent identical OAuth callbacks and replays redirect and Set-Cookie headers', async () => {
        let resolveCallback!: (response: Response) => void;
        getHandlerImpl = () =>
            new Promise<Response>((resolve) => {
                resolveCallback = resolve;
            });

        const makeReq = () =>
            new NextRequest(
                'http://localhost:3000/api/auth/callback/keycloak?state=state-1&code=code-1',
                {
                    headers: {
                        cookie: 'authjs.state=sealed-state-1',
                    },
                }
            );

        const req1 = makeReq();
        const req2 = makeReq();

        const p1 = GET(req1);
        const p2 = GET(req2);

        const headers = new Headers({
            location: 'http://localhost:3000/settings',
            'x-custom': 'value',
        });
        headers.append('set-cookie', 'authjs.session-token=jwt-token; Path=/; HttpOnly');
        headers.append('set-cookie', 'authjs.state=; Path=/; Max-Age=0');

        resolveCallback(new Response(null, { status: 302, headers }));

        const [res1, res2] = await Promise.all([p1, p2]);

        assert.strictEqual(handlersGetMock.mock.callCount(), 1);
        assert.strictEqual(res1.status, 302);
        assert.strictEqual(res2.status, 302);
        assert.strictEqual(res1.headers.get('location'), 'http://localhost:3000/settings');
        assert.strictEqual(res2.headers.get('location'), 'http://localhost:3000/settings');
        assert.deepEqual(res1.headers.getSetCookie(), [
            'authjs.session-token=jwt-token; Path=/; HttpOnly',
            'authjs.state=; Path=/; Max-Age=0',
        ]);
        assert.deepEqual(res2.headers.getSetCookie(), [
            'authjs.session-token=jwt-token; Path=/; HttpOnly',
            'authjs.state=; Path=/; Max-Age=0',
        ]);

        // After in-flight callback settles, map entry is cleaned up and subsequent requests run fresh
        getHandlerImpl = async () => new Response('body-content', { status: 200 });
        const secureReq = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-2&code=code-2',
            {
                headers: {
                    cookie: '__Secure-authjs.state=sealed-state-2',
                },
            }
        );
        const res3 = await GET(secureReq);
        assert.strictEqual(handlersGetMock.mock.callCount(), 2);
        assert.strictEqual(res3.status, 200);
        assert.strictEqual(await res3.text(), 'body-content');
    });

    it('redirects duplicate Configuration error callbacks to safe callbackUrl when already signed in', async () => {
        getHandlerImpl = async () =>
            Response.redirect('http://localhost:3000/api/auth/error?error=Configuration', 302);
        authImpl = async () => ({ user: { id: 'user-123' } });

        // Uses __Secure-authjs.callback-url when present and same-origin
        const secureCallbackReq = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-1&code=code-2',
            {
                headers: {
                    cookie: '__Secure-authjs.callback-url=http://localhost:3000/join',
                },
            }
        );
        const res1 = await GET(secureCallbackReq);
        assert.strictEqual(res1.status, 307);
        assert.strictEqual(res1.headers.get('location'), 'http://localhost:3000/join');

        // Uses authjs.callback-url relative path when __Secure cookie is absent
        const relativeCallbackReq = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-1',
            {
                headers: {
                    cookie: 'authjs.callback-url=/settings',
                },
            }
        );
        const res2 = await GET(relativeCallbackReq);
        assert.strictEqual(res2.headers.get('location'), 'http://localhost:3000/settings');

        // Falls back to / when callback-url cookie is absent
        const noCookieReq = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-1'
        );
        const res3 = await GET(noCookieReq);
        assert.strictEqual(res3.headers.get('location'), 'http://localhost:3000/');

        // Rejects cross-origin callback-url cookies (prevents open redirect)
        const crossOriginReq = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-1',
            {
                headers: {
                    cookie: 'authjs.callback-url=https://evil.example.com/phish',
                },
            }
        );
        const res4 = await GET(crossOriginReq);
        assert.strictEqual(res4.headers.get('location'), 'http://localhost:3000/');

        // Rejects /api/auth/* callback-url cookies (prevents redirect loops)
        const authPathReq = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-1',
            {
                headers: {
                    cookie: 'authjs.callback-url=/api/auth/error?error=Configuration',
                },
            }
        );
        const res5 = await GET(authPathReq);
        assert.strictEqual(res5.headers.get('location'), 'http://localhost:3000/');

        // Falls back to / when callback-url cookie is malformed
        const malformedCookieReq = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-1',
            {
                headers: {
                    cookie: 'authjs.callback-url=http://[invalid',
                },
            }
        );
        const res6 = await GET(malformedCookieReq);
        assert.strictEqual(res6.headers.get('location'), 'http://localhost:3000/');
    });

    it('preserves Configuration error redirect when user is not signed in', async () => {
        getHandlerImpl = async () =>
            Response.redirect('http://localhost:3000/api/auth/error?error=Configuration', 302);
        authImpl = async () => null;

        const req = new NextRequest(
            'http://localhost:3000/api/auth/callback/keycloak?state=state-1&code=code-1'
        );
        const res = await GET(req);
        assert.strictEqual(res.status, 302);
        assert.strictEqual(
            res.headers.get('location'),
            'http://localhost:3000/api/auth/error?error=Configuration'
        );
    });

    it('preserves non-Configuration callback responses unchanged', async () => {
        authImpl = async () => ({ user: { id: 'user-123' } });

        // Non-redirect status
        getHandlerImpl = async () => new Response('Bad Request', { status: 400 });
        const nonRedirectRes = await GET(
            new NextRequest('http://localhost:3000/api/auth/callback/keycloak')
        );
        assert.strictEqual(nonRedirectRes.status, 400);
        assert.strictEqual(authMock.mock.callCount(), 0);

        // Redirect without location header
        getHandlerImpl = async () => new Response(null, { status: 302 });
        const noLocationRes = await GET(
            new NextRequest('http://localhost:3000/api/auth/callback/keycloak')
        );
        assert.strictEqual(noLocationRes.status, 302);
        assert.strictEqual(authMock.mock.callCount(), 0);

        // Redirect with AccessDenied error
        getHandlerImpl = async () =>
            Response.redirect('http://localhost:3000/api/auth/error?error=AccessDenied', 302);
        const accessDeniedRes = await GET(
            new NextRequest('http://localhost:3000/api/auth/callback/keycloak')
        );
        assert.strictEqual(
            accessDeniedRes.headers.get('location'),
            'http://localhost:3000/api/auth/error?error=AccessDenied'
        );
        assert.strictEqual(authMock.mock.callCount(), 0);

        // Redirect with malformed location header
        getHandlerImpl = async () =>
            new Response(null, { status: 302, headers: { location: 'http://[invalid' } });
        const invalidLocRes = await GET(
            new NextRequest('http://localhost:3000/api/auth/callback/keycloak')
        );
        assert.strictEqual(invalidLocRes.headers.get('location'), 'http://[invalid');
        assert.strictEqual(authMock.mock.callCount(), 0);
    });
});
