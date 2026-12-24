export type GoogleReview = {
  author: string;
  rating: number;
  date: string;
  text: string;
};

export const reviewsData: GoogleReview[] = [
  { author: "Hugo Areco", rating: 5, date: "Hace un meses", text: "Precios modicos la verdad, si eres alguien de cultura este lugar esta muy bueno para pasar el rato y lo mejor es que puede ser tan divertido como relajante dependiendo de tu compañía Su pizza es muy buena aunque lo que más destaca son sus galletas,hay tantos juegos que te diviertiras años" },
  { author: "Gerardo Aguirre", rating: 5, date: "Hace 3 meses", text: "Buenisimo. Se me hace muy barato para algo tan lindo. 10/10 el profe se sabe y te enseña todos los juegos. La comida rica. Buen precio y sobre todo el ambiente es muy lindo. De mis lugares favoritos espero siempre les vaya bien." }
];
