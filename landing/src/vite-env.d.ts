/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Origen de la API de DRG, sin barra final (por ejemplo https://drg.midominio.example). Vacío en desarrollo. */
  readonly VITE_API_URL?: string;
}
