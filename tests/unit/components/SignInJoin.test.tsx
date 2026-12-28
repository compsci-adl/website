import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import assert from 'node:assert/strict';
import { describe, it, afterEach, beforeEach, mock } from 'node:test';
import React from 'react';

const signInMock = mock.fn(async () => undefined);

mock.module('next-auth/react', {
    exports: {
        signIn: signInMock,
    },
});

mock.module('next/link', {
    exports: {
        default: ({
            href,
            onClick,
            className,
            children,
        }: {
            href: string;
            onClick?: () => void;
            className?: string;
            children: React.ReactNode;
        }) => (
            <a href={href} onClick={onClick} className={className}>
                {children}
            </a>
        ),
    },
});

const { SignInJoin, SignInJoinMobile } = await import('@/components/Header/components/SignInJoin');

describe('SignInJoin Components', () => {
    beforeEach(() => {
        signInMock.mock.resetCalls();
    });

    afterEach(() => {
        cleanup();
    });

    it('disables desktop Sign In button on click and prevents double signIn', () => {
        render(<SignInJoin />);

        const signInButton = screen.getByRole('button', { name: 'Sign In' }) as HTMLButtonElement;
        const joinLink = screen.getByRole('link', { name: 'Join Us' });

        assert.strictEqual(joinLink.getAttribute('href'), '/join');
        assert.strictEqual(signInButton.disabled, false);

        fireEvent.click(signInButton);
        fireEvent.click(signInButton);

        assert.strictEqual(signInButton.disabled, true);
        assert.strictEqual(signInMock.mock.callCount(), 1);
    });

    it('disables mobile Sign In button on click and forwards Join Us onClick', () => {
        let joinClicked = false;
        render(
            <SignInJoinMobile
                className="mobile-link"
                onClick={() => {
                    joinClicked = true;
                }}
            />
        );

        const signInButton = screen.getByRole('button', { name: 'Sign In' }) as HTMLButtonElement;
        const joinLink = screen.getByRole('link', { name: 'Join Us' });

        assert.strictEqual(signInButton.disabled, false);
        fireEvent.click(signInButton);
        fireEvent.click(signInButton);

        assert.strictEqual(signInButton.disabled, true);
        assert.strictEqual(signInMock.mock.callCount(), 1);

        fireEvent.click(joinLink);
        assert.strictEqual(joinClicked, true);
    });
});
