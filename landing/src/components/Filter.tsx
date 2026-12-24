import { Chip } from "./Chip";

export function Filter({ label, options, value, onChange, suffix = "" }: { label: string; options: string[]; value: string; onChange: (value: string) => void; suffix?: string }) {
  return <div className="filter"><span>{label}</span><div className="scrollChips">{options.map((option) => <Chip key={option} active={value === option} onClick={() => onChange(option)} analyticsEvent="clic_filtro_juegos" analyticsLabel={`Filtro de juegos: ${label} - ${option}`}>{option}{option !== "Todos" && option !== "Todas" ? suffix : ""}</Chip>)}</div></div>;
}
