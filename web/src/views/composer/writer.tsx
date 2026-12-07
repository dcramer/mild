'use client';
import { ArchiveIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { type Party, type Recipient, wrongAddresses } from '@/lib/addresses.ts';
import { api } from '@/lib/api/endpoints.ts';
import { useSession } from '@/lib/api/reads.ts';
import { type From, quoteOf, resigned, trimmedOf, withTrimmed } from '@/lib/answering.ts';
import { useAutosave } from '@/lib/autosave.ts';
import { addedTo } from '@/lib/mentions.ts';
import type { Draft, Writing } from '@/lib/compose.ts';
import { blank } from '@/lib/draft-checks.ts';
import { dateTime } from '@/lib/format.ts';
import { reveal } from '@/lib/reveal.ts';
import {
  AddLines,
  Ask,
  AttachButton,
  Button,
  DiscardButton,
  DraftFiles,
  DraftLine,
  DraftLines,
  DraftSignature,
  DraftText,
  Finish,
  Input,
  Panel,
  Recipients,
  ReplyBox,
  Select,
  Tooltip,
  Trimmed,
} from '@/system';
import type { MessageDetail } from '../../../../src/dashboard/types.ts';
import { AnswerKind } from './answer-kind.tsx';
import { useDraftFiles } from './files.ts';
import { useFocus } from './focus.ts';
import { type Archiving, usePresses } from './presses.ts';
import { ScheduleSend } from './schedule-send.tsx';
import { SendBlocked } from './send-blocked.tsx';

/** Mild's copy of a draft, and when it is scheduled to go or why it did not. */
export type SavedDraft = { draft: Draft; sendAt: number | null; sendError: string | null } | null;

/** Whom to suggest as an address is typed: the person's own address book, on the server. */
const suggest = async (q: string, signal: AbortSignal): Promise<Party[]> =>
  (await api.addresses(q, signal)).addresses.map((a) => ({ address: reveal(a.address), ...(a.name ? { name: reveal(a.name) } : {}) }));

/** What is wrong with a line's recipients, in a sentence, or null. */
const wrongOf = (list: readonly Recipient[]) => wrongAddresses(list.filter((r) => r.wrong).map((r) => r.address));

/** The composer's fields, text and presses: in a panel of their own for new mail, in place under the conversation (`inline`) for a reply or a forward. */
export function Writer({
  what,
  title,
  subject,
  choices,
  start,
  startFor,
  saved,
  answered,
  inline = false,
  about,
  archiving,
  onClose,
}: {
  what: Writing;
  /** Mild's copy of this draft, kept if it is newer than this browser's, and its schedule. */
  saved: SavedDraft;
  title: string;
  /** A reply's, which the server sets. */
  subject?: string;
  choices: readonly From[];
  start: Draft;
  /** How a reply or forward of the same message starts, for the menu that changes one into another. */
  startFor?: (what: Exclude<Writing, { kind: 'new' }>) => Draft;
  /** The message a reply or forward answers, whose files a forward carries, and a reply that asks. */
  answered?: MessageDetail;
  inline?: boolean;
  about?: ReactNode;
  /** An answer written in Inbox to a conversation in the inbox, which Send and archive takes out of it. */
  archiving?: Archiving;
  onClose: () => void;
}) {
  const who = useSession('').data?.email ?? '';
  const empty = (d: Draft) => blank(d, start, subject);
  const autosave = useAutosave(who, what, saved, start, choices, empty);
  const { draft, change, scheduled } = autosave;
  // What is typed in each line that is not a chip yet.
  const [typing, setTyping] = useState({ to: '', cc: '', bcc: '' });
  const { uploading, attach, carried, shown, detach } = useDraftFiles(what, draft, change, answered);
  const { toInput, entered, textField, first, askFor } = useFocus(what, draft, inline);

  // Someone named in the text goes on To, as Gmail adds them, unless they are on To, Cc or Bcc already.
  const mentions = {
    suggest,
    onName: (text: string, who: Party) => {
      const to = addedTo(draft, who);
      change(to ? { text, to } : { text });
    },
  };

  const from = choices.find((c) => c.address === draft.from) ?? choices[0];
  const quote = what.kind === 'reply' && answered ? quoteOf(answered) : null;
  const trimmed = trimmedOf(from, quote);
  // What goes under the text put in it to edit, as Gmail puts it, where the cursor is then.
  const unfold = () => {
    change({ text: withTrimmed(draft, trimmed), quoted: true });
    textField.current?.focus();
  };
  const { send, schedule, discard, switchTo, asking, dismiss, nobody, wrong, waiting } = usePresses({
    who,
    what,
    title,
    subject,
    startFor,
    autosave,
    empty,
    typing,
    setTyping,
    from,
    trimmed,
    carried,
    uploading,
    archiving,
    onClose,
  });

  // A reply's lines are folded into the names it goes to, as Gmail folds them, until those are pressed, or something in them needs the reader.
  const [unfolded, setUnfolded] = useState(false);
  const folded = inline && what.kind === 'reply' && !unfolded && !nobody && !wrong && Object.values(typing).every((t) => t === '');
  const names = [...draft.to, ...draft.cc, ...draft.bcc].map((r) => r.name ?? r.address).join(', ');

  const fromLine =
    choices.length > 1 && !folded ? (
      <DraftLine label="From">
        <Select
          label="From"
          value={from.address}
          options={choices.map((c) => [c.address, c.address] as const)}
          onChange={(address) =>
            change({
              from: address,
              ...(draft.quoted ? { text: resigned(draft.text, from.signature, choices.find((c) => c.address === address)?.signature ?? '') } : {}),
            })
          }
        />
      </DraftLine>
    ) : null;

  // Nothing to write in until Google lets Mild send from this mailbox: only the press that asks, and any other address to send from.
  if (!from.canSend) return <SendBlocked accountId={from.accountId} title={title} fromLine={fromLine} inline={inline} about={about} onClose={onClose} />;

  const actions = (
    <>
      {asking ? (
        <Ask key={asking.question} question={asking.question} onYes={() => send([...asking.answered, asking.question], asking.archive)} onNo={dismiss}>
          {asking.archive ? 'Send and archive' : 'Send'}
        </Ask>
      ) : (
        <>
          <Finish
            disabled={nobody || wrong || waiting}
            {...(nobody ? { why: 'Say who it is to.' } : wrong ? { why: 'An address is wrong.' } : waiting ? { why: 'A file is still uploading.' } : {})}
            onClick={() => send()}
          >
            Send
          </Finish>
          {archiving && !(nobody || wrong || waiting) ? (
            <Tooltip says="Send and archive">
              <Button variant="quiet" size="icon" aria-label="Send and archive" onClick={() => send([], true)}>
                <ArchiveIcon aria-hidden />
              </Button>
            </Tooltip>
          ) : null}
          {nobody || wrong || waiting ? null : <ScheduleSend onSchedule={schedule} />}
          <AttachButton onFiles={attach} />
        </>
      )}
      <DiscardButton onClick={discard} />
    </>
  );

  const lineFor = (line: 'cc' | 'bcc') => (
    <DraftLine label={line === 'cc' ? 'Cc' : 'Bcc'} error={wrongOf(draft[line])}>
      <Recipients
        label={line === 'cc' ? 'Cc' : 'Bcc'}
        value={draft[line]}
        onChange={(next) => change({ [line]: next })}
        text={typing[line]}
        onText={(text) => setTyping((was) => ({ ...was, [line]: text }))}
        suggest={suggest}
        inputRef={entered[line]}
      />
    </DraftLine>
  );
  const withSubject = what.kind !== 'reply' || draft.editSubject === true;
  const lines = (['cc', 'bcc'] as const).filter((line) => !(line === 'cc' ? draft.showCc : draft.showBcc));

  // Not a Form: Enter in To or Subject must not send.
  const fields = (
    <div
      className="contents"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        attach([...event.dataTransfer.files]);
      }}
      // A picture copied, or a file copied from the desktop: attached, as Gmail attaches what it cannot draw in plain text.
      onPaste={(event) => {
        if (event.clipboardData.files.length === 0) return;
        event.preventDefault();
        attach([...event.clipboardData.files]);
      }}
    >
      {scheduled?.sendAt ? (
        <p className="px-(--gutter) pt-3 text-sm text-muted-foreground">Scheduled for {dateTime(scheduled.sendAt)}. A change makes it a draft again.</p>
      ) : scheduled?.sendError ? (
        <p className="px-(--gutter) pt-3 text-sm text-muted-foreground">Not sent as scheduled: {scheduled.sendError}</p>
      ) : null}
      {fromLine || !folded || withSubject ? (
        <DraftLines>
          {fromLine}
          {folded ? null : (
            <DraftLine label="To" error={wrongOf(draft.to)}>
              <Recipients
                label="To"
                value={draft.to}
                onChange={(to) => change({ to })}
                text={typing.to}
                onText={(to) => setTyping((was) => ({ ...was, to }))}
                suggest={suggest}
                inputRef={toInput}
              />
              <AddLines
                lines={lines}
                onAdd={(line) => {
                  askFor(line);
                  change(line === 'cc' ? { showCc: true } : { showBcc: true });
                }}
              />
            </DraftLine>
          )}
          {draft.showCc && !folded ? lineFor('cc') : null}
          {draft.showBcc && !folded ? lineFor('bcc') : null}
          {withSubject ? (
            <DraftLine label="Subject">
              <Input bare aria-label="Subject" className="flex-1" value={draft.subject} onChange={(event) => change({ subject: event.target.value })} />
            </DraftLine>
          ) : null}
        </DraftLines>
      ) : null}
      {/* With the envelope, over the text, so they are in view however long the text is and never float under an empty one. */}
      <DraftFiles files={shown} onRemove={detach} />
      <DraftText
        ref={textField}
        aria-label="Message"
        className={inline ? 'min-h-48' : 'min-h-72'}
        value={draft.text}
        onChange={(event) => change({ text: event.target.value })}
        mentions={mentions}
      />
      {!trimmed || draft.quoted ? null : what.kind === 'reply' ? <Trimmed onShow={unfold} /> : <DraftSignature text={from.signature} onEdit={unfold} />}
    </div>
  );
  if (inline)
    return (
      <ReplyBox
        label={title}
        about={about}
        {...(folded
          ? {
              to: {
                names,
                lines,
                onOpen: (line) => {
                  askFor(line ?? 'to');
                  if (line) change(line === 'cc' ? { showCc: true } : { showBcc: true });
                  setUnfolded(true);
                },
              },
            }
          : {})}
        menu={what.kind === 'new' ? null : <AnswerKind what={what} draft={draft} subject={subject ?? ''} onSwitch={switchTo} onChange={change} />}
        actions={actions}
      >
        {fields}
      </ReplyBox>
    );
  return (
    <Panel narrow open onClose={onClose} title={title} actions={actions} focus={first}>
      {fields}
    </Panel>
  );
}
