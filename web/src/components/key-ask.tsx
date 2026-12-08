'use client';
import { useSyncExternalStore } from 'react';
import { keyAsk, subscribeKeyAsk } from '@/lib/security-key.ts';
import { Button, Dialog, Failure } from '@/system';

const none = () => null;

/** Over everything while a change waits on the key: what it is for, and what became of the browser's prompt. */
export function KeyAsk() {
  const ask = useSyncExternalStore(subscribeKeyAsk, keyAsk, none);
  if (!ask) return null;
  return (
    <Dialog
      open
      onClose={ask.cancel}
      title="Use your security key"
      subtitle={`${ask.what} needs your security key.`}
      footer={
        <>
          {ask.state === 'waiting' ? null : (
            <Button variant="mark" onClick={ask.retry}>
              Try again
            </Button>
          )}
          <Button onClick={ask.cancel}>Cancel</Button>
        </>
      }
    >
      {ask.state === 'waiting' ? (
        <p role="status">Waiting for your key. Your browser or password manager is asking for it.</p>
      ) : ask.state === 'cancelled' ? (
        <p role="status">The prompt closed before a key was used, so nothing has changed.</p>
      ) : (
        <Failure>{`Your key couldn't be used. ${ask.error}`}</Failure>
      )}
    </Dialog>
  );
}
