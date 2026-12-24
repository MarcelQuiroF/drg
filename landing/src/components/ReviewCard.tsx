import { useState } from "react";
import type { GoogleReview } from "../data/reviews";

export function ReviewCard({ review }: { review: GoogleReview }) {
  const [expanded, setExpanded] = useState(false);
  return <article className="reviewCard">
    <div className="reviewCardHeader">
      <strong>{review.author}</strong>
      <time>{review.date}</time>
    </div>
    <div className="reviewStars" aria-label={`${review.rating} de 5 estrellas`}>
      {"★".repeat(Math.max(0, Math.min(5, review.rating)))}
    </div>
    <p className={`reviewText ${expanded ? "expanded" : ""}`}>{review.text}</p>
    <button className="reviewExpandButton" type="button" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
      {expanded ? "Ver menos" : "Ver más"}
    </button>
  </article>;
}
