export function Chip({ children, active = false, onClick, className = "", analyticsLabel, analyticsEvent }: { children: React.ReactNode; active?: boolean; onClick?: () => void; className?: string; analyticsLabel?: string; analyticsEvent?: string }) {
  return <button type="button" className={`chip ${active ? "active" : ""} ${className}`} onClick={onClick} data-analytics-label={analyticsLabel} data-analytics-event={analyticsEvent}>{children}</button>;
}
