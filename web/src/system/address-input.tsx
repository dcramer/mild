'use client';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { type ComponentProps, useState } from 'react';
import type { Party } from '@/lib/addresses.ts';
import { Input } from './field.tsx';
import { PeopleList, type Suggest, useFound } from './people-list.tsx';

/**
 * An `Input` for one address, or whatever else is typed there (a domain): who it may be is listed under it as it is
 * typed, as `Recipients` lists them, and a pick, by the keys or the pointer, is their address in the box. One it opens
 * on is not asked about until it is changed.
 */
export function AddressInput({
  value,
  onChange,
  suggest,
  onBlur,
  ...input
}: {
  value: string;
  onChange: (value: string) => void;
  suggest: Suggest;
} & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type' | 'bare'>) {
  const [open, setOpen] = useState(false);
  const [found, forget] = useFound(open ? value : '', suggest);
  // Someone whose whole address is typed is nobody left to offer.
  const items = value.trim() === '' ? [] : found.filter((p) => p.address.toLowerCase() !== value.trim().toLowerCase());
  return (
    <Autocomplete.Root
      items={items}
      mode="none"
      value={value}
      onValueChange={onChange}
      open={open && items.length > 0}
      onOpenChange={setOpen}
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
