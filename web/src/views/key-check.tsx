'use client';
import { useState } from 'react';
import { checkKey, keysWork } from '@/lib/security-key.ts';
import { signOut } from '@/lib/sign-out.ts';
import { Button, Entry, Failure } from '@/system';

/** The day's security key check, over everything else, until it is done. */
export function KeyCheckScreen({ onChecked }: { onChecked: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = () => {
    setBusy(true);
    setError(null);
    checkKey().then(
      (checked) => {
        setBusy(false);
        if (checked) onChecked();
      },
      (failure: unknown) => {
        setBusy(false);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };
  return (
    <Entry>
      <p className="statement">Use your security key.</p>
      <p className="text-muted-foreground">Mild asks for it once a day.</p>
      {keysWork() ? null : <p className="text-muted-foreground">This browser can't use security keys. Open Mild in one that can.</p>}
      <Failure>{error}</Failure>
      <div className="flex flex-wrap gap-3">
        <Button variant="mark" size="lg" onClick={check} disabled={busy || !keysWork()}>
          Use security key
        </Button>
        <Button size="lg" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </Entry>
  );
}
