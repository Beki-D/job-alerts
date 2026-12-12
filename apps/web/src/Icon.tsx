const PATHS: Record<string, string> = {
  jobs: 'M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 7h18v13H3zM3 12a24 24 0 0 0 18 0M12 12v3',
  applications: 'M14 3H4v18h16V11M13 14l8-8-3-3-8 8-1 4zM6 17h7',
  chat: 'M4 5h16v11H9l-5 4z',
  preferences: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  sources: 'M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16M5 19.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  refresh: 'M20 7V2l-3 3M4 17v5l3-3M20 7a9 9 0 0 0-16 1M4 17a9 9 0 0 0 16-1',
  search: 'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  check: 'M5 12l4 4L19 6',
  send: 'M12 19V5M6 11l6-6 6 6',
  dashboard: 'M3 3h8v8H3zM15 3h6v5h-6zM15 12h6v9h-6zM3 15h8v6H3z',
  bookmark: 'M5 3h14v19l-7-5-7 5z',
  pin: 'M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 1 1 14 0zM14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  close: 'M6 6l12 12M6 18L18 6',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  spark: 'M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z',
};

/** Line icons shared across the app; same set and stroke as the Job Hunt dashboard. */
export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? PATHS.jobs} />
    </svg>
  );
}
