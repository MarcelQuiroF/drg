export function Icon({ name, size = 20 }: { name: "users" | "clock" | "book" | "dice" | "map" | "search" | "calendar" | "food" | "close" | "chevron"; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    users: <><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3.4 2.4-6 6-6s6 2.6 6 6M16 4.5a3 3 0 0 1 0 5.8M17 14c2.5.4 4 2.5 4 5" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    book: <><path d="M4 5.5A3.5 3.5 0 0 1 7.5 2H11v17H7.5A3.5 3.5 0 0 0 4 22zM20 5.5A3.5 3.5 0 0 0 16.5 2H13v17h3.5A3.5 3.5 0 0 1 20 22z" /></>,
    dice: <><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="8" cy="8" r="1" fill="currentColor" /><circle cx="16" cy="16" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
    map: <><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18" /></>,
    food: <><path d="M7 3v8M4 3v5c0 2 1 3 3 3s3-1 3-3V3M7 11v10M16 3c3 2 3 7 0 9v9M16 3v9" /></>,
    close: <><path d="m5 5 14 14M19 5 5 19" /></>,
    chevron: <><path d="m8 10 4 4 4-4" /></>,
  };
  return <svg aria-hidden="true" className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
