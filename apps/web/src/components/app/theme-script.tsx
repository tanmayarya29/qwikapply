'use client';

// Runs before first paint so the saved (or system) theme never flashes.
const themeScript = `try{var t=localStorage.getItem('qa-theme');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.classList.toggle('dark',d)}catch(e){}`;

/**
 * Server render: a normal, blocking inline script (this is the one that sets the theme).
 * Browser render: the same element marked as inert data, because React 19 warns ("Encountered a script tag
 * while rendering React component") when it client-renders an executable <script>. The browser never
 * re-executes a script that React re-creates, so nothing is lost; the attribute difference is expected.
 */
export function ThemeScript() {
  return (
    <script
      suppressHydrationWarning
      type={typeof window === 'undefined' ? undefined : 'application/json'}
      dangerouslySetInnerHTML={{ __html: themeScript }}
    />
  );
}
