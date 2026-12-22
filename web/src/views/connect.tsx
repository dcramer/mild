'use client';
import { useState } from 'react';
import { useAction } from '@/components/action.ts';
import { api } from '@/lib/api/endpoints.ts';
import { useAgentAsking } from '@/lib/api/reads.ts';
import { useHere } from '@/lib/params.ts';
import { withKey } from '@/lib/security-key.ts';
import { AGENT_DOES, type AgentDoes } from '@/lib/words.ts';
import { Button, ChoiceGroup, Entry, Failure, Loading } from '@/system';
import { Gate } from '@/views/gate.tsx';

/** Where an agent sends the person who is connecting it: who is asking, and whether to let it in (docs/mcp.md). */
export function Connect() {
  const here = useHere();
  const [, query = ''] = here.split('?');
  return (
    <Gate
      back={here}
      opening={
        <Entry>
          <Loading rows={3} />
        </Entry>
      }
    >
      {() => (query ? <Asking query={query} /> : <Nobody />)}
    </Gate>
  );
}

function Nobody() {
  return (
    <Entry>
      <p className="statement">Nothing is asking to connect.</p>
      <p className="text-muted-foreground">Start from the agent, with the address in Mild's Settings.</p>
      <div>
        <Button size="lg" href="/?settings=1">
          Open Settings
        </Button>
      </div>
    </Entry>
  );
}

const NOTES: Record<AgentDoes, string> = {
  read: 'Your mail, rules, labels and what Mild did.',
  change: 'It can also answer and archive mail, and change rules and labels. Mail it reads could trick it into a change you never asked for.',
};

function Asking({ query }: { query: string }) {
  const { data: agent, error } = useAgentAsking(query);
  const [access, setAccess] = useState<AgentDoes>('read');
  const { busy, error: failed, run } = useAction();
  if (!agent)
    return (
      <Entry>
        {error ? (
          <>
            <p className="statement">This agent can't connect.</p>
            <Failure>{error}</Failure>
          </>
        ) : (
          <Loading rows={3} />
        )}
      </Entry>
    );
  const answer = (given: AgentDoes | null) =>
    run(async () => {
      const { to } = await withKey(
        () => api.answerAgent(Object.fromEntries(new URLSearchParams(query)), given && (given === 'change' ? ['read', 'change'] : ['read'])),
        `Connecting ${agent.name}`,
      );
      window.location.assign(to);
    });
  return (
    <Entry>
      <p className="statement">Connect {agent.name}?</p>
      <p className="text-muted-foreground">
        It is from {agent.host}
        {agent.local ? ', and says it is running on this computer. Mild can’t check that, so connect it only if you just started this yourself.' : '.'}
        {agent.local || agent.redirect === agent.host ? null : ` You go back to ${agent.redirect} next.`}
      </p>
      {agent.scopes.includes('change') ? (
        <ChoiceGroup label="What it can do" value={access} options={AGENT_DOES} notes={NOTES} disabled={busy} onChange={(next) => next && setAccess(next)} />
      ) : (
        <p>It can look at your mail, rules, labels and what Mild did, and change nothing.</p>
      )}
      <p className="text-muted-foreground">It can never send, forward or delete mail. What it reads leaves Mild.</p>
      <Failure>{failed}</Failure>
      <div className="flex flex-wrap gap-3">
        <Button variant="mark" size="lg" busy={busy} onClick={() => answer(access)}>
          Connect
        </Button>
        <Button size="lg" disabled={busy} onClick={() => answer(null)}>
          Cancel
        </Button>
      </div>
    </Entry>
  );
}
