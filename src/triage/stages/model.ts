import type { Facts } from '../facts.ts';
import type { Standing } from '../standing.ts';
import { type RuleHit, describeRule, ruleOutcome } from './rules.ts';
import type { Shot } from '../fewshot.ts';
import { type Decision, LEAVE_IN_INBOX, type Label, type MessageFacts, type Stage, type Unfinished, type Usage, SURE, labelled } from '../types.ts';

/** Everything the model is shown about one message. Gathered by deterministic code, never by the model. */
export interface Evidence {
  facts: MessageFacts;
  known: Facts;
  /** Plain text of the message, truncated. Null if it could not be fetched. Untrusted. */
  body: string | null;
  sender: {
    /** Messages Mild has recorded from this address, including this one. */
    messagesSeen: number;
    /** Whether the account owner has ever written to this address. Null if that could not be checked. */
    userHasWritten: boolean | null;
    /** How the owner regards them, and why. Absent when it was not worked out. */
    standing?: { standing: Standing; why: string };
    /** What the owner said their earlier mail was, by an answer or a rule, by label id, most first. Never a model's guess. */
    ownerLabels?: { id: string; messages: number }[];
    /** How many of their earlier messages the owner answered for, and of those, how many they kept and how many under each label they moved out of the inbox. */
    ownerMoved?: { answers: number; kept: number; labels: { id: string; messages: number }[] };
    /** What the owner answered for their earlier mail under this message's sender name, by label id, most first. */
    underName?: { id: string; messages: number }[];
    firstSeenAt?: number | null;
  };
  /** The same for everyone at the sender's domain. Absent for a domain anyone can get an address at. */
  domain?: { messages: number; senders: number; standing: Standing; why: string; ownerLabels: { id: string; messages: number }[] };
  /**
   * The earlier messages of its conversation still in the inbox, which hiding it would take too: whether the owner has
   * written to any of their other senders, null if that could not be checked. Absent when there are none.
   */
  conversation?: { writtenTo: boolean | null };
  /** The owner's rule for this sender's mail that meets a condition in words, for the model to say whether this does. */
  prior?: { labelId: string; labelName: string; when: string };
}

export const UNSURE = 'unsure';

/**
 * Answers the owner must have moved a sender's mail out of the inbox under a label, and the share of all their answers for
 * that sender those must be, before having written to the sender stops holding that label's mail back. One answer is
 * about one message; several that agree are what the owner does with this sender's mail.
 */
const MOVED_AFTER = 3;
const MOVED_SHARE = 0.8;

/**
 * How many of this sender's messages the owner moved out of the inbox under `labelId`, when that is what they do with its
 * mail; else 0. For a label with a digest, which shows a miss the next morning, that is weighed only against the mail they
 * kept; for one that hides mail with nothing to show it, against everything else they said too.
 */
function ownerMoves(moved: Evidence['sender']['ownerMoved'], labelId: string, digest: boolean): number {
  const n = moved?.labels.find((l) => l.id === labelId)?.messages ?? 0;
  const of = digest ? n + (moved?.kept ?? 0) : (moved?.answers ?? 0);
  return n >= MOVED_AFTER && n >= MOVED_SHARE * of ? n : 0;
}

/** An address that says nobody reads what is sent to it. Not `notifications@` or `support@`, which people do write to. */
const NO_REPLY = /^(?:no|do[-_.]?not)[-_.]?reply(?:[-_.+]|$)/i;
const nobodyReads = (address: string) => NO_REPLY.test(address.slice(0, address.lastIndexOf('@')));

export interface Verdict {
  /** A label's id, or `unsure`. */
  label: string;
  reason: string;
  /** 0 to 1, as reported by the model. Not calibrated. */
  confidence?: number;
  usage?: Usage;
}

const STATUS: Record<number, string> = {
  400: 'bad request',
  401: 'not signed in',
  402: 'payment required',
  403: 'forbidden',
  404: 'not found',
  408: 'timeout',
  413: 'request too large',
  429: 'rate limited',
  500: 'server error',
  502: 'bad gateway',
  503: 'unavailable',
  504: 'gateway timeout',
  529: 'overloaded',
};

/**
 * What went wrong with a call to the model, as a status and a kind. Never the provider's own words, which
 * are kept out of run records and logs: they can quote the request, and the request is the mail.
 */
export function describeFailure(error: unknown): string {
  const fields = (error ?? {}) as { status?: unknown; statusCode?: unknown };
  const text = error instanceof Error ? error.message : String(error);
  const status =
    [fields.statusCode, fields.status].find((s): s is number => typeof s === 'number') ??
    Number(/^(\d{3})\b|\((\d{3})\)|\bstatus(?: code)?:? (\d{3})\b/i.exec(text)?.slice(1).find(Boolean));
  if (status >= 400 && status < 600) return `HTTP ${status} ${STATUS[status] ?? (status < 500 ? 'refused' : 'server error')}`;
  if (/timed? ?out|ETIMEDOUT/i.test(text)) return 'timeout';
  if (/abort/i.test(text)) return 'aborted';
  if (/ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|network|connection error|socket/i.test(text)) return 'network error';
  if (/content.?filter|sensitive|refus/i.test(text)) return 'refused by the provider';
  return 'provider error';
}

/** The call failed or its answer was unusable. Not the model's `unsure`: the message is asked about again later. */
export interface JudgeFailure {
  /** A status and kind (`describeFailure`), never the provider's text. */
  failed: string;
  /** A call that answered unusably was still billed. */
  usage?: Usage;
  /** The model answered, but with no verdict Mild could use: a failure of this message, not of the provider. */
  unusable?: true;
}

/** Port for the model. */
export type Judge = (input: JudgeInput) => Promise<Verdict | JudgeFailure>;

export interface JudgeInput {
  evidence: Evidence;
  labels: readonly Label[];
  /** Mail the owner labelled before, shown to the model as examples. Already chosen and cut to size. */
  examples?: readonly Shot[];
  /** The rule whose condition in words the call checks, so the rule's cost can be told apart. */
  checks?: string;
}

interface ModelStageDeps {
  gather: (facts: MessageFacts) => Promise<Evidence>;
  /** The rule whose condition in words the model is to check, if any (`conditionRule`). It always has a label. */
  prior?: (facts: MessageFacts) => (RuleHit & { label: Label; rule: { when: string } }) | null;
  judge: Judge;
  labels: readonly Label[];
  /** Port for the labelled examples to show with this message, already chosen (`pickShots`) and cut to size. Omitted: none are shown. */
  examples?: (facts: MessageFacts) => Promise<readonly Shot[]>;
}

/**
 * The inference tier. The model has no tools and takes no action: it reads the evidence and names a
 * label. What happens next is that label's action, and two protections apply whatever the model says.
 */
export function modelStage(deps: ModelStageDeps): Stage<Decision | Unfinished> {
  return {
    name: 'model',
    async decide(facts) {
      const prior = deps.prior?.(facts) ?? null;
      const gathered = await deps.gather(facts);
      const evidence: Evidence = prior ? { ...gathered, prior: { labelId: prior.label.id, labelName: prior.label.name, when: prior.rule.when } } : gathered;
      const examples = deps.examples ? await deps.examples(facts) : [];
      const verdict = await deps.judge({
        evidence,
        labels: deps.labels,
        ...(examples.length > 0 ? { examples } : {}),
        ...(prior ? { checks: prior.rule.id } : {}),
      });
      if ('failed' in verdict) return { unfinished: verdict.failed };

      const base = {
        subscription: 'preserve' as const,
        stage: 'model' as const,
        ...(verdict.confidence === undefined ? {} : { confidence: verdict.confidence }),
      };
      // The model found the owner's condition met: the rule's outcome applies. A rule that waits for a label is applied
      // once the label is settled, by `settle`.
      if (prior && (verdict.confidence ?? 0) >= SURE && verdict.label === prior.label.id && !prior.rule.learned)
        return { ...base, ...ruleOutcome(prior), reason: `rule: ${describeRule(prior)}. ${verdict.reason}` };

      const label = deps.labels.find((l) => l.id === verdict.label);
      // `unsure`, or a label that does not exist: the model could not place it, so the user decides.
      if (!label)
        return {
          ...base,
          disposition: 'review',
          reason: verdict.label === UNSURE ? verdict.reason : `model named an unknown label: ${verdict.reason}`,
        };

      const outcome = labelled(label);
      const hides = outcome.disposition === 'archive' || outcome.disposition === 'spam';
      // Mail from someone the user has written to is not hidden on a model's word alone (unknown counts as yes),
      // only where the owner's own answers already move this sender's mail of this label out of the inbox. Having written
      // to an address nobody reads says nothing, but only a digest, where the mail is seen anyway, goes by that.
      const digest = outcome.digest ?? false;
      const written = hides && evidence.sender.userHasWritten !== false && !(digest && nobodyReads(evidence.facts.from.address));
      const moves = written ? ownerMoves(evidence.sender.ownerMoved, label.id, digest) : 0;
      if (written && moves === 0) {
        const why = evidence.sender.userHasWritten === null ? 'could not check whether you have written to this sender' : 'you have written to this sender';
        return {
          ...base,
          disposition: 'review',
          labelId: label.id,
          ...(label.gmailLabel ? { gmailLabel: label.gmailLabel } : {}),
          reason: `${label.name}, but ${why}: ${verdict.reason}`,
        };
      }

      // Nor is a reply in a conversation the owner has taken part in, whoever sent it.
      if (hides && evidence.known.ownerInThread)
        return {
          ...base,
          disposition: 'review',
          labelId: label.id,
          ...(label.gmailLabel ? { gmailLabel: label.gmailLabel } : {}),
          reason: `${label.name}, but you have written in this thread: ${verdict.reason}`,
        };

      // Nor one that would take with it earlier mail from someone the owner has written to.
      if (hides && evidence.conversation && evidence.conversation.writtenTo !== false) {
        const why =
          evidence.conversation.writtenTo === null
            ? 'could not check whether you have written to the senders of the earlier messages in this conversation'
            : 'an earlier message in this conversation is from someone you have written to';
        return {
          ...base,
          disposition: 'review',
          labelId: label.id,
          ...(label.gmailLabel ? { gmailLabel: label.gmailLabel } : {}),
          reason: `${label.name}, but ${why}: ${verdict.reason}`,
        };
      }

      // Unsure, it asks, except about leaving the mail where it is: a wrong guess there hides nothing.
      if ((verdict.confidence ?? 0) < SURE && label.id !== LEAVE_IN_INBOX)
        return {
          ...base,
          disposition: 'review',
          labelId: label.id,
          ...(label.gmailLabel ? { gmailLabel: label.gmailLabel } : {}),
          reason: `${label.name}, but not sure enough to act on it: ${verdict.reason}`,
        };

      const despite = moves > 0 ? `, as you moved ${moves} of their ${label.name} out of your inbox` : '';
      return { ...base, ...outcome, reason: `${label.name}${despite}: ${verdict.reason}` };
    },
  };
}
