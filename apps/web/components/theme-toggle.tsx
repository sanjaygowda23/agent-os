'use client';

import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';

const STORAGE_KEY = 'agent-os.theme';

/**
 * Light/dark switch.
 *
 * The class is applied by an inline script in the root layout before first
 * paint, so this component only has to stay in sync with what is already on
 * the page — it never decides the theme on mount, which is what causes the
 * flash people notice.
 */
export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains('dark'));
    setReady(true);
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? 'dark' : 'light');
    } catch {
      // Private browsing. The toggle still works for this session.
    }
  };

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={toggle}
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={dark ? 'Light theme' : 'Dark theme'}
    >
      {/* Render nothing until mounted so server and client markup agree. */}
      {ready ? dark ? <Sun /> : <Moon /> : <span className="size-4" />}
    </Button>
  );
}
