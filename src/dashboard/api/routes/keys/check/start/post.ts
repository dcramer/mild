import { startKeyCheck } from '../../../../../security-key.ts';
import { KeyOptions } from '../../../../../types.ts';
import { nothing, self, write } from '../../../../route.ts';

export default write({
  path: '/api/keys/check/start',
  body: nothing,
  reply: KeyOptions,
  touches: self,
  beforeKey: true,
  run: async (ctx) => ({ options: { ...(await startKeyCheck(ctx)) } }),
});
