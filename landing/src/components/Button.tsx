export function Button({ children, variant = "primary", onClick, disabled = false, type = "button", className = "", analyticsLabel, analyticsEvent }: { children: React.ReactNode; variant?: "primary" | "secondary" | "quiet"; onClick?: () => void; disabled?: boolean; type?: "button" | "submit"; className?: string; analyticsLabel?: string; analyticsEvent?: string }) {
  return <button type={type} disabled={disabled} onClick={onClick} className={`button ${variant} ${className}`} data-analytics-label={analyticsLabel} data-analytics-event={analyticsEvent}>{children}</button>;
}
