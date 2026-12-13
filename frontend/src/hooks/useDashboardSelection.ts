import { useState } from 'react';

export function useDashboardSelection<T extends string>(name: string, options: readonly T[], fallback: T) {
  const key = `myvocab.dashboard.${name}`;
  const [selection, setSelection] = useState<T>(() => {
    try {
      const saved = window.localStorage.getItem(key);
      return options.find(option => option === saved) ?? fallback;
    } catch {
      return fallback;
    }
  });

  const select = (value: T) => {
    setSelection(value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The selection still works when storage is unavailable.
    }
  };

  return [selection, select] as const;
}
