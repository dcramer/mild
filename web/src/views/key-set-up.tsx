'use client';
import { useState } from 'react';
import { useSecurityKeys } from '@/lib/api/reads.ts';
import { addKey, keysWork } from '@/lib/security-key.ts';
import { signOut } from '@/lib/sign-out.ts';
import { Button, Entry, Failure } from '@/system';

/**
 * A Mild on the internet wants a key from everyone, before anything else; and someone whose keys were all added at
 * another of its addresses adds one here, since a key answers only where it was added. Straight after signing in with Google it is
 * added here; later, Google first, so a stolen session cannot add its own.
 */
export function KeySetUpScreen({ elsewhere, onAdded }: { elsewhere: boolean; onAdded: () => void }) {
  const { data } = useSecurityKeys();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The Google sign-in that lets a first key be added has gone stale.
  const google = data?.mayAddFirst === false;
  const add = () => {
    setBusy(true);
    setError(null);
    addKey().then(
      (added) => {
        setBusy(false);
        if (added) onAdded();
      },
      (failure: unknown) => {
        setBusy(false);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };
  return (
    <Entry>
      <p className="statement">{elsewhere ? 'Add a security key for this address.' : 'Add a security key.'}</p>
      <p className="text-muted-foreground">
        {elsewhere
          ? 'Your keys were added at another address, and a key works only where it was added.'
          : 'This Mild is on the internet, so it asks for a passkey or security key as well as Google: once a day, and again before anything that could send your mail elsewhere.'}
      </p>
      {keysWork() ? null : <p className="text-muted-foreground">This browser can't use security keys. Open Mild in one that can.</p>}
      <Failure>{error}</Failure>
      <div className="flex flex-wrap gap-3">
        <Button variant="mark" size="lg" {...(google ? { href: '/auth/login?for=key' } : { onClick: add, disabled: busy || !data || !keysWork() })}>
          {google ? 'Sign in with Google again' : 'Add security key'}
        </Button>
        <Button size="lg" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </Entry>
  );
}
