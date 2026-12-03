import { useMemo } from 'react';
import { useRemote } from './ui';
import { message } from './api';

/** A malformed response is a visible read error, never a partially writable form. */
export function useContentRead<T>(path: string, parse: (value: unknown) => T) {
  const remote = useRemote<unknown>(path);
  const checked = useMemo(() => {
    if (remote.data === null) return { data: null, error: '' };
    try { return { data: parse(remote.data), error: '' }; }
    catch (error) { return { data: null, error: message(error) }; }
  }, [remote.data, parse]);
  return { ...remote, data: checked.data, error: remote.error || checked.error };
}
