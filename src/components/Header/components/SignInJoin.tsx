'use client';

import { useSignIn } from '@/hooks/use-sign-in';
import Link from 'next/link';
import Button from '../../Button';

export function SignInJoin() {
    const { isSigningIn, handleSignIn } = useSignIn();

    return (
        <>
            <Button colour="orange" onClick={handleSignIn} loading={isSigningIn}>
                Sign In
            </Button>
            <Button colour="purple" href="/join">
                Join Us
            </Button>
        </>
    );
}

export function SignInJoinMobile({
    className,
    onClick,
}: {
    className: string;
    onClick?: () => void;
}) {
    const { isSigningIn, handleSignIn } = useSignIn();

    return (
        <>
            <button onClick={handleSignIn} disabled={isSigningIn} className={className}>
                Sign In
            </button>
            <Link onClick={onClick} className={className} href="/join">
                Join Us
            </Link>
        </>
    );
}
