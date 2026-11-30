'use client';
import { useSyncExternalStore } from 'react';
import { PHONE_LAYOUT } from '@/lib/motion.ts';

const watching = (layout: string) => (changed: () => void) => {
  const query = window.matchMedia(layout);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

const phone = watching(PHONE_LAYOUT);

/** Whether the page has its phone layout, for what a class cannot change: a press that selects there and opens wider. False on the server. */
export const usePhone = () =>
  useSyncExternalStore(
    phone,
    () => window.matchMedia(PHONE_LAYOUT).matches,
    () => false,
  );

/** Tailwind's `xl`. */
const WIDE = '(width >= 80rem)';
const wide = watching(WIDE);

/** Whether the screen is as wide as `xl`, for what is not drawn narrower rather than hidden: what it would ask Mild for. False on the server. */
export const useWide = () =>
  useSyncExternalStore(
    wide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
