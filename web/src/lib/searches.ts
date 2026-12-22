/** What a list's search says it looks through, by the list's section, and what else in the address a new search undoes. */
export const SEARCHES = {
  '': { placeholder: 'Search senders and subjects' },
  inbox: { placeholder: 'Search mail' },
  sent: { placeholder: 'Search sent' },
  archive: { placeholder: 'Search archive' },
  spam: { placeholder: 'Search spam' },
  contacts: { placeholder: 'Search contacts', also: { page: '' } },
  activity: { placeholder: 'Search subject or sender', also: { page: '' } },
  rules: { placeholder: 'Search senders, domains and labels' },
} as const satisfies Record<string, { placeholder: string; also?: Record<string, string> }>;
