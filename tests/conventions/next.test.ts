import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The repository's own files, committed or not yet, without what is built or installed. */
const OWN = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => file && existsSync(file));
const CODE = OWN.filter((file) => /\.(ts|tsx|js|mjs|cjs)$/.test(file));

describe('Next.js answers nothing that skips the API', () => {
  it('holds no Server Action, which would be an endpoint outside the session, Host and same-origin checks', () => {
    const actions = CODE.filter((file) => /['"]use server['"]/.test(readFileSync(file, 'utf8')));
    expect(actions).toEqual([]);
  });

  it('hands every request under /api/ and /auth/ to Mild, with no route handler of its own beside the ones that do', () => {
    // Workflow writes its own routes into app/.well-known/workflow at build, which .gitignore leaves out of OWN.
    const handlers = OWN.filter((file) => file.startsWith('app/') && /\/route\.(ts|tsx|js)$/.test(file));
    expect(handlers.toSorted()).toEqual([
      'app/.well-known/oauth-authorization-server/route.ts',
      'app/.well-known/oauth-protected-resource/[[...path]]/route.ts',
      'app/api/[...path]/route.ts',
      'app/api/cron/route.ts',
      'app/auth/[...path]/route.ts',
    ]);
  });
});

it('names no NEXT_PUBLIC_ variable, which Next.js would write into the JavaScript it sends the browser', () => {
  const PUBLIC = /NEXT_PUBLIC_/;
  const named = OWN.filter((file) => !file.endsWith('.md') && file !== 'tests/conventions/next.test.ts' && PUBLIC.test(readFileSync(file, 'utf8')));
  expect(named).toEqual([]);
});
