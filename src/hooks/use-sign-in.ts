'use client';

import { signIn } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';

export function useSignIn() {
    const [isSigningIn, setIsSigningIn] = useState(false);
    const isSubmittingRef = useRef(false);

    useEffect(() => {
        const handlePageShow = (event: PageTransitionEvent) => {
            if (event.persisted) {
                isSubmittingRef.current = false;
                setIsSigningIn(false);
            }
        };

        window.addEventListener('pageshow', handlePageShow);
        return () => window.removeEventListener('pageshow', handlePageShow);
    }, []);

    const handleSignIn = useCallback(async () => {
        if (isSubmittingRef.current) return;
        isSubmittingRef.current = true;
        setIsSigningIn(true);

        try {
            await signIn('keycloak');
        } catch {
            isSubmittingRef.current = false;
            setIsSigningIn(false);
        }
    }, []);

    return { isSigningIn, handleSignIn };
}
