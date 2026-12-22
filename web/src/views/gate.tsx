'use client';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { onKeyNeeded } from '@/lib/api/client.ts';
import { useOnline } from '@/lib/api/query.ts';
import { useSession } from '@/lib/api/reads.ts';
import { useDeviceFrame, useFrameRead } from '@/lib/frame.ts';
import { useParam } from '@/lib/params.ts';
import { useStarted } from '@/lib/started.ts';
import { startTelemetry } from '@/lib/telemetry.ts';
import { Cloud, useNow } from '@/system';
import { Boot } from '@/views/boot.tsx';
import { KeyCheckScreen } from '@/views/key-check.tsx';
import { KeySetUpScreen } from '@/views/key-set-up.tsx';
import { SignInScreen } from '@/views/sign-in.tsx';

/**
 * A page drawn for everyone (a sender's) at another page's address is the one the service worker kept, standing in
 * for a page it could not fetch: it says so until Mild answers, then loads the page that was asked for.
 */
const ADDRESSED = /^\/(sender|domain)(\/|$)/;

/**
 * `children`, given who is signed in, once someone is and has used the key they must: until then the screen for what is
 * missing, or `opening` while that is not known. `back`: where a sign-in started here returns to, if not the dashboard.
 */
export function Gate({
  addressed = false,
  back,
  opening,
  children,
}: {
  addressed?: boolean;
  back?: string;
  opening: ReactNode;
  children: (signedInAs: string | null) => ReactNode;
}) {
  useDeviceFrame();
  const [signin] = useParam('signin');
  const session = useSession();
  const online = useOnline();
  const known = useFrameRead() ? session.data : null;
  // The router's path, not the address bar's, which Next.js moves only once the page it goes to is drawn.
  const path = usePathname();
  const standIn = useStarted() && addressed && !ADDRESSED.test(path);
  const telemetry = known?.telemetry ?? null;
  // Not before the session is known: no telemetry then would stop the page load's trace being carried.
  useEffect(() => void (known && startTelemetry(telemetry)), [known, telemetry]);
  const answered = known !== null;
  useEffect(() => {
    if (standIn && answered) window.location.reload();
  }, [standIn, answered]);
  const nobody = known?.required === true && known.email === null;
  const reloadSession = session.reload;
  useEffect(() => onKeyNeeded(reloadSession), [reloadSession]);
  const now = useNow();
  const keyDue = known !== null && known.keys && (known.keyUntil === null || (now !== null && known.keyUntil <= now));
  // Until the device's kept frame is read and it or Mild has said who is signed in: only the opening, so a sign-in screen is not drawn
  // over a dashboard, nor one over the other. Not set up, or not answering, it says so.
  if (!known || standIn)
    return session.missing || session.error || !online ? <Boot missing={session.missing} error={session.error} online={online} /> : opening;
  if (nobody)
    return (
      <Cloud value={known.cloud}>
        <SignInScreen session={known} error={signin || null} back={back} />
      </Cloud>
    );
  if (known.keyMissing || (keyDue && !known.keyHere))
    return (
      <Cloud value={known.cloud}>
        <KeySetUpScreen elsewhere={!known.keyMissing} onAdded={reloadSession} />
      </Cloud>
    );
  if (keyDue)
    return (
      <Cloud value={known.cloud}>
        <KeyCheckScreen onChecked={reloadSession} />
      </Cloud>
    );
  return <Cloud value={known.cloud}>{children(known.email)}</Cloud>;
}
