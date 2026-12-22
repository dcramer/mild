'use client';
import { Trash2Icon } from 'lucide-react';
import { useAction } from '@/components/action.ts';
import { api } from '@/lib/api/endpoints.ts';
import { useAgents } from '@/lib/api/reads.ts';
import { AGENT_DOES } from '@/lib/words.ts';
import { Ago, Copyable, DeleteButton, SettingRow, SettingsGroup, Sheet } from '@/system';

const does = Object.fromEntries(AGENT_DOES);

/** The agents the person let use Mild as them, and the address another connects by (docs/mcp.md). */
export function Agents() {
  const { data, reload } = useAgents();
  const { settle } = useAction();
  if (!data) return null;
  return (
    <SettingsGroup title="Agents" note="Let an agent such as Claude use Mild as you. What it may do, you choose as it connects.">
      <Sheet>
        {data.agents.map((agent) => (
          <SettingRow
            key={agent.id}
            title={agent.name}
            note={
              <>
                {does[agent.scopes.includes('change') ? 'change' : 'read']} · {agent.host} · Last used <Ago at={agent.used} />
              </>
            }
          >
            <DeleteButton
              question={`Remove ${agent.name}?`}
              action="Remove agent"
              icon={<Trash2Icon aria-hidden />}
              says="It loses access at once. What it already read, it may have kept."
              onDelete={() => settle(() => api.removeAgent(agent.id).then(reload))}
            >
              Remove
            </DeleteButton>
          </SettingRow>
        ))}
        <SettingRow
          title="Connect an agent"
          note={
            <div className="flex flex-col gap-2">
              <p>Add this to it as an MCP server.</p>
              <Copyable value={`${window.location.origin}/api/mcp`} label="address" />
            </div>
          }
        />
      </Sheet>
    </SettingsGroup>
  );
}
