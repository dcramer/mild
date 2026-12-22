'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * Whether what sticks to the top of the screen has reached it, by `mark`, an element left where it would have been: true
 * once that has scrolled out.
 */
export function usePinned() {
  const [pinned, setPinned] = useState(false);
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const seen = new IntersectionObserver(([entry]) => setPinned(!!entry && !entry.isIntersecting && entry.boundingClientRect.top < 0));
    if (mark.current) seen.observe(mark.current);
    return () => seen.disconnect();
  }, []);
  return [pinned, mark] as const;
}
