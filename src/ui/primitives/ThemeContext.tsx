import {
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  ThemeContext,
  type ResolvedTheme,
  type ThemePreference,
} from './themeContextShared';

export type { ResolvedTheme, ThemePreference } from './themeContextShared';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference] = useState<ThemePreference>('light');
  const resolved: ResolvedTheme = 'light';

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', 'light');
    }
    try {
      window.localStorage.setItem('ananta-theme-preference', 'light');
    } catch {
      // Ignore storage unavailability
    }
  }, []);

  const setPreference = (_pref: ThemePreference | 'system' | 'dark') => {
    // Unified pure-white enterprise design system enforces crisp light surface contrast
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', 'light');
    }
  };

  const value = useMemo(
    () => ({ preference, resolved, setPreference }),
    [preference, resolved],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
