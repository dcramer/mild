'use client';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { type ComponentProps, useState } from 'react';
import { type Party, isAddress } from '@/lib/addresses.ts';
import { Input } from './field.tsx';
import { PeopleList, type Suggest, usePeopleFound, usePick } from './people-list.tsx';

/** A domain typed whole, which a rule's sender may be: `example.com`. */
const DOMAIN = /^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/**
 * An `Input` for one address, or whatever else is typed there (a domain): who it may be is listed under it as it is
 * typed, as `Recipients` lists them, and a pick, by the pointer or as `usePick` has the keys, is their address in the box. One it opens
 * on is not asked about until it is changed.
 */
export function AddressInput({
  value,
  onChange,
  suggest,
  onBlur,
  onKeyDown,
  ...input
}: {
  value: string;
  onChange: (value: string) => void;
  suggest: Suggest;
} & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type' | 'bare'>) {
  const [open, setOpen] = useState(false);
  const { people, forget } = usePeopleFound(open ? value : '', suggest);
  // Someone whose whole address is typed is nobody left to offer.
  const items = people.filter((p) => p.address.toLowerCase() !== value.trim().toLowerCase());
  const { root, take } = usePick({
    offered: open ? items : [],
    finished: isAddress(value) || DOMAIN.test(value.trim()),
    onPick: (who) => {
      onChange(who.address);
      setOpen(false);
      forget();
    },
  });
  return (
    <Autocomplete.Root
      items={items}
      mode="none"
      value={value}
      onValueChange={onChange}
      open={open && items.length > 0}
      onOpenChange={setOpen}
      {...root}
      itemToStringValue={(p: Party) => p.address}
    >
      <Autocomplete.Input
        // A phone's keyboard for addresses, as `Recipients` has.
        inputMode="email"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        {...input}
        onKeyDown={(event) => {
          if (!take(event)) onKeyDown?.(event);
        }}
        // Left while whom to offer is still being asked for, the box would open its list over what was pressed next.
        onBlur={(event) => {
          setOpen(false);
          forget();
          onBlur?.(event);
        }}
        render={<Input />}
      />
      <PeopleList />
    </Autocomplete.Root>
  );
}
