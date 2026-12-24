import { gmail } from '@googleapis/gmail';
import type { OAuth2Client } from 'google-auth-library';
import { validateFilter } from '../actions/filters.ts';
import type { Mailbox } from '../actions/mailbox.ts';
import { isAutoReply } from '../triage/features.ts';
import { BEFORE_MILD, calls, isConflict, isNotFound, labelKey } from './call.ts';
import type { Pace } from './quota.ts';

/** How many sent messages `hasWrittenTo` looks at, 20 units each: someone they write to is settled by the first, almost always. */
const SENT_LOOKED_AT = 10;

/** Gmail implementation of the Mailbox port. Deliberately has no forward, trash or delete. Calls are paced as `createGmailApi`'s are. */
export function createGmailMailbox(auth: OAuth2Client, pace: Pace): Mailbox {
  const client = gmail({ version: 'v1', auth });
  const userId = 'me';
  const call = calls(pace);
  let labelIdsByName: Map<string, string> | null = null;
  const listLabelIds = async () => {
    const data = await call('users.labels.list', 1, () => client.users.labels.list({ userId }));
    const labels = data.labels ?? [];
    // Labels made when Mild was Sift are renamed the first time a pass needs one, parents before what is under them.
    // The id stays, so the mail and filters that have one keep it.
    const taken = new Set(labels.flatMap((l) => (l.name ? [labelKey(l.name)] : [])));
    for (const label of labels.toSorted((a, b) => (a.name ?? '').length - (b.name ?? '').length)) {
      if (!label.id || !label.name || label.type !== 'user' || !BEFORE_MILD.test(label.name)) continue;
      const name = label.name.replace(BEFORE_MILD, 'mild');
      if (taken.has(labelKey(name))) continue;
      try {
        await call('users.labels.patch', 5, () => client.users.labels.patch({ userId, id: label.id!, requestBody: { name } }));
      } catch (error) {
        if (isConflict(error)) continue;
        throw error;
      }
      taken.add(labelKey(name));
      label.name = name;
    }
    return new Map(labels.flatMap((l) => (l.name && l.id ? [[labelKey(l.name), l.id] as const] : [])));
  };

  /** What went to `address`, newest first. */
  const sentTo = async (address: string, maxResults: number) => {
    // The address goes into a search query, so refuse anything that could change the query's meaning.
    if (!/^[^\s"'(){}<>:,]+@[^\s"'(){}<>:,]+$/.test(address)) throw new Error('address cannot be searched safely');
    const data = await call('users.messages.list', 5, () => client.users.messages.list({ userId, q: `in:sent to:${address}`, maxResults }));
    return { ids: (data.messages ?? []).flatMap((m) => (m.id ? [m.id] : [])), more: data.nextPageToken !== undefined && data.nextPageToken !== null };
  };

  return {
    async getLabelIds(messageId) {
      try {
        // `minimal` returns labels without headers or body and does not mark the message read.
        const data = await call('users.messages.get', 20, () => client.users.messages.get({ userId, id: messageId, format: 'minimal' }));
        return data.labelIds ?? [];
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async modifyLabels(messageId, change) {
      const data = await call('users.messages.modify', 5, () =>
        client.users.messages.modify({ userId, id: messageId, requestBody: { addLabelIds: change.add, removeLabelIds: change.remove } }),
      );
      return data.labelIds ?? [];
    },

    async ensureLabel(name) {
      labelIdsByName ??= await listLabelIds();
      const existing = labelIdsByName.get(labelKey(name));
      if (existing) return existing;
      try {
        const data = await call('users.labels.create', 5, () =>
          client.users.labels.create({ userId, requestBody: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' } }),
        );
        if (!data.id) throw new Error(`Gmail did not return an id for label ${name}`);
        labelIdsByName.set(labelKey(name), data.id);
        return data.id;
      } catch (error) {
        // Made since the list was read: by another pass, or by the person in Gmail.
        if (!isConflict(error)) throw error;
        labelIdsByName = await listLabelIds();
        const made = labelIdsByName.get(labelKey(name));
        if (made) return made;
        throw error;
      }
    },

    async hasSentTo(address) {
      return (await sentTo(address, 1)).ids.length > 0;
    },

    async hasWrittenTo(address, recorded) {
      const { ids, more } = await sentTo(address, SENT_LOOKED_AT);
      const known = ids.length > 0 ? await recorded(ids) : new Map<string, boolean>();
      if (ids.some((id) => known.get(id) === false)) return true;
      for (const id of ids.filter((i) => !known.has(i))) {
        const data = await call('users.messages.get', 20, () =>
          client.users.messages.get({ userId, id, format: 'metadata', metadataHeaders: ['Auto-Submitted'] }),
        );
        const header = data.payload?.headers?.find((h) => h.name?.toLowerCase() === 'auto-submitted')?.value;
        if (!isAutoReply({ 'auto-submitted': header ?? '' })) return true;
      }
      // Past what was looked at there may be something they wrote.
      return more;
    },

    async createFilter(filter) {
      // Checked here as well as by callers: nothing reaches Gmail's filter API unvalidated.
      const problems = validateFilter(filter);
      if (problems.length > 0) throw new Error(`Refusing to create filter: ${problems.join('; ')}`);
      const data = await call('users.settings.filters.create', 5, () =>
        client.users.settings.filters.create({ userId, requestBody: { criteria: filter.criteria, action: filter.action } }),
      );
      if (!data.id) throw new Error('Gmail did not return a filter id');
      return data.id;
    },

    async deleteFilter(filterId) {
      try {
        await call('users.settings.filters.delete', 5, () => client.users.settings.filters.delete({ userId, id: filterId }));
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    },

    async insertMessage(raw, labelIds) {
      const data = await call('users.messages.insert', 25, () =>
        client.users.messages.insert({
          userId,
          // Dated when Gmail takes it, so it sorts as the newest mail in the inbox.
          internalDateSource: 'receivedTime',
          requestBody: { raw: Buffer.from(raw).toString('base64url'), labelIds: [...labelIds] },
        }),
      );
      if (!data.id) throw new Error('Gmail did not return an id for the inserted message');
      return { id: data.id, labelIds: data.labelIds ?? [] };
    },

    async send({ raw, threadId }) {
      const data = await call('users.messages.send', 100, () =>
        // Through the upload address, which takes mail up to 35 MB; `raw` in the JSON body is refused past a few.
        client.users.messages.send({ userId, requestBody: threadId ? { threadId } : {}, media: { mimeType: 'message/rfc822', body: raw } }),
      );
      if (!data.id || !data.threadId) throw new Error('Gmail did not return an id for the sent message');
      return { id: data.id, threadId: data.threadId, labelIds: data.labelIds ?? [] };
    },

    async saveDraft({ raw, threadId, draftId }) {
      const requestBody = { message: threadId ? { threadId } : {} };
      const media = { mimeType: 'message/rfc822', body: raw };
      if (draftId)
        try {
          const data = await call('users.drafts.update', 15, () => client.users.drafts.update({ userId, id: draftId, requestBody, media }));
          if (data.id) return data.id;
        } catch (error) {
          // Sent or deleted in Gmail since: made again.
          if (!isNotFound(error)) throw error;
        }
      const data = await call('users.drafts.create', 10, () => client.users.drafts.create({ userId, requestBody, media }));
      if (!data.id) throw new Error('Gmail did not return an id for the draft');
      return data.id;
    },

    async deleteDraft(draftId) {
      try {
        await call('users.drafts.delete', 10, () => client.users.drafts.delete({ userId, id: draftId }));
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    },

    async hasDraft(draftId) {
      try {
        await call('users.drafts.get', 5, () => client.users.drafts.get({ userId, id: draftId, format: 'minimal' }));
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },

    async findByMessageId(messageId) {
      // It goes into a search query, so refuse anything that could change the query's meaning.
      if (!/^<[\w.-]+@[\w.-]+>$/.test(messageId)) throw new Error('message id cannot be searched safely');
      const data = await call('users.messages.list', 5, () =>
        client.users.messages.list({ userId, q: `rfc822msgid:${messageId}`, includeSpamTrash: true, maxResults: 1 }),
      );
      const [found] = data.messages ?? [];
      return found?.id && found.threadId ? { id: found.id, threadId: found.threadId } : null;
    },

    async listFilters() {
      const data = await call('users.settings.filters.list', 1, () => client.users.settings.filters.list({ userId }));
      return (data.filter ?? []).flatMap((f) => {
        if (!f.id) return [];
        const criteria: Record<string, string | number | boolean> = {};
        for (const [key, value] of Object.entries(f.criteria ?? {})) {
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') criteria[key] = value;
        }
        return [
          {
            id: f.id,
            criteria,
            action: {
              addLabelIds: f.action?.addLabelIds ?? [],
              removeLabelIds: f.action?.removeLabelIds ?? [],
              ...(f.action?.forward ? { forward: f.action.forward } : {}),
            },
          },
        ];
      });
    },
  };
}
