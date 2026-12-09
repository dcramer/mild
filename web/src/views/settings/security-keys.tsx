'use client';
import { Trash2Icon } from 'lucide-react';
import { api } from '@/lib/api/endpoints.ts';
import { useSecurityKeys, useSession } from '@/lib/api/reads.ts';
import { useAction } from '@/components/action.ts';
import { addKey, keysWork, withKey } from '@/lib/security-key.ts';
import { Ago, Button, DeleteButton, Failure, SettingRow, SettingsGroup, Sheet } from '@/system';

/**
 * Security keys: once there is one, Mild asks for it once a day and again just before a change that could send mail
 * away. The first is added straight after signing in with Google again, so a stolen session cannot add its own.
 */
export function SecurityKeys() {
  const { data, reload } = useSecurityKeys();
  const session = useSession();
  const { busy, error, run, settle } = useAction();
  if (!data) return null;
  const done = () => {
    reload();
    session.reload();
  };
  const here = data.keys.some((key) => key.here);
  const add = () => run(() => withKey(addKey, 'Adding another key'), done);
  const adding =
    here || data.mayAddFirst ? (
      <Button onClick={add} disabled={busy || !keysWork()}>
        Add key
      </Button>
    ) : (
      <Button href="/auth/login?for=key">Add key</Button>
    );
  return (
    <SettingsGroup
      title="Security keys"
      note="With a key, Mild asks for it once a day, and again before anything that could send your mail elsewhere. A key works only at the address you added it at."
    >
      <Sheet>
        {data.keys.map((key) => (
          <SettingRow
            key={key.id}
            title={key.here ? 'Security key' : `Security key for ${key.address}`}
            note={
              <>
                Added <Ago at={key.added} />
                {key.used ? (
                  <>
                    {' '}
                    · Last used <Ago at={key.used} />
                  </>
                ) : null}
              </>
            }
          >
            <DeleteButton
              question="Remove this security key?"
              action="Remove key"
              icon={<Trash2Icon aria-hidden />}
              says={
                data.keys.length === 1
                  ? 'It is your only key, so Mild stops asking for one, and nothing can forward your mail until you add another.'
                  : 'It no longer opens Mild.'
              }
              onDelete={() => settle(() => withKey(() => api.removeKey(key.id), 'Removing a key').then(done))}
            >
              Remove
            </DeleteButton>
          </SettingRow>
        ))}
        <SettingRow
          title={data.keys.length === 0 ? 'Add a security key' : 'Another key'}
          note={
            <>
              {here || data.mayAddFirst ? null : 'You sign in with Google again first.'}
              {keysWork() ? null : "This browser can't use security keys."}
              <Failure>{error}</Failure>
            </>
          }
        >
          {adding}
        </SettingRow>
      </Sheet>
    </SettingsGroup>
  );
}
