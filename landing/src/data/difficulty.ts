import type { Difficulty } from "../catalog";

export const difficultyInfo: Record<Difficulty, string> = {
  Fácil: "5 min de explicación",
  Medio: "~15 min de explicación",
  "Medio-difícil": "Pide práctica",
  Difícil: "Recomendado para expertos",
  "[por confirmar]": "Información por confirmar",
};

export const difficultyClass: Record<Difficulty, string> = {
  Fácil: "easy", Medio: "medium", "Medio-difícil": "mediumHard", Difícil: "hard", "[por confirmar]": "unknown",
};
