import { useEffect, useRef } from 'react';

/** Runs the callback of the last render when the component goes away. */
export function useUnmount(callback: () => void) {
  const latest = useRef(callback);
  const isMounted = useRef(false);
  useEffect(() => {
    latest.current = callback;
  });
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      // In development React takes the component away and brings it back at once, to find mistakes
      queueMicrotask(() => {
        if (!isMounted.current) latest.current();
      });
    };
  }, []);
}
