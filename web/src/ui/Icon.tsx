const PATHS: Record<string, string> = {
  qr: 'M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M15 15h3v3h3v3m0-7v-1m-6 8h1 M12 4v1m0 4v3m-8 0h4m9 0h1',
  arrow: 'M4 12h16 M13 5l7 7-7 7',
  upRight: 'M6 18 18 6 M6 6h12v12',
  help: 'M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20 M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3 M12 17h.01',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  ear: 'M6 9a6 6 0 1 1 12 0c0 3-2 4.5-3 5.5S13.5 17 13 19a3 3 0 0 1-5.5 1 M9 9a3 3 0 0 1 6 0',
  wheel: 'M11 4.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z M10 7v6h6l3 5 M10 10h5 M8.5 10.5A5.5 5.5 0 1 0 15 18',
  hand: 'M8 13V5.5a1.5 1.5 0 0 1 3 0V12 M11 11V4.5a1.5 1.5 0 0 1 3 0V12 M14 11.5V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 8-7 8-3 0-4.5-1.5-6-4l-1.8-3.2a1.5 1.5 0 0 1 2.5-1.6L8 14',
  home: 'M3 11 12 4l9 7 M5 10v10h5v-6h4v6h5V10',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z M5 11a7 7 0 0 0 14 0 M12 18v3',
  stop: 'M6 6h12v12H6z',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z M19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7 7 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7 7 0 0 0 1.7-1l2.4 1 2-3.4-2-1.6Z',
  camera: 'M4 7h3l2-2.5h6L17 7h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z M4 19a2 2 0 0 1 2-2h13v4H6 M8 7h7',
  memory: 'M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11Z M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  smile: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2 M9 9.5h.01 M15 9.5h.01',
  card: 'M3 6h18v12H3z M3 10h18 M7 15h4',
  chat: 'M4 5h16v11H9l-5 4V5Z M8 9h8 M8 12h5',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z M10 20a2 2 0 0 0 4 0',
  video: 'M3 6h12v12H3z M15 10l6-3v10l-6-3',
  cursor: 'M5 3l14 7-6 2-2 6L5 3Z',
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6Z M9 4v14 M15 6v14',
  dots: 'M8 5h.01 M16 5h.01 M8 12h.01 M16 12h.01 M8 19h.01 M16 19h.01',
  back: 'M15 5l-7 7 7 7',
  phone: 'M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2Z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12 M18 6 6 18',
  play: 'M7 4.5v15l12-7.5-12-7.5Z',
  pause: 'M7 5h3v14H7z M14 5h3v14h-3z',
  plus: 'M12 5v14 M5 12h14',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  share: 'M12 3v12 M7 8l5-5 5 5 M5 14v6h14v-6',
  download: 'M12 3v12 M7 10l5 5 5-5 M5 21h14',
  alert: 'M12 3 2 20h20L12 3Z M12 10v4 M12 17h.01',
  sound: 'M4 9v6h4l5 4V5L8 9H4Z M16.5 8.5a5 5 0 0 1 0 7 M19 6a8.5 8.5 0 0 1 0 12',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z M12 11.5a.5.5 0 1 0 0 1 .5.5 0 0 0 0-1Z',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z M4 21a8 8 0 0 1 16 0',
  repeat: 'M17 2l3 3-3 3 M4 11V9a4 4 0 0 1 4-4h12 M7 22l-3-3 3-3 M20 13v2a4 4 0 0 1-4 4H4',
  pin: 'M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z M12 7v4 M12 13.5h.01',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M6 15V9a3 3 0 0 1 3-3h7 M18 9v6a3 3 0 0 1-3 3H8',
  chevron: 'M9 5l7 7-7 7',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z M12 11v5 M12 7.5h.01',
  wave: 'M3 12h2l2-6 3 12 3-15 3 15 2-6h3'
};

export function Icon({ name, size = 22, className, title }: { name: string; size?: number; className?: string; title?: string }) {
  const d = PATHS[name] ?? PATHS.info;
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {d.split(' M').map((seg, i) => <path key={i} d={(i ? 'M' : '') + seg} />)}
    </svg>
  );
}
