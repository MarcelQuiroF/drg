export type Difficulty = "Fácil" | "Medio" | "Medio-difícil" | "Difícil" | "[por confirmar]";

export type Game = {
  name: string;
  image: string;
  rulesUrl: string | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  players: string;
  minMinutes: number | null;
  maxMinutes: number | null;
  time: string;
  difficulty: Difficulty;
  genres: string[];
  age: string;
  description: string;
};

export type MenuItem = {
  category: string;
  name: string;
  description: string;
  price: string;
  detail: string;
};

export type CatalogLoadResult = {
  games?: Game[];
  menu?: MenuItem[];
  gamesError?: unknown;
  menuError?: unknown;
};

// Forma de la respuesta de GET /api/v1/publico/catalogo (docs/03_diseno/endpoints.md, #218).
type ApiGame = {
  nombre: string;
  imagen: string | null;
  enlace: string | null;
  jugadores_min: number | null;
  jugadores_max: number | null;
  tiempo_min: number | null;
  tiempo_max: number | null;
  dificultad: "FACIL" | "MEDIO" | "MEDIO_DIFICIL" | "DIFICIL" | null;
  edad_minima: number | null;
  generos: string[];
  descripcion: string | null;
};
type ApiMenuItem = {
  categoria: string | null;
  nombre: string;
  descripcion: string | null;
  precio: string;
  disponible: boolean;
};
type ApiCatalog = { juegos: ApiGame[]; menu: ApiMenuItem[] };

const PENDING = "Por confirmar";
const REQUEST_TIMEOUT_MS = 10_000;
const NO_CATEGORY = "Otros";

// La base guarda la dificultad como código; la página la muestra con las palabras de siempre.
const DIFFICULTY_LABEL: Record<string, Difficulty> = {
  FACIL: "Fácil",
  MEDIO: "Medio",
  MEDIO_DIFICIL: "Medio-difícil",
  DIFICIL: "Difícil",
};

function range(min: number | null, max: number | null, unit = ""): string {
  if (min === null && max === null) return PENDING;
  const low = min ?? max;
  const high = max ?? min;
  return `${low === high ? low : `${low} - ${high}`}${unit}`;
}

// "50.00" -> "50 Bs." (el formato que ya usaba la página); con centavos conserva los dos decimales.
function formatPrice(value: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  return `${Number.isInteger(amount) ? amount : amount.toFixed(2)} Bs.`;
}

function safeRulesUrl(value: unknown): string | null {
  if (typeof value !== "string" || !/^https?:\/\/[^/\s]/i.test(value) || /[\s\\]/.test(value)) return null;
  try {
    return new URL(value).href;
  } catch {
    return null;
  }
}

export function mapGame(game: ApiGame): Game {
  return {
    name: game.nombre,
    rulesUrl: safeRulesUrl(game.enlace),
    image: game.imagen ?? "",
    minPlayers: game.jugadores_min,
    maxPlayers: game.jugadores_max,
    players: range(game.jugadores_min, game.jugadores_max),
    minMinutes: game.tiempo_min,
    maxMinutes: game.tiempo_max,
    time: range(game.tiempo_min, game.tiempo_max, " min"),
    difficulty: (game.dificultad && DIFFICULTY_LABEL[game.dificultad]) || "[por confirmar]",
    genres: game.generos ?? [],
    age: game.edad_minima === null ? PENDING : `${game.edad_minima}+`,
    description: game.descripcion ?? "",
  };
}

export function mapMenuItem(item: ApiMenuItem): MenuItem {
  return {
    category: item.categoria ?? NO_CATEGORY,
    name: item.nombre,
    description: item.descripcion ?? "",
    price: formatPrice(item.precio),
    detail: item.disponible === false ? "Agotado" : "",
  };
}

export async function fetchCatalog(apiUrl: string): Promise<ApiCatalog> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // Sin credenciales ni cabeceras propias: es una petición simple de solo lectura (CORS solo para esta ruta).
    const response = await fetch(`${apiUrl}/api/v1/publico/catalogo`, { signal: controller.signal });
    if (!response.ok) throw new Error(`No se pudo cargar el catálogo (HTTP ${response.status}).`);
    const data: unknown = await response.json();
    const catalog = data as Partial<ApiCatalog> | null;
    if (!catalog || !Array.isArray(catalog.juegos) || !Array.isArray(catalog.menu)) {
      throw new Error("La respuesta del catálogo no tiene el formato esperado.");
    }
    return { juegos: catalog.juegos, menu: catalog.menu };
  } finally {
    clearTimeout(timer);
  }
}

// Una sola petición trae juegos y menú. Si falla, los dos quedan con error (la página muestra el aviso).
export async function loadCatalog(apiUrl: string): Promise<CatalogLoadResult> {
  try {
    const catalog = await fetchCatalog(apiUrl);
    return { games: catalog.juegos.map(mapGame), menu: catalog.menu.map(mapMenuItem) };
  } catch (error) {
    return { gamesError: error, menuError: error };
  }
}
