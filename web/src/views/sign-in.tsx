'use client';
import { ArrowRightIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Session } from '@/lib/api/endpoints.ts';
import { Button, Code, Copyable, Entry, Note, Rope, Splash } from '@/system';
import { useStarted } from '@/lib/started.ts';

/** The only thing an unsigned-in visitor sees. Signing in with Google also connects that Gmail account to sift. `back`: where it returns to, if not the dashboard. */
export function SignInScreen({ session, error, back }: { session: Session; error: string | null; back?: string | undefined }) {
  const failed = error ? (
    <Note tone="failure" title="Not signed in">
      <p>{error}</p>
    </Note>
  ) : null;
  if (session.canSignIn)
    return (
      <Splash title="Your inbox, without the pesky salespeople." art={<Rope queue={6} />}>
        <p className="max-w-[36rem] text-muted-foreground">Mild labels each message and archives the kinds you don't want.</p>
        {failed}
        <div>
          <Button variant="mark" size="lg" href={back ? `/auth/login?to=${encodeURIComponent(back)}` : '/auth/login'} className="w-full sm:w-auto">
            Sign in with Google
          </Button>
          <p className="mt-3 text-sm text-muted-foreground">It never deletes.</p>
        </div>
      </Splash>
    );
  return (
    <Entry>
      {failed}
      <Blocked session={session} />
    </Entry>
  );
}

/** Why sign-in cannot start here, and the one thing that fixes it. */
function Blocked({ session }: { session: Session }) {
  const port = (useStarted() && window.location.port) || '8787';
  if (session.reason === 'address') {
    return (
      <>
        <p className="statement">Google won't sign you in at this address.</p>
        <p className="text-muted-foreground">It only returns to localhost or to HTTPS. Open Mild at one of these instead:</p>
        <div className="flex flex-col gap-2">
          {session.addresses.map((address) => (
            <Button key={address} href={address} className="justify-between font-mono text-sm font-medium">
              {address.replace(/^https?:\/\//, '')}
              <ArrowRightIcon aria-hidden />
            </Button>
          ))}
        </div>
        {session.addresses.some((a) => a.startsWith('https://')) ? (
          <Step>
            <p>The HTTPS address needs this run once, on the machine running Mild:</p>
            <Copyable value={`sudo tailscale serve --bg ${port}`} label="command" />
          </Step>
        ) : null}
      </>
    );
  }
  return (
    <>
      <p className="statement">No Google client yet.</p>
      <p className="text-muted-foreground">
        Mild signs you in through a Google client you own. Create one with <Code>mild init</Code>, on the machine running Mild:
      </p>
      <Copyable value="mild init" label="command" />
    </>
  );
}

function Step({ children }: { children: ReactNode }) {
  return <div className="mt-2 flex flex-col gap-2 text-sm text-muted-foreground">{children}</div>;
}
