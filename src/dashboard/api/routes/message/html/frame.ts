import { z } from 'zod';
import { storedHtml } from '../../../../queries/messages.ts';
import { frameNote, mailDocument } from '../../../../mail-html.ts';
import { frame } from '../../../route.ts';

export default frame({
  path: '/api/message/html',
  /** `account`: the mailbox the message is in (`/api/message`). `images`: the reader pressed Show images. */
  query: z.object({ id: z.string().default(''), account: z.string().default(''), images: z.literal('1').optional() }),
  run: async ({ db }, scope, { id, account, images }) => {
    const stored = await storedHtml(db, scope, id, account);
    return stored === null
      ? { status: 404, html: frameNote('Mild does not hold this message’s HTML.') }
      : { status: 200, html: mailDocument(stored.html, images === '1', stored.pictures, stored.forward), images: images === '1' };
  },
});
