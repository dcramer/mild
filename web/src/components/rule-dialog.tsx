'use client';
import { PlusIcon, XIcon } from 'lucide-react';
import { NamedLabel } from '@/components/bits.tsx';
import { useEffect, useState } from 'react';
import { useOpenRule, useOpened } from '@/lib/params.ts';
import { type LabelSummary, type RuleBody, type RuleDraft, type RuleFilter, type RuleMatch, type RuleSummary, api } from '@/lib/api/endpoints.ts';
import { useAction } from './action.ts';
import { type By, type Condition, type RuleStart, addedWords, conditionsOf, isUnder, matchOf, replacedBy, startWords, withTicks } from '@/lib/rule-start.ts';
import {
  FACTS,
  type FactAnswer,
  type FactKey,
  INBOX,
  describeMatch,
  doesName,
  factAnswers,
  factConditions,
  factParam,
  factWords,
  inboxFirst,
  outcomeName,
} from '@/lib/words.ts';
import { AddressInput, Button, Check, Dialog, Does, Failure, Field, FieldGroup, Form, Input, Menu, Note, Select, TextLink, useToast } from '@/system';
import { useFilterOffer } from './gmail-filter.tsx';
import { DescribeStep } from '@/components/describe.tsx';
import { reveal } from '@/lib/reveal.ts';
import { suggestPeople, suggestSenders, useSuggestSentTo } from '@/lib/api/people.ts';
import { useManage, useRules, useSession, useSubdomains } from '@/lib/api/reads.ts';
import { count, plural } from '@/lib/format.ts';
import { withKey } from '@/lib/security-key.ts';

const BY = [
  ['from', 'from'],
  ['fromName', 'named'],
  ['fromNameContains', 'name contains'],
  ['listId', 'on the list'],
  ['to', 'sent to'],
  ['subjectContains', 'subject contains'],
] as const satisfies readonly (readonly [By, string])[];
const PLACEHOLDER: Record<By, string> = {
  from: 'an address or a domain',
  fromName: 'their name',
  fromNameContains: 'words in their name',
  listId: 'a list id',
  to: 'an address',
  subjectContains: 'words in the subject',
};
const ACTIONS = ['archive', 'spam', 'keep'] as const;
type Action = (typeof ACTIONS)[number];
/** With no label, keeping is Leave in inbox, so it is the label chosen rather than an action. */
const ALONE = ['archive', 'spam'] as const;
/** What a rule of no label may do: an action, or forward and archive. */
type Then = '' | Action | 'forward';

/** The label a rule starts on: one that only keeps mail is Leave in inbox, which can also carry a condition in words. */
const startLabel = (rule: { label?: string; whenLabel?: string; action?: Action }) =>
  !rule.label && !rule.whenLabel && rule.action === 'keep' ? INBOX : (rule.label ?? '');

/** Every answer a fact can have, as one choice each: `isReply:0` is "is a reply". */
const ANSWERS = (Object.keys(FACTS) as FactKey[]).flatMap((key) => FACTS[key].map((_, index): FactAnswer => ({ key, index })));
/** Only what the whole message shows: Mild reads each message to check these. */
const READ = new Set<FactKey>(['hasAttachments', 'trackingPixel']);

/** One line of the rule's conditions: a value of some kind, or an answer about what Mild saw in the message. */
type Row = Condition | { fact: FactAnswer };
const isNamed = (row: Row): row is Condition => 'by' in row;
const rowsOf = (conditions: readonly Condition[], facts: readonly FactAnswer[]): Row[] =>
  conditions.length + facts.length === 0 ? [{ by: 'from', value: '' }] : [...conditions, ...facts.map((fact) => ({ fact }))];

/** A line's value. An address is suggested as it is typed: whom they have mail from, or where it was sent. */
function Value({ row, onChange, ...input }: { row: Condition; onChange: (row: Condition) => void; autoFocus: boolean; 'aria-label': string }) {
  const suggestSentTo = useSuggestSentTo();
  const box = {
    ...input,
    className: 'min-w-0 flex-1',
    placeholder: PLACEHOLDER[row.by],
    value: row.value,
  };
  return row.by === 'from' || row.by === 'to' ? (
    <AddressInput {...box} suggest={row.by === 'from' ? suggestSenders : suggestSentTo} onChange={(value) => onChange({ by: row.by, value })} />
  ) : (
    <Input {...box} onChange={(event) => onChange({ by: row.by, value: event.target.value })} />
  );
}

/** A domain typed whole enough to look for its subdomains. */
const WHOLE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
/** Long enough that a domain being typed is not looked for at every letter. */
const TYPING_MS = 300;

/** `value` once it has stood still, so what is read for it is not read at every key. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), TYPING_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

/** The subdomains of the domains a rule names that the person has mail from, each to tick: a domain alone takes in none of them. */
function SubdomainTicks({ domains, ticked, onChange }: { domains: readonly string[]; ticked: readonly string[]; onChange: (ticked: string[]) => void }) {
  const asked = useSettled(domains.filter((d) => WHOLE_DOMAIN.test(d)).join(' '));
  const seen = useSubdomains(asked === '' ? [] : asked.split(' ')).data;
  // Those of a domain since changed are not of this rule, and one with a line of its own is in it already.
  const offered = (seen?.domains ?? [])
    .map((s) => ({ domain: reveal(s.domain), messages: s.messages }))
    .filter((s) => isUnder(s.domain, domains) && !domains.includes(s.domain));
  const others = ticked.filter((domain) => !offered.some((s) => s.domain === domain));
  if (offered.length + others.length === 0) return null;
  return (
    <Field inline label="Subdomains" hint="Only those ticked are in this rule.">
      <div className="flex flex-col">
        {[...offered, ...others.map((domain) => ({ domain, messages: null }))].map(({ domain, messages }) => (
          <Check key={domain} checked={ticked.includes(domain)} onChange={(on) => onChange(on ? [...ticked, domain] : ticked.filter((d) => d !== domain))}>
            <span className="wrap-anywhere">{domain}</span>
            {messages === null ? null : <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{plural(messages, 'message')}</span>}
          </Check>
        ))}
        {seen && seen.more > 0 && offered.length > 0 ? <span className="text-sm text-muted-foreground">{count(seen.more)} more with less mail</span> : null}
      </div>
    </Field>
  );
}

/** A rule already made, as the dialog opens on it to change it: everything it says. */
interface RuleNow extends RuleStart {
  name: string;
  when: string;
  markRead: boolean;
  unsubscribe: boolean;
  forward: string;
}

/** A rule as it stands. An extra its label brings is shown as the rule's: what the rule does either way. */
function ruleNow(rule: RuleSummary): RuleNow {
  const match = reveal(rule.match);
  const own = ACTIONS.find((a) => a === rule.override);
  return {
    conditions: conditionsOf(match),
    facts: factAnswers(match.facts),
    ...(match.mailbox === undefined ? {} : { mailbox: match.mailbox }),
    ...(rule.labelId === null ? {} : { label: rule.labelId }),
    ...(rule.whenLabel === null ? {} : { whenLabel: rule.whenLabel }),
    ...(own === undefined ? {} : { action: own }),
    name: reveal(rule.name) ?? '',
    when: rule.when ?? '',
    markRead: rule.markRead,
    unsubscribe: rule.unsubscribe,
    forward: reveal(rule.forward) ?? '',
  };
}

/** What the API is sent for a rule as it stands, to put it back. */
const bodyOf = (rule: RuleSummary): RuleBody => ({
  match: reveal(rule.match),
  ...(rule.labelId === null ? {} : { label: rule.labelId }),
  ...(rule.whenLabel === null ? {} : { whenLabel: rule.whenLabel }),
  ...(rule.override === null ? {} : { disposition: rule.override }),
  ...(rule.kind !== 'label' && rule.markRead ? { markRead: true } : {}),
  ...(rule.kind !== 'label' && rule.unsubscribe ? { unsubscribe: true } : {}),
  ...(rule.when === null ? {} : { when: rule.when }),
  ...(rule.forward === null ? {} : { forward: reveal(rule.forward) }),
  name: reveal(rule.name) ?? '',
});

/**
 * A rule in the order Mild applies it: which mail (an address, a domain, a list, a recipient or words in
 * the subject, and what Mild saw in it), only when it is something in the reader's words, and the label it
 * is, which brings what that label does. With no label, the rule is an action alone, and says which.
 * Once added, a rule Gmail could run by itself is offered as a filter, showing the filter.
 *
 * It opens on the rule in the reader's words (what it was opened from, said as a sentence):
 * the model fills the form in from them, looking up senders, and the reader checks it and adds it.
 * Opened on a rule already made (`editing`), it is that rule's form, and saving changes it in place.
 */
export function RuleDialog({
  labels,
  editing,
  start: given,
  proposal,
  onClose,
  onAdded,
}: {
  labels: readonly Pick<LabelSummary, 'id' | 'name' | 'disposition'>[];
  /** The rule to change; its exceptions are kept as they are. */
  editing?: RuleSummary;
  start?: RuleStart;
  /** Adding the rule accepts this proposal; closing without adding leaves it open. */
  proposal?: number;
  onClose: () => void;
  /** After the rule is added and said. `rule` is what it does, for a caller that acts on the message it was opened from. */
  onAdded?: (match: RuleMatch, rule: { whenLabel?: string; disposition?: Action }) => void;
}) {
  const { busy, error, run } = useAction();
  // Undo is pressed after the dialog has closed, so what it reports goes to a toast.
  const later = useAction();
  const toast = useToast();
  const [now] = useState(() => (editing ? ruleNow(editing) : undefined));
  const openRule = useOpenRule();
  const [openRuleId, setOpenRule] = useOpened('rules');
  const start = now ?? given;
  const [opening] = useState(() => withTicks(start?.conditions ?? []));
  const [rows, setRows] = useState<Row[]>(() => rowsOf(opening.lines, start?.facts ?? []));
  const [ticks, setTicks] = useState<string[]>(opening.ticked);
  const [mailbox, setMailbox] = useState(start?.mailbox ?? '');
  // Theirs to choose from with several; a rule for one since removed still says so.
  const theirs = (useManage({ mailbox: '' }).data?.accounts ?? []).map((a) => a.email);
  const mailboxes = mailbox === '' || theirs.includes(mailbox) ? theirs : [...theirs, mailbox];
  // A line the reader just added takes the cursor; the ones it opened on do not.
  const [grown, setGrown] = useState(false);
  const [condition, setCondition] = useState(now?.when ?? '');
  const [name, setName] = useState(now?.name ?? '');
  // A start can name a label since removed (what earlier mail was); it is not one to choose.
  const offered = (id: string | undefined) => (labels.some((l) => l.id === id) ? id! : '');
  const [label, setLabel] = useState(start ? offered(startLabel(start)) : '');
  const [whenLabel, setWhenLabel] = useState(offered(start?.whenLabel));
  const [then, setThen] = useState<Then>(now?.forward ? 'forward' : (start?.action ?? ''));
  const [markRead, setMarkRead] = useState(now?.markRead ?? false);
  const [unsubscribe, setUnsubscribe] = useState(now?.unsubscribe ?? false);
  // The model fills it in only with an address the reader wrote, and the reader saves it with their key.
  const [forward, setForward] = useState(now?.forward ?? '');
  const keyed = useSession().data?.keys === true;
  const [offer, setOffer] = useState<{ id: string; filter: RuleFilter } | null>(null);
  // A rule being changed has likely seen the inbox already.
  const [applyNow, setApplyNow] = useState(!editing);
  const drafting = useAction();
  const [describing, setDescribing] = useState(!editing);
  const [goal, setGoal] = useState(() => (start ? startWords(start, labels) : ''));
  const [note, setNote] = useState<string | null>(null);
  const fill = ({ match: drafted, ...rule }: RuleDraft) => {
    const { lines, ticked: named } = withTicks(conditionsOf(reveal(drafted)));
    setRows(rowsOf(lines, factAnswers(drafted.facts)));
    setTicks(named);
    setMailbox(reveal(drafted.mailbox) ?? '');
    setGrown(false);
    setLabel(startLabel(reveal({ ...rule, ...(rule.disposition ? { action: rule.disposition } : {}) })));
    setWhenLabel(reveal(rule.whenLabel) ?? '');
    setCondition(reveal(rule.when) ?? '');
    setName(reveal(rule.name) ?? '');
    setThen(rule.forward ? 'forward' : (rule.disposition ?? ''));
    setForward(reveal(rule.forward) ?? '');
    setMarkRead(rule.markRead ?? false);
    setUnsubscribe(rule.unsubscribe ?? false);
    setNote(reveal(rule.note) ?? null);
    setDescribing(false);
  };
  const describe = () => goal.trim() !== '' && drafting.run(async () => fill(await api.draftRule(goal.trim())));
  // A rule that waits for a label takes the label a tier gives, so it names none of its own.
  const waitsFor = labels.find((l) => l.id === whenLabel);
  const chosen = waitsFor ? undefined : labels.find((l) => l.id === label);
  // A rule with no label is only an action, so it needs one; a condition in words needs a label to describe.
  const action: '' | Action = chosen ? '' : waitsFor ? (then === 'forward' ? '' : then) || 'archive' : then === 'spam' ? 'spam' : 'archive';
  // Forwarding is a rule's action, about named senders, and archives what it sends; it may wait for a label.
  const forwarding = !chosen && then === 'forward';
  const needsLabel = !waitsFor && condition.trim() !== '' && !chosen;
  // A label that leaves mail in the inbox, or an action alone that keeps it, changes nothing there; the rule's panel says the same.
  const moves = chosen ? chosen.disposition !== 'keep' : waitsFor !== undefined || action !== 'keep';
  // Once it is made, the rule opens wherever this was, with what it covers in the inbox; ticked, the look at the inbox too.
  const opened = (id: string | undefined) => {
    onClose();
    if (id) openRule(id, applyNow && moves);
  };
  const filterStep = useFilterOffer(() => opened(offer?.id));
  const facts = rows.flatMap((row) => (isNamed(row) ? [] : [row.fact]));
  const lines = rows.filter(isNamed);
  const domains = (matchOf(lines).fromDomain ?? []).map((d) => d.toLowerCase());
  // A tick stands while the domain it was made under does.
  const ticked = ticks.filter((domain) => isUnder(domain, domains) && !domains.includes(domain));
  const conditions = [...lines, ...ticked.map((value): Condition => ({ by: 'from', value }))];
  const named = matchOf(conditions);
  const wildcard = lines.some((c) => c.by === 'from' && c.value.includes('*'));
  const match = { ...named, ...(facts.length > 0 ? { facts: factConditions(facts) } : {}), ...(mailbox ? { mailbox } : {}) };
  // A name is only asked about beside the address or domain it comes from: anyone can send under any name.
  const nameAlone = (named.fromName !== undefined || named.fromNameContains !== undefined) && named.from === undefined && named.fromDomain === undefined;
  const values = Object.values(named).flat().length;
  const ready = Object.keys(match).length > 0 && !needsLabel && !nameAlone && !wildcard;
  const sendable = ready && (!forwarding || (keyed && forward.trim() !== ''));
  // Read back what is not plain from the lines: who a domain takes in, and that values of a kind are alternatives.
  const readBack =
    values === 0
      ? facts.length > 0
        ? 'From anyone.'
        : mailbox
          ? `Everything in ${mailbox}.`
          : undefined
      : values > 1 || named.fromDomain !== undefined
        ? `Mail ${describeMatch(named)}.`
        : named.from !== undefined
          ? 'Only this address.'
          : undefined;
  // Adding a rule with exactly the conditions of one already there replaces it, so the dialog says which. A rule
  // being changed cannot take another's conditions: the server refuses, and one with exceptions only it can tell.
  const rules = useRules();
  const others = (rules.data?.rules ?? []).filter((r) => r.id !== editing?.id);
  const replaces = ready && !editing?.except.length ? replacedBy(others, match, waitsFor?.id ?? null) : undefined;
  const twin = editing ? replaces : undefined;
  const replacing = replaces ? (replaces.kind === 'label' ? replaces.override : replaces.disposition) : null;
  const hint = twin
    ? `Another rule has exactly these conditions${twin.name ? `: ${reveal(twin.name)}` : ''}. Change that one, or remove it first.`
    : wildcard
      ? 'Give the domain without the *. The subdomains you have mail from are then listed to tick.'
      : nameAlone
        ? 'Anyone can send under any name, so give an address or domain too.'
        : [readBack, facts.some((f) => READ.has(f.key)) ? 'Mild reads each message to check this.' : undefined].filter(Boolean).join(' ') || undefined;
  const unasked = ANSWERS.filter((a) => !facts.some((f) => f.key === a.key));
  // What a line can be: any kind of value, or an answer about a fact no other line asks.
  const kinds = (row: Row) => [
    ...BY,
    ...ANSWERS.filter((a) => (!isNamed(row) && a.key === row.fact.key) || !facts.some((f) => f.key === a.key)).map(
      (a) => [factParam(a), factWords(a)] as const,
    ),
  ];
  const retype = (row: Row, next: string): Row => {
    const by = BY.find(([b]) => b === next)?.[0];
    if (by) return { by, value: isNamed(row) ? row.value : '' };
    const fact = ANSWERS.find((a) => factParam(a) === next);
    return fact ? { fact } : row;
  };
  const change = (at: number, row: Row) => setRows(rows.map((r, i) => (i === at ? row : r)));
  const grow = (row: Row) => {
    setRows([...rows, row]);
    setGrown(true);
  };
  const body = (): RuleBody => ({
    match,
    ...(chosen ? { label: chosen.id } : {}),
    ...(waitsFor ? { whenLabel: waitsFor.id } : {}),
    ...(action ? { disposition: action } : {}),
    ...(!chosen && markRead ? { markRead } : {}),
    ...(!chosen && unsubscribe ? { unsubscribe } : {}),
    ...(chosen && condition.trim() !== '' ? { when: condition.trim() } : {}),
    ...(forwarding && forward.trim() !== '' ? { forward: forward.trim() } : {}),
    // Sent empty too: a rule this replaces is called what the reader left here.
    name: name.trim(),
  });
  // What the toast says the rule now is.
  const said = (): RuleStart => ({
    conditions,
    facts,
    ...(mailbox ? { mailbox } : {}),
    ...(chosen ? { label: chosen.id } : {}),
    ...(waitsFor ? { whenLabel: waitsFor.id } : {}),
    ...(action ? { action } : {}),
  });
  const save = (rule: RuleSummary) => {
    const putBack = () =>
      later.run(
        () =>
          api.editRule(rule.id, bodyOf(rule)).catch((failure: unknown) => {
            toast('Could not put the rule back', { tone: 'failure', description: failure instanceof Error ? failure.message : String(failure) });
            throw failure;
          }),
        () => toast('Rule put back'),
      );
    run(
      () => withKey(() => api.editRule(rule.id, body()), 'Changing a rule that forwards mail'),
      () => {
        toast(addedWords(said(), labels, { name, when: condition }), { kind: 'Rule changed', undo: putBack });
        if (applyNow && moves) openRule(rule.id, true);
        onClose();
      },
    );
  };
  const add = () => {
    let added: { id: string; replaced: boolean; filter: RuleFilter | null } | null = null;
    const takeBack = (id: string) =>
      later.run(
        () =>
          api.removeRule(id).catch((failure: unknown) => {
            toast('Could not take the rule back', { tone: 'failure', description: failure instanceof Error ? failure.message : String(failure) });
            throw failure;
          }),
        () => {
          toast('Rule taken back');
          if (openRuleId === id) setOpenRule('', { apply: '' });
        },
      );
    run(
      async () => {
        added = await withKey(() => api.addRule({ ...body(), ...(proposal === undefined ? {} : { proposal }) }), 'Adding a rule that forwards mail');
      },
      () => {
        // Removing a rule that replaced another would not bring the other back, so only a new one can be undone.
        const fresh = added?.replaced === false ? added.id : null;
        toast(addedWords(said(), labels, { name, when: condition }), {
          kind: added?.replaced ? 'Rule replaced' : 'Rule added',
          ...(fresh === null ? {} : { undo: () => takeBack(fresh) }),
        });
        onAdded?.(match, { ...(waitsFor ? { whenLabel: waitsFor.id } : {}), ...(action ? { disposition: action } : {}) });
        if (added?.filter) setOffer({ id: added.id, filter: added.filter });
        else opened(added?.id);
      },
    );
  };

  if (offer) return <Dialog open onClose={onClose} {...filterStep(offer.id, offer.filter, 'Not now')} />;
  if (describing)
    return (
      <DescribeStep
        title="Add a rule"
        question="What should it do?"
        hint="Name a sender as you know them: Mild finds their address in your mail. You see the rule before it is added."
        placeholder="Archive receipts from example.com and mark them read"
        value={goal}
        onChange={setGoal}
        go="Fill in the rule"
        onGo={describe}
        manual="Write it yourself"
        onManual={() => setDescribing(false)}
        busy={drafting.busy}
        error={drafting.error}
        onClose={onClose}
      />
    );
  const go = () => (editing ? save(editing) : add());
  return (
    <Dialog
      open
      onClose={onClose}
      title={editing ? 'Change this rule' : 'Add a rule'}
      footer={
        <>
          <Button variant="ink" busy={busy} disabled={!sendable || twin !== undefined} onClick={go}>
            {editing ? 'Save' : 'Add rule'}
          </Button>
          {editing ? (
            <Button variant="quiet" onClick={onClose}>
              Cancel
            </Button>
          ) : (
            <Button variant="quiet" onClick={() => setDescribing(true)}>
              Describe it instead
            </Button>
          )}
          <Failure>{error}</Failure>
        </>
      }
    >
      <Form onSubmit={() => sendable && twin === undefined && go()}>
        {note ? (
          <Note tone="look" title="Not in this rule">
            {note}
          </Note>
        ) : null}
        <FieldGroup title="Which mail">
          <Field inline label="Mail" hint={hint}>
            <div className="flex w-full flex-col items-start gap-2">
              {rows.map((row, at) => (
                <span key={at} className="flex w-full min-w-0 items-center gap-1">
                  {/* A kind stays whole beside its value; a long answer about a fact is cut short before the X is. */}
                  <span className={isNamed(row) ? 'shrink-0' : 'flex min-w-0'}>
                    <Select
                      label={`Condition ${at + 1}`}
                      value={isNamed(row) ? row.by : factParam(row.fact)}
                      options={kinds(row)}
                      onChange={(next) => change(at, retype(row, next))}
                    />
                  </span>
                  {isNamed(row) ? (
                    <Value
                      row={row}
                      onChange={(next) => change(at, next)}
                      autoFocus={at === rows.length - 1 && (grown || at === 0)}
                      aria-label={`Value ${at + 1}`}
                    />
                  ) : null}
                  <Button
                    variant="quiet"
                    size="icon"
                    className="ml-auto shrink-0"
                    aria-label={`Remove condition ${at + 1}`}
                    onClick={() => {
                      const left = rows.filter((_, i) => i !== at);
                      const still = matchOf(left.filter(isNamed)).fromDomain ?? [];
                      // Ticked under the domain taken away, they are still in the rule: each gets a line.
                      const loose = ticked.filter((domain) => !isUnder(domain, still));
                      setRows([...left, ...loose.map((value): Row => ({ by: 'from', value }))]);
                    }}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </span>
              ))}
              <span className="-ml-3 flex">
                <Menu
                  label="Add a condition"
                  trigger={
                    <span className="flex h-(--control) items-center gap-1.5 px-3 text-sm font-semibold">
                      <PlusIcon aria-hidden className="size-4" />
                      Add a condition
                    </span>
                  }
                  items={[
                    {
                      group: 'Mail',
                      items: BY.map(([by, words]) => ({ label: words, onSelect: () => grow({ by, value: '' }) })),
                    },
                    { group: 'Mail that', items: unasked.map((fact) => ({ label: factWords(fact), onSelect: () => grow({ fact }) })) },
                  ]}
                />
              </span>
            </div>
          </Field>
          <SubdomainTicks domains={domains} ticked={ticked} onChange={setTicks} />
          {mailboxes.length > 1 || mailbox ? (
            <Field inline label="Mailbox">
              <Select
                label="Mailbox"
                value={mailbox}
                options={[['', 'All mailboxes'] as const, null, ...mailboxes.map((m) => [m, m] as const)]}
                onChange={setMailbox}
              />
            </Field>
          ) : null}
          <Field inline label="Name" hint={name.trim() === '' ? undefined : 'Rules and Activity say this in place of the conditions.'}>
            <Input className="w-full" aria-label="Name" maxLength={80} placeholder="optional" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          {editing?.except.length ? (
            <Field inline label="Unless" hint="Kept as they are.">
              <span className="flex min-h-(--control) flex-col justify-center">
                {editing.except.map((except, index) => (
                  <span key={index}>Mail {describeMatch(reveal(except))}</span>
                ))}
              </span>
            </Field>
          ) : null}
          {replaces && !twin ? (
            <Field inline label="Replaces">
              <span className="flex min-h-(--control) items-center gap-1">
                {replaces.labelName ? <NamedLabel id={replaces.labelId}>{replaces.labelName}</NamedLabel> : null}
                {replaces.labelName && replacing ? <span className="text-muted-foreground">·</span> : null}
                {replacing ? <Does action={replacing}>{replaces?.kind === 'label' ? outcomeName(replacing) : doesName(null, replacing)}</Does> : null}
              </span>
            </Field>
          ) : null}
        </FieldGroup>
        <FieldGroup title="What it is">
          <Field inline label="When it is" hint={waitsFor ? 'A model reads each message it matches to tell.' : undefined}>
            <Select
              label="Only when it is this label"
              value={whenLabel}
              options={[['', 'Any label'] as const, null, ...labels.filter((l) => l.id !== INBOX).map((l) => [l.id, l.name] as const)]}
              onChange={setWhenLabel}
            />
          </Field>
          {waitsFor ? null : (
            <>
              <Field
                inline
                label="Only when"
                hint={needsLabel ? 'Choose a label below for this to describe.' : 'A model checks this, one call per message the rule matches.'}
              >
                <Input
                  className="w-full"
                  aria-label="Only when it is, in your words"
                  placeholder="optional: it is a notice for a lot I did not bid on"
                  value={condition}
                  onChange={(event) => setCondition(event.target.value)}
                />
              </Field>
              <Field inline label="Label as">
                <Select
                  label="Label it as"
                  value={label}
                  options={[...inboxFirst(labels.map((l) => [l.id, l.name] as const)), null, ['', 'No label, just act'] as const]}
                  onChange={setLabel}
                />
              </Field>
            </>
          )}
        </FieldGroup>
        <FieldGroup title="What happens">
          {chosen ? (
            // A label brings its own action; forwarding is an action alone, so it is offered here rather than hidden behind "No label".
            <Field inline label="Forward" hint="A rule that forwards gives the mail no label: it is sent on, then archived.">
              <Button
                onClick={() => {
                  setLabel('');
                  setCondition('');
                  setThen('forward');
                }}
              >
                Forward instead
              </Button>
            </Field>
          ) : null}
          {chosen ? null : (
            <>
              <Field inline label="Then">
                <Select<Then>
                  label="What happens to it"
                  value={forwarding ? 'forward' : action || 'archive'}
                  options={[...(waitsFor ? ACTIONS : ALONE).map((a) => [a, outcomeName(a)] as const), ['forward', 'Forward']]}
                  onChange={setThen}
                />
              </Field>
              {forwarding ? (
                <Field
                  inline
                  label="To"
                  hint={
                    keyed ? (
                      'New mail it matches is sent there and archived, while Mild is on and if its sender is proven. Saving asks for your security key.'
                    ) : (
                      <>
                        Add a security key in <TextLink href="?settings=1">Settings</TextLink> to forward mail.
                      </>
                    )
                  }
                >
                  <AddressInput
                    className="w-full"
                    aria-label="Forward to"
                    placeholder="receipts@example.com"
                    disabled={!keyed}
                    value={forward}
                    onChange={setForward}
                    suggest={suggestPeople}
                  />
                </Field>
              ) : null}
              <Field inline label="Also">
                <div className="flex flex-col">
                  <Check checked={markRead} onChange={setMarkRead}>
                    Mark it read
                  </Check>
                  <Check checked={unsubscribe} onChange={setUnsubscribe}>
                    Unsubscribe, when the sender offers a safe way
                  </Check>
                </div>
              </Field>
            </>
          )}
          {moves ? (
            <Field inline label="Inbox" hint="You see what it covers before anything moves.">
              <Check checked={applyNow} onChange={setApplyNow}>
                Apply to mail already there
              </Check>
            </Field>
          ) : null}
        </FieldGroup>
      </Form>
    </Dialog>
  );
}
