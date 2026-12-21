'use client';
import { useIsFetching } from '@tanstack/react-query';
import {
  ActivityIcon,
  ArchiveIcon,
  ContactRoundIcon,
  FileIcon,
  InboxIcon,
  ListChecksIcon,
  SendIcon,
  ShieldAlertIcon,
  TagIcon,
  WorkflowIcon,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { Activity, type ComponentProps, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SetUp } from '@/views/set-up.tsx';
import { MildStatus, UsageDetail, useCheckOnOpen, useFreshness } from '@/components/status.tsx';
import type { ManageState } from '@/lib/api/endpoints.ts';
import { useOnline } from '@/lib/api/query.ts';
import { useKeptPlace } from '@/lib/place.ts';
import { signOut } from '@/lib/sign-out.ts';
import { keepStart, startsOnInbox } from '@/lib/opens-on.ts';
import { ComposeContext, closeComposer, openComposer } from '@/lib/compose.ts';
import { Mailbox } from '@/lib/narrowed.ts';
import { chooseMailbox, useChosenMailbox } from '@/lib/mailbox.ts';
import { type MessageRef, OpenMessagesContext } from '@/lib/open-messages.ts';
import { goBack, panelEntry, paramNow, setParams, useHere, useParam, whenSettled } from '@/lib/params.ts';
import { moveReader } from '@/lib/motion.ts';
import { scroller } from '@/lib/scroller.ts';
import { isMessageKey, threadKey } from '@/lib/rows.ts';
import { useStarted } from '@/lib/started.ts';
import { useHidden } from '@/components/action.ts';
import { ahead, plural } from '@/lib/format.ts';
import { onOutboxFailed, useOutbox } from '@/lib/waiting.ts';
import { useUnread } from '@/lib/unread.ts';
import { panelOpened, startTelemetry } from '@/lib/telemetry.ts';
import { BarSlot, Cloud, Loading, LoadingBar, Masthead, Notice, PageFoot, Rail, TabBar, rowHolding, useGoing, useNow, useToast } from '@/system';
import { Boot } from '@/views/boot.tsx';
import type * as ReaderModule from '@/views/reader/index.tsx';
import { SignInScreen } from '@/views/sign-in.tsx';
import { KeyCheckScreen } from '@/views/key-check.tsx';
import { KeySetUpScreen } from '@/views/key-set-up.tsx';
import { onKeyNeeded } from '@/lib/api/client.ts';
import { useSession, useManage, useUsage } from '@/lib/api/reads.ts';
import { usePlan } from '@/lib/prices.ts';
import { useDeviceFrame, useFrameRead } from '@/lib/frame.ts';
import { useBadge } from '@/lib/badge.ts';

// What opens over a screen, or in its place, is fetched when first needed and, once the page is idle, ahead of need;
// the reader, as the page starts.
const loadSettings = () => import('@/views/settings/index.tsx');
const loadReader = () => import('@/views/reader/index.tsx');
const loadComposer = () => import('@/views/composer/index.tsx');
// Opened together from the address (`?compose=new&settings=1`), each waits for both, so they open in the order they are
// drawn, the last on top, whichever arrived first.
const loadPanels = () => Promise.all([loadSettings(), loadComposer()]);
const SettingsPanel = dynamic(() => loadPanels().then(([m]) => m.SettingsPanel), { ssr: false });
const Composer = dynamic(() => loadPanels().then(([, m]) => m.Composer), { ssr: false });
// Not `dynamic`, which draws its placeholder for a frame even once the module is here: the reader, loaded as the page
// starts, opens on its first frame.
let reader: typeof ReaderModule | undefined;
const readerLoaded = new Set<() => void>();
const fetchReader = () =>
  loadReader().then((m) => {
    reader = m;
    for (const loaded of readerLoaded) loaded();
  });
function MessageReader(props: ComponentProps<typeof ReaderModule.MessageReader>) {
  const loaded = useSyncExternalStore(
    (changed) => {
      readerLoaded.add(changed);
      if (!reader) void fetchReader().catch(() => {});
      return () => void readerLoaded.delete(changed);
    },
    () => reader,
    () => undefined,
  );
  return loaded ? <loaded.MessageReader {...props} /> : <Loading rows={6} />;
}
const ProposalReader = dynamic(() => import('@/views/proposal.tsx').then((m) => m.ProposalReader), { ssr: false, loading: () => <Loading rows={6} /> });

/** What the reader's Back says, by the section a list is in; a sender's or a domain's page by its address. */
const LISTS: Record<string, string> = {
  '': 'For review',
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  archive: 'Archive',
  spam: 'Spam',
  activity: 'Activity',
  rules: 'Rules',
  labels: 'Labels',
};
const listName = (path: string) => {
  const [, section = '', item = ''] = path.split('/');
  return LISTS[section] ?? (decodeURIComponent(item) || 'Back');
};

function usePanelsAhead() {
  // Opening mail is most of what is done here: not left until the page is idle, which a busy phone may not be for seconds.
  useEffect(() => void fetchReader().catch(() => {}), []);
  useEffect(() => {
    const ahead = () => {
      for (const load of [loadSettings, loadComposer]) void load().catch(() => {});
    };
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(ahead, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(ahead, 1500);
    return () => clearTimeout(timer);
  }, []);
}

const SECTIONS = [
  { to: '', label: 'For review', icon: ListChecksIcon },
  { to: 'inbox', label: 'Inbox', icon: InboxIcon },
  { to: 'sent', label: 'Sent', icon: SendIcon },
  { to: 'drafts', label: 'Drafts', icon: FileIcon },
  { to: 'archive', label: 'Archive', icon: ArchiveIcon },
  { to: 'spam', label: 'Spam', icon: ShieldAlertIcon },
  { to: 'contacts', label: 'Contacts', icon: ContactRoundIcon },
  { to: 'activity', label: 'Activity', icon: ActivityIcon },
  { to: 'labels', label: 'Labels', icon: TagIcon },
  { to: 'rules', label: 'Rules', icon: WorkflowIcon },
] as const;

/** Places mail is besides the inbox: sections only while Inbox is on, and on a phone in the menu, not the tab bar. */
const FOLDERS = new Set<string>(['sent', 'drafts', 'archive', 'spam']);

/** Settings opens over whatever is showing, setting up included, so nothing has to be finished to reach it. */
const openSettings = () => setParams({ settings: '1' }, { state: { panel: true } });
// A failed sign-in said in Settings (`signin`) goes with it.
const closeSettings = () => (panelEntry() ? goBack() : setParams({ settings: '', signin: '' }));

/**
 * The dashboard around `children`, the screen the address names: the sign-in screen for nobody, the setting-up steps
 * until there is something to show, and otherwise the sections, the screen and its foot. Drawn the same for everyone,
 * so the service worker can keep it; `addressed`, a sender's or a domain's page, which stands in for any page it has not
 * kept.
 */
export function Dashboard({ addressed = false, children }: { addressed?: boolean; children: ReactNode }) {
  useDeviceFrame();
  return <Signed addressed={addressed}>{children}</Signed>;
}

/**
 * A page drawn for everyone (a sender's) at another page's address is the one the service worker kept, standing in
 * for a page it could not fetch: it says so until Mild answers, then loads the page that was asked for.
 */
const ADDRESSED = /^\/(sender|domain)(\/|$)/;

function Signed({ addressed, children }: { addressed: boolean; children: ReactNode }) {
  const [settings] = useParam('settings');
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
  useEffect(() => void (settings === '1' && panelOpened('Settings')), [settings]);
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
    return session.missing || session.error || !online ? <Boot missing={session.missing} error={session.error} online={online} /> : <Opening />;
  if (nobody)
    return (
      <Cloud value={known.cloud}>
        <SignInScreen session={known} error={signin || null} />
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
  return (
    <Cloud value={known.cloud}>
      <SetUp signedInAs={known.email} onSettings={openSettings}>
        <Frame signedInAs={known.email}>{children}</Frame>
      </SetUp>
      {settings === '1' ? <SettingsPanel onClose={closeSettings} /> : null}
    </Cloud>
  );
}

/**
 * The screen beside the rail, clear of the notch, the status bar and the home indicator in an installed app. It is what
 * scrolls, not the document (`scroller`, web/src/lib/scroller.ts): a large viewport tall, which an installed iPhone app
 * needs to reach under its status bar, and the document is never cut off, which would cut it off there. What is in it
 * keeps its height however long the screen: an empty spacer would otherwise shrink to nothing.
 */
const COLUMN =
  'flex h-lvh w-full min-w-0 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain *:shrink-0 pr-[max(1rem,var(--safe-right))] pb-(--safe-bottom) pl-[max(1rem,var(--safe-left))] md:pt-[calc(1.5rem+var(--safe-top))] md:pr-[max(1.5rem,var(--safe-right))] md:pl-6';

/**
 * The page while the server draws its frame, or the browser asks who is signed in: the name where the rail, the
 * masthead and the sign-in page have it, and the loading bar. Built once for everyone, so nothing that only someone signed in sees.
 */
function Opening() {
  return (
    <div className="md:flex">
      <Rail current="" items={[]} />
      <div data-scroller className={COLUMN}>
        <LoadingBar on />
        <Masthead current="" items={[]} />
      </div>
    </div>
  );
}

/**
 * Where the installed app opens, kept for the next start (`web/src/lib/opens-on.ts`) as soon as it is known whether Inbox
 * is on; on a start this browser knew nothing of, it goes there now.
 */
function useStartsOn(inbox: boolean | null) {
  const router = useRouter();
  const path = usePathname();
  const [start] = useParam('start');
  useEffect(() => {
    if (inbox === null) return;
    keepStart(inbox);
    // For review is not a section while Inbox is on: `/` is Inbox, with the rest of its address.
    if (inbox && path === '/') {
      const query = new URLSearchParams(window.location.search);
      query.delete('start');
      router.replace(`/inbox${query.size > 0 ? `?${query}` : ''}`);
    } else if (start) setParams({ start: '' });
  }, [inbox, start, path, router]);
}

/** The copy, and the outbox, which sends what a closed tab left once the copy has read the device. */
const startCopy = () => Promise.all([import('@/lib/copy.ts').then((copy) => copy.conversations()), import('@/lib/outbox.ts')]);

// Where this browser last found Inbox on, its copy starts reading the disk as the page's code loads, while React is
// still starting: on a phone that is a few hundred milliseconds off the first rows.
if (typeof window !== 'undefined' && startsOnInbox()) void startCopy();

/** While Inbox is on, the copy of it starts as the page does, so it is there before Inbox is opened (docs/sync.md). */
function useCopy(on: boolean) {
  useEffect(() => {
    if (on) void startCopy();
  }, [on]);
}

/**
 * Inbox's count, unread conversations in the inbox, in the mailbox shown (`shown`) and in all of them (`all`, the app
 * icon's): from the copy, so a press counts as it is made, and an answer taking a row off Inbox takes it off the count.
 * Undefined until the copy is whole.
 */
function useUnreadCount(on: boolean, mailbox: string) {
  const unread = useUnread();
  const hidden = useHidden();
  if (!on || !unread) return { shown: undefined, all: undefined };
  const left = unread.filter((c) => !hidden.has(threadKey(c)));
  return { shown: left.filter((c) => !mailbox || c.accountId === mailbox).length, all: left.length };
}

/** How long before Google ends a sign-in the page says so: two days, so someone who looks in once a day sees it. */
const SIGN_IN_WARNING_MS = 2 * 86_400_000;

/** Data a screen or panel has none of yet: a search, a sender's page, a message just opened. Not a list read again, nor what is read ahead of a press. */
const firstLoad = {
  predicate: (query: { state: { data: unknown }; meta: Record<string, unknown> | undefined }) =>
    query.state.data === undefined && query.meta?.['ahead'] !== true,
};

/**
 * The reader, in the screen's place. Which message is open is in the address, so it can be linked to and Back returns
 * to the list; the list it was opened from, for previous and next, is only known when it was opened from one here.
 */
function useReader() {
  const [list, setList] = useState<MessageRef[]>([]);
  // The address names the message alone: the server finds which mailbox holds it.
  const [messageId] = useParam('message');
  // A conversation, opened on its newest message; the server finds which mailbox holds it, as it does a message.
  const [threadId] = useParam('thread');
  useEffect(() => void (messageId && panelOpened('Message')), [messageId]);
  const listed = list.findIndex((item) => item.messageId === messageId);
  const open =
    messageId === ''
      ? null
      : listed === -1
        ? { items: [{ accountId: '', messageId, subject: null, ...(threadId ? { threadId } : {}) }], index: 0 }
        : { items: list, index: listed };
  // A reply box is its conversation's, and stays behind with it; a new message's panel stays open.
  const show = (item: MessageRef | undefined, push?: { state: { panel: boolean } }) =>
    setParams({ message: item?.messageId ?? '', thread: item?.threadId ?? '', ...(paramNow('compose') === 'new' ? {} : { compose: '', answering: '' }) }, push);
  // Each opening is a reader of its own, with a history entry of its own, so Back returns to the list.
  const [opened, setOpened] = useState(0);
  // Where the list was, and the row of the message last shown, for Back to return to.
  const place = useRef<{ y: number; row: string | null }>({ y: 0, row: null });
  const openMessages = (items: MessageRef[], index: number) =>
    moveReader('open', () => {
      place.current = { y: scroller().scrollTop, row: null };
      setList(items);
      setOpened((n) => n + 1);
      show(items[index], { state: { panel: true } });
    });
  const reading = open !== null;
  useLayoutEffect(() => {
    if (reading) return;
    const { y, row } = place.current;
    if (!row) return;
    place.current = { y: 0, row: null };
    scroller().scrollTo(0, y);
    const to = rowHolding(row);
    to?.focus({ preventScroll: true });
    to?.scrollIntoView({ block: 'nearest' });
  }, [reading]);
  // Opened from a list here, the entry before this one is that list: go back to it, so Back here and the browser's agree.
  const close = () =>
    moveReader('back', () => {
      if (!panelEntry()) return show(undefined);
      return new Promise<void>((done) => {
        goBack();
        whenSettled(done);
      });
    });
  const shown = useCallback((row: string) => {
    place.current.row = row;
  }, []);
  return { open, opened, openMessages, show, shown, close };
}

/**
 * What is true of Mild on every screen, over it: Mild cannot be reached, or a Google sign-in has expired or soon will.
 * Signing in again is what renews Mild's access; Google asks which account. Named when it is one that is not the
 * viewer's own (`name`).
 */
function useNotice(accounts: ManageState['accounts'], expired: readonly string[], name: string | null): ReactNode {
  const online = useOnline();
  const waiting = useOutbox().waiting;
  const now = useNow();
  const here = useHere();
  if (!online) return <Notice>Mild cannot be reached{waiting > 0 ? `: ${plural(waiting, 'change')} will go once it is back` : ''}</Notice>;
  // The soonest sign-in Google will end within the warning, so it is renewed before Mild stops reading that mailbox.
  const ending =
    now === null
      ? undefined
      : accounts
          .flatMap((a) =>
            a.signInEnds !== null && a.signInEnds > now && a.signInEnds - now < SIGN_IN_WARNING_MS ? [{ email: a.email, at: a.signInEnds }] : [],
          )
          .toSorted((a, b) => a.at - b.at)[0];
  const reconnect =
    expired.length > 0
      ? `Google sign-in expired${expired.length > 1 ? ` for ${expired.length} accounts` : expired[0] === name ? '' : ` for ${expired[0]}`}`
      : ending && now !== null
        ? `Google sign-in${ending.email === name ? '' : ` for ${ending.email}`} ends ${ahead(ending.at, now)}`
        : null;
  return reconnect ? (
    <Notice tone="look" href={`/auth/login?to=${encodeURIComponent(here)}`} action="Reconnect">
      {reconnect}
    </Notice>
  ) : null;
}

function Frame({ signedInAs, children }: { signedInAs: string | null; children: ReactNode }) {
  usePanelsAhead();
  const pathname = usePathname();
  useKeptPlace(pathname);
  const [, page] = pathname.split('/');
  // A sender's and a domain's page are a contact's.
  const section = page === 'sender' || page === 'domain' ? 'contacts' : page;
  const { open, opened, openMessages, show, shown, close } = useReader();
  const [query] = useParam('q');
  const [from] = useParam('from');
  const [domain] = useParam('domain');
  const [since] = useParam('since');
  const fromSearch = query || (section === 'inbox' && (from || domain || since));
  const [compose] = useParam('compose');
  // A rule Mild proposes, opened from Inbox in its place, as a message is.
  const [proposal] = useParam('proposal');
  const [to] = useParam('to');
  const [draftParam] = useParam('draft');
  useEffect(() => void (compose && panelOpened('Composer')), [compose]);
  const online = useOnline();
  const toast = useToast();
  // Said once for the whole page.
  useEffect(() => onOutboxFailed((title, why) => toast(title, { tone: 'failure', description: why })), [toast]);
  // Drawn above the `Mailbox` it provides, so for all of them: whose mailboxes these are, and whose sign-in expired.
  const manage = useManage();
  const mailboxes = (manage.data?.accounts ?? []).map((a) => a.email);
  const mailbox = useChosenMailbox(mailboxes);
  const inMailbox = useManage({ mailbox });
  const accounts = manage.data?.accounts ?? [];
  const { late, checking } = useFreshness(accounts);
  useCheckOnOpen(accounts);
  // Who they are, not which mailbox they happened to sign in with.
  const name = accounts.find((a) => a.primary)?.email ?? signedInAs;
  const usage = useUsage();
  const plan = usePlan();
  const inbox = manage.data?.mail === true;
  // An answer on its way has left the list, so it leaves the count with it until the count is read again.
  const waiting = Math.max(0, (inMailbox.data?.waiting ?? 0) - [...useHidden(inMailbox.at)].filter(isMessageKey).length);
  const answering = [...useHidden(manage.at)].filter(isMessageKey).length;
  const unread = useUnreadCount(inbox, mailbox);
  useBadge(inbox ? unread.all : manage.data ? Math.max(0, manage.data.waiting - answering) : undefined);

  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const going = useGoing();
  const fetching = useIsFetching(firstLoad);
  // Inbox and the places mail is besides it are sections only while it is on, and For review only while it is off.
  const count = inbox ? unread.shown : waiting;
  const items = SECTIONS.filter((s) => (s.to === 'inbox' || FOLDERS.has(s.to) ? inbox : s.to === '' ? !inbox : true)).map((s) => ({
    ...s,
    ...(s.to === (inbox ? 'inbox' : '') && count ? { count } : {}),
  }));
  const notice = useNotice(accounts, manage.data?.activity.expired ?? [], name);
  const status = (stacked: boolean) => (manage.data ? <MildStatus accounts={accounts} usage={usage.data} plan={plan} stacked={stacked} /> : null);
  const account = name
    ? {
        name,
        items: [
          { label: 'Settings', onSelect: openSettings },
          {
            label: 'Sign out',
            onSelect: () => void signOut(),
            ...(online ? {} : { disabled: true, note: 'Not while Mild is unreachable.' }),
          },
        ],
      }
    : undefined;
  const choice = { mailboxes, value: mailbox, onChange: chooseMailbox };
  useStartsOn(manage.data ? manage.data.mail : null);
  useCopy(manage.data?.mail === true);
  // Writing mail is offered only with Inbox on.
  const composer = manage.data?.mail ? openComposer : null;
  // A reply and a forward are written in the reader.
  const writingNew = composer !== null && compose === 'new';

  return (
    <OpenMessagesContext value={openMessages}>
      <ComposeContext value={composer}>
        <Mailbox value={mailbox}>
          <div className="md:flex">
            <Rail
              current={section ?? ''}
              items={items}
              aside={status(true)}
              mailbox={choice}
              account={account}
              compose={composer ? () => composer() : undefined}
            />
            <div data-scroller className={COLUMN}>
              <LoadingBar on={going || fetching > 0} />
              {/* An open message is read without it: the reader's bar is the top of the screen, and Back the way out. */}
              {open ? (
                <div className="h-[calc(0.75rem+var(--safe-top))] md:hidden" />
              ) : (
                <Masthead
                  current={section ?? ''}
                  items={items}
                  aside={status(false)}
                  detail={usage.data ? <UsageDetail usage={usage.data} plan={plan} /> : null}
                  mailbox={choice}
                  account={account}
                  slot={setSlot}
                  look={late}
                  checking={checking}
                />
              )}
              {notice ? <div className="flex flex-wrap gap-x-4 gap-y-1 pb-5">{notice}</div> : null}
              <BarSlot value={slot}>
                <main className="pb-16">
                  {/* Kept while the reader is open, as it was, and deaf: its keys and effects stop until it shows again. */}
                  <Activity mode={open || proposal ? 'hidden' : 'visible'}>{children}</Activity>
                  {proposal && !open ? <ProposalReader id={proposal} onBack={() => (panelEntry() ? goBack() : setParams({ proposal: '' }))} /> : null}
                  {open ? (
                    <MessageReader
                      key={opened}
                      items={open.items}
                      index={open.index}
                      back={fromSearch ? 'search results' : listName(pathname)}
                      onIndex={(index) => show(open.items[index])}
                      onShown={shown}
                      onBack={close}
                    />
                  ) : null}
                </main>
              </BarSlot>
              <PageFoot />
              {/* Labels is where Mild is set up, and Sent, Drafts, Archive and Spam are looked in now and then, not where the day goes: they are in the menu, and Compose takes Labels' place in the middle. */}
              {open ? null : (
                <TabBar
                  current={section ?? ''}
                  items={items.filter((i) => i.to !== 'labels' && !FOLDERS.has(i.to))}
                  compose={composer ? () => composer() : undefined}
                />
              )}
            </div>
            {writingNew ? <Composer key={`${to}/${draftParam}`} to={to} draft={draftParam} onClose={closeComposer} /> : null}
          </div>
        </Mailbox>
      </ComposeContext>
    </OpenMessagesContext>
  );
}
