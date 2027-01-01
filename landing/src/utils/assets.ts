import type { SyntheticEvent } from "react";

export const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, "")}`;

const normalizeGameImage = (image: string) => {
  const normalized = image.trim().replace(/\\/g, "/");
  if (normalized.startsWith("/fotos/") || /^(?:https?:|data:|blob:)/i.test(normalized)) return normalized;

  const path = normalized.replace(/^\/+/, "").replace(/^public\//i, "");
  if (/^juegos\//i.test(path)) return path;
  return path.includes("/") ? path : `juegos/${path}`;
};

const isRemoteGameImage = (image: string) => /^(?:https?:|data:|blob:)/i.test(image.trim());

export const gameImageUrl = (image: string) => {
  const normalized = normalizeGameImage(image);
  return normalized.startsWith("/fotos/") || isRemoteGameImage(normalized) ? normalized : assetUrl(normalized);
};

export const gameImageSrcSet = (image: string) => {
  const normalized = normalizeGameImage(image);
  if (!/^juegos\/[^/]+$/i.test(normalized)) return undefined;

  const fileName = normalized.split("/").pop() ?? "";
  const imageName = encodeURIComponent(fileName.replace(/\.[^.]+$/, ""));
  return [160, 320, 480]
    .map((width) => `${assetUrl(`juegos/optimized/${imageName}-${width}.webp`)} ${width}w`)
    .join(", ");
};

export const fallbackToOriginalGameImage = (event: SyntheticEvent<HTMLImageElement>, image: string) => {
  const target = event.currentTarget;
  if (!target.getAttribute("srcset")) return;

  target.removeAttribute("srcset");
  target.src = gameImageUrl(image);
};
