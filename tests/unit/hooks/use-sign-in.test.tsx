import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import assert from 'node:assert/strict';
import { describe, it, afterEach, beforeEach, mock } from 'node:test';
import React from 'react';

type SignInReturn = void;
let signInImpl: (provider?: string) => Promise<SignInReturn> = async () => undefined;
const signInMock = mock.fn((provider?: string) => signInImpl(provider));

mock.module('next-auth/react', {
    exports: {
        signIn: signInMock,
    },
});

const { useSignIn } = await import('@/hooks/use-sign-in');

function TestSignInButton() {
    const { isSigningIn, handleSignIn } = useSignIn();
    return (
        <div>
            <button onClick={handleSignIn} disabled={isSigningIn}>
                Sign In
            </button>
            <button onClick={handleSignIn} data-testid="raw-trigger">
                Raw Trigger
            </button>
        </div>
    );
}

describe('useSignIn hook', () => {
    beforeEach(() => {
        signInMock.mock.resetCalls();
        signInImpl = async () => undefined;
    });

    afterEach(() => {
        cleanup();
    });

    it('invokes signIn once and keeps button disabled during redirect', async () => {
        let resolveSignIn!: (value: SignInReturn) => void;
        signInImpl = () =>
            new Promise<SignInReturn>((resolve) => {
                resolveSignIn = resolve;
            });

        render(<TestSignInButton />);
        const button = screen.getByRole('button', { name: 'Sign In' }) as HTMLButtonElement;
        assert.strictEqual(button.disabled, false);

        fireEvent.click(button);
        assert.strictEqual(button.disabled, true);
        assert.strictEqual(signInMock.mock.callCount(), 1);
        assert.strictEqual(signInMock.mock.calls[0].arguments[0], 'keycloak');

        resolveSignIn(undefined);
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Remains disabled after redirect starts so clicks during navigation do not re-submit
        assert.strictEqual(button.disabled, true);
    });

    it('guards against rapid double-submit even before disabled state updates', async () => {
        signInImpl = () => new Promise<SignInReturn>(() => {});

        render(<TestSignInButton />);
        const rawTrigger = screen.getByTestId('raw-trigger');

        fireEvent.click(rawTrigger);
        fireEvent.click(rawTrigger);
        fireEvent.click(rawTrigger);

        assert.strictEqual(signInMock.mock.callCount(), 1);
    });

    it('resets submitting state when signIn throws so the user can retry', async () => {
        signInImpl = async () => {
            throw new Error('Network failure');
        };

        render(<TestSignInButton />);
        const button = screen.getByRole('button', { name: 'Sign In' }) as HTMLButtonElement;

        fireEvent.click(button);
        await waitFor(() => {
            assert.strictEqual(button.disabled, false);
        });

        signInImpl = async () => undefined;
        fireEvent.click(button);
        assert.strictEqual(signInMock.mock.callCount(), 2);
        assert.strictEqual(button.disabled, true);
    });

    it('resets submitting state on persisted pageshow (bfcache back navigation) only', async () => {
        signInImpl = async () => undefined;

        render(<TestSignInButton />);
        const button = screen.getByRole('button', { name: 'Sign In' }) as HTMLButtonElement;

        fireEvent.click(button);
        assert.strictEqual(button.disabled, true);

        const nonPersistedEvent = new window.Event('pageshow') as PageTransitionEvent;
        Object.defineProperty(nonPersistedEvent, 'persisted', { value: false });
        window.dispatchEvent(nonPersistedEvent);
        assert.strictEqual(button.disabled, true);

        const persistedEvent = new window.Event('pageshow') as PageTransitionEvent;
        Object.defineProperty(persistedEvent, 'persisted', { value: true });
        window.dispatchEvent(persistedEvent);

        await waitFor(() => {
            assert.strictEqual(button.disabled, false);
        });
    });
});
