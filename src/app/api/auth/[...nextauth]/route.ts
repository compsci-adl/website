import { auth, handlers } from '@/auth';
import { NextRequest, NextResponse } from 'next/server';

const AUTH_CALLBACK_PREFIX = '/api/auth/callback/';
const AUTH_ERROR_PATH = '/api/auth/error';
const AUTH_PATH_PREFIX = '/api/auth/';

interface CallbackResponseSnapshot {
    status: number;
    headerEntries: [string, string][];
    setCookies: string[];
    body: ArrayBuffer;
}

const inFlightCallbacks = new Map<string, Promise<CallbackResponseSnapshot>>();

const reqWithTrustedOrigin = (req: NextRequest): NextRequest => {
    if (process.env.AUTH_TRUST_HOST !== 'true') return req;
    const proto = req.headers.get('x-forwarded-proto');
    const host = req.headers.get('x-forwarded-host');
    if (!proto || !host) {
        console.warn('Missing x-forwarded-proto or x-forwarded-host headers.');
        return req;
    }
    const envOrigin = `${proto}://${host}`;
    const { href, origin } = req.nextUrl;
    return new NextRequest(href.replace(origin, envOrigin), req);
};

const isAuthConfigurationErrorRedirect = (response: Response, origin: string): boolean => {
    if (response.status < 300 || response.status >= 400) return false;
    const location = response.headers.get('location');
    if (!location) return false;

    try {
        const redirectUrl = new URL(location, origin);
        return (
            redirectUrl.origin === origin &&
            redirectUrl.pathname === AUTH_ERROR_PATH &&
            redirectUrl.searchParams.get('error') === 'Configuration'
        );
    } catch {
        return false;
    }
};

const resolveSafeCallbackUrl = (req: NextRequest): URL => {
    const origin = req.nextUrl.origin;
    const fallbackUrl = new URL('/', origin);
    const rawCallbackUrl =
        req.cookies.get('__Secure-authjs.callback-url')?.value ??
        req.cookies.get('authjs.callback-url')?.value;
    if (!rawCallbackUrl) return fallbackUrl;

    try {
        const parsed = new URL(rawCallbackUrl, origin);
        if (parsed.origin === origin && !parsed.pathname.startsWith(AUTH_PATH_PREFIX)) {
            return parsed;
        }
    } catch {
        // Ignore malformed callback URL cookie and fall back to root
    }
    return fallbackUrl;
};

const recoverDuplicateCallback = async (
    req: NextRequest,
    response: Response
): Promise<Response> => {
    if (!isAuthConfigurationErrorRedirect(response, req.nextUrl.origin)) {
        return response;
    }
    const session = await auth();
    if (session?.user) {
        return NextResponse.redirect(resolveSafeCallbackUrl(req));
    }
    return response;
};

const snapshotResponse = async (response: Response): Promise<CallbackResponseSnapshot> => {
    const headerEntries: [string, string][] = [];
    response.headers.forEach((value, key) => {
        if (key.toLowerCase() !== 'set-cookie') {
            headerEntries.push([key, value]);
        }
    });
    const setCookies = response.headers.getSetCookie();
    const body = await response.arrayBuffer();
    return { status: response.status, headerEntries, setCookies, body };
};

const buildResponse = (snapshot: CallbackResponseSnapshot): Response => {
    const headers = new Headers();
    for (const [key, value] of snapshot.headerEntries) {
        headers.append(key, value);
    }
    for (const cookie of snapshot.setCookies) {
        headers.append('set-cookie', cookie);
    }
    const body = snapshot.body.byteLength > 0 ? snapshot.body.slice(0) : null;
    return new Response(body, { status: snapshot.status, headers });
};

export const GET = async (req: NextRequest) => {
    const trustedReq = reqWithTrustedOrigin(req);
    if (!trustedReq.nextUrl.pathname.startsWith(AUTH_CALLBACK_PREFIX)) {
        return handlers.GET(trustedReq);
    }

    const code = trustedReq.nextUrl.searchParams.get('code');
    const state = trustedReq.nextUrl.searchParams.get('state');
    if (code && state) {
        const stateCookie =
            trustedReq.cookies.get('__Secure-authjs.state')?.value ??
            trustedReq.cookies.get('authjs.state')?.value ??
            '';
        const callbackKey = `${trustedReq.nextUrl.pathname}:${state}:${code}:${stateCookie}`;
        let pending = inFlightCallbacks.get(callbackKey);
        if (!pending) {
            pending = (async () => {
                const response = await handlers.GET(trustedReq);
                const finalResponse = await recoverDuplicateCallback(trustedReq, response);
                return snapshotResponse(finalResponse);
            })().finally(() => {
                inFlightCallbacks.delete(callbackKey);
            });
            inFlightCallbacks.set(callbackKey, pending);
        }
        const snapshot = await pending;
        return buildResponse(snapshot);
    }

    const response = await handlers.GET(trustedReq);
    return recoverDuplicateCallback(trustedReq, response);
};

export const POST = (req: NextRequest) => {
    return handlers.POST(reqWithTrustedOrigin(req));
};
