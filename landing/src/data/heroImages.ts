import { assetUrl } from "../utils/assets";

export const HERO_IMAGES = [
  "fotos (1)",
  "fotos (2)",
  "fotos (3)",
  "fotos (4)",
  "fotos (5)",
  "fotos (6)",
  "fotos (7)",
  "fotos (8)",
  "fotos (9)",
  "fotos (10)",
  "fotos (11)",
  "fotos (12)",
  "fotos (13)",
  "fotos (14)",
  "fotos (15)",
].map((image) => assetUrl(`/images/optimized/${encodeURIComponent(image)}.webp`));
