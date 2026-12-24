export function Star({ small = false }: { small?: boolean }) {
  return <span className={`star ${small ? "starSmall" : ""}`} aria-hidden="true"><span>✦</span></span>;
}
