import { useEffect, useState } from 'react';

const apply = (t) => {
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
};

export function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('rms-theme') || 'system');
  useEffect(() => {
    localStorage.setItem('rms-theme', theme);
    apply(theme);
  }, [theme]);
  const toggle = () => setTheme((t) => (document.documentElement.classList.contains('dark') && t !== 'light' ? 'light' : 'dark'));
  return { theme, setTheme, toggle };
}
