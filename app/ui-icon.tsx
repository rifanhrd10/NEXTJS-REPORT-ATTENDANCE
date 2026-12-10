import type { CSSProperties } from "react";

const paths = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  calendar: "M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M8 14h2 M14 14h2 M8 18h2",
  clock: "M12 8v4l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  store: "M3 10v11h18V10 M2 10l2-7h16l2 7 M2 10a3 3 0 0 0 5 2 3 3 0 0 0 5 0 3 3 0 0 0 5 0 3 3 0 0 0 5-2 M9 21v-6h6v6",
  chart: "M3 3v18h18 M7 14v3 M12 10v7 M17 6v11",
  check: "M5 12l4 4L19 6",
  "arrow-right": "M4 12h16 M14 6l6 6-6 6",
  "arrow-left": "M20 12H4 M10 6l-6 6 6 6",
  "chevron-right": "m9 5 7 7-7 7",
  "chevron-down": "m6 9 6 6 6-6",
  plus: "M12 5v14 M5 12h14",
  search: "M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  filter: "M4 7h16 M7 12h10 M10 17h4",
  download: "M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5",
  refresh: "M20 7v5h-5 M4 17v-5h5 M6 6a8 8 0 0 1 13 3l1 3 M4 12l1 3a8 8 0 0 0 13 3",
  logout: "M9 4H4v16h5 M10 12h11 M17 8l4 4-4 4",
  shield: "M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6l-9-4Z M8 12l3 3 5-6",
  briefcase: "M8 6V3h8v3 M3 6h18v15H3Z M3 11a20 20 0 0 0 18 0 M10 13h4",
  file: "M14 2H4v20h16V8l-6-6Z M14 2v6h6 M8 13h8 M8 17h5",
  settings: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2",
  location: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  close: "m6 6 12 12 M6 18 18 6",
  menu: "M4 6h16 M4 12h16 M4 18h16",
  leaf: "M20 3C8 2 2 8 5 15s16 6 15-12Z M4 21 15 10",
  wallet: "M3 6V4h16v4 M3 8h18v13H3V8Z M21 12h-6v5h6 M17 14.5h1",
  coffee: "M3 8h13v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8Z M16 8h2a3 3 0 0 1 0 6h-2 M6 2v3 M10 2v3 M14 2v3",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  edit: "m16 3 5 5-13 13H3v-5L16 3Z M13 6l5 5",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6",
  "eye-off": "M2 2l20 20 M10.6 10.6a2 2 0 0 0 2.8 2.8 M9.9 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a18.2 18.2 0 0 1-4.3 5.2 M6.6 6.6C4 8.3 2 12 2 12s3.5 7 10 7a10.4 10.4 0 0 0 5.4-1.5",
  lock: "M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4",
} as const;

export type UiIconName = keyof typeof paths;

export function UiIcon({ name, size = 20, className, style }: {
  name: UiIconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} style={style}><path d={paths[name]} /></svg>;
}
