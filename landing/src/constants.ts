export const WHATSAPP_NUMBER = "59176187558";

export const MAPS_URL = "https://maps.app.goo.gl/MJPkHdhoheGRVc2w5";

// Origen de la API de DRG, fijado al compilar (ver .env.example). Vacío en desarrollo: Vite reenvía /api a localhost.
export const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

export const CATALOG_ERROR_MESSAGE = "Ocurrió algo mal.";

export const SOCIAL_URLS = {
  Instagram: "https://www.instagram.com/mesadragontja?mdxt=MWRlcGoybHAyZjYzcQ==",
  TikTok: "https://www.tiktok.com/@mesa.dragn?_r=1&_t=ZS-9AWHUUgaQar",
  Facebook: "https://www.facebook.com/share/1Fre4ENvcF/",
  Comunidades: "https://chat.whatsapp.com/C9f2ZhHgXFL1rg8Sihe8ih",
};
