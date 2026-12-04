'use client';
import { type ManageState, type Usage } from '@/lib/api/endpoints.ts';
import { approx, atApiPrices } from '@/lib/prices.ts';
import { duration, money } from '@/lib/format.ts';
import { Ago, Checked, Figure, Figures, HoverCard, Spark, useNow } from '@/system';
import { useEffect } from 'react';
import { LATE_MS, checkGmail, checkOnOpen, lastChecked, useCatchingUp, useChecking, useShownAt } from '@/lib/check.ts';

type Accounts = ManageState['accounts'];
/** The way in to the model when it is a subscription, whose plan pays for the calls: the sums are API prices. */
type Plan = ManageState['model']['choices'][number] | null;

/**
 * What Mild saved the reader over each window, with its shape over the 30 days, then what the model cost: the hover
 * card, and on a phone the menu. Until Mild has taken anything out of the inbox, only the cost, with its shape.
 */
export function UsageDetail({ usage, plan }: { usage: Usage; plan: Plan }) {
  const now = useNow();
  const first = now === null ? '' : new Date(now - (usage.daily.length - 1) * 86_400_000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const { saved } = usage;
  const savedAny = saved.month.messages > 0;
  return (
    <div className="flex flex-col gap-5">
      {savedAny ? (
        <div className="flex flex-col gap-2">
          <p className="slug text-muted-foreground">Saved</p>
          <Figures compact>
            <Figure compact label="24H" value={duration(saved.day.seconds)} />
            <Figure compact label="7D" value={duration(saved.week.seconds)} />
            <Figure compact label="30D" value={duration(saved.month.seconds)} />
          </Figures>
          <Spark values={saved.daily} from={first} to="Today" />
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        {savedAny ? <p className="slug text-muted-foreground">Model</p> : null}
        <Figures compact>
          <Figure compact label="24H" value={money(usage.day)} />
          <Figure compact label="7D" value={money(usage.week)} />
          <Figure compact label="30D" value={money(usage.month)} />
        </Figures>
        {savedAny ? null : <Spark values={usage.daily} from={first} to="Today" />}
      </div>
      {plan ? <p className="text-sm text-muted-foreground">{atApiPrices(plan)}</p> : null}
    </div>
  );
}

/**
 * How fresh what the page shows of Mild's looks at Gmail is. A time already late when the page was opened or shown again
 * may only be from before: the page has Mild look (`useCheckOnOpen`), and until that look is done it is drawn as checking,
 * not late. After it, `late` is past `LATE_MS`, kept current as time passes.
 */
export function useFreshness(accounts: Accounts): { late: boolean; checking: boolean } {
  const now = useNow(30_000);
  const at = lastChecked(accounts);
  const behind = now !== null && at !== null && now - at > LATE_MS;
  const pressed = useChecking();
  const catchingUp = useCatchingUp(useShownAt()) && behind;
  return { late: behind && !pressed && !catchingUp, checking: pressed || catchingUp };
}

/** Opened or shown again on a late time, have Mild look now, as a press would: a phone's mail app checks as it opens. */
export function useCheckOnOpen(accounts: Accounts) {
  const shown = useShownAt();
  const at = lastChecked(accounts);
  useEffect(() => {
    if (shown > 0 && at !== null) checkOnOpen(shown, Date.now() - at > LATE_MS);
  }, [shown, at]);
}

/** Each mailbox's last look at Gmail, when the rail's time is pointed at; first, when Mild is late, that it is. */
function EachChecked({ accounts, late }: { accounts: Accounts; late: boolean }) {
  return (
    <span className="flex flex-col gap-1">
      {late ? <span className="font-semibold">Later than usual: Mild checks every few minutes</span> : null}
      {accounts.map((a) => (
        <span key={a.id} className="flex justify-between gap-4">
          <span>{a.email}</span>
          <span className="text-muted-foreground">{a.checkedAt === null ? 'Not checked yet' : <Ago at={a.checkedAt} />}</span>
        </span>
      ))}
    </span>
  );
}

/**
 * Mild's line: when it last looked at Gmail, for the mailbox it looked at longest ago (each one's time when pointed at),
 * pressed to look now; then what the model cost over 30 days, which previews the rest and links to Activity. `stacked`
 * for the rail, too narrow for a line.
 */
export function MildStatus({ accounts, usage, plan, stacked = false }: { accounts: Accounts; usage: Usage | null; plan: Plan; stacked?: boolean }) {
  const { late, checking } = useFreshness(accounts);
  const at = lastChecked(accounts);
  return (
    <span className={stacked ? 'flex flex-col items-center gap-3 text-center tabular-nums' : 'flex items-center gap-2 whitespace-nowrap tabular-nums'}>
      {accounts.length === 0 ? (
        'No account connected'
      ) : (
        <Checked
          at={at}
          checking={checking}
          late={late}
          stacked={stacked}
          says={<EachChecked accounts={accounts} late={late} />}
          onPress={() => void checkGmail().catch(() => {})}
        />
      )}
      {usage ? (
        <>
          {stacked ? null : <span aria-hidden>·</span>}
          <HoverCard href="/activity" card={<UsageDetail usage={usage} plan={plan} />} className={stacked ? 'flex flex-col items-center' : undefined}>
            {/* Through a plan, only about what the API would have charged: the card says so. */}
            <span className={stacked ? 'text-sm text-foreground' : 'text-foreground'}>{approx(usage.month, plan)}</span> <span className="text-label">30D</span>
          </HoverCard>
        </>
      ) : null}
    </span>
  );
}
