import type { Game } from "../catalog";
import { difficultyClass, difficultyInfo } from "../data/difficulty";
import { fallbackToOriginalGameImage, gameImageSrcSet, gameImageUrl } from "../utils/assets";
import { normalizeText } from "../utils/text";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { ModalFrame } from "./ModalFrame";
import { Star } from "./Star";

export function GameSheet({ game, onClose, onBook }: { game: Game; onClose: () => void; onBook: () => void }) {
  return <ModalFrame onClose={onClose} className="gameSheet" analyticsSection={`juego_${normalizeText(game.name).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`}>
    <div className="sheetGameArt">
      {game.image ? (
        <img
          src={gameImageUrl(game.image)}
          srcSet={gameImageSrcSet(game.image)}
          sizes="124px"
          alt={game.name}
          loading="lazy"
          decoding="async"
          onError={(event) => fallbackToOriginalGameImage(event, game.image)}
        />
      ) : <Star />}
    </div><span className="eyebrow">Sobre el juego</span><h2>{game.name}</h2>
    <div className="detailGrid">
      <div><span>Dificultad</span><strong className={`difficulty ${difficultyClass[game.difficulty]}`}><i />{game.difficulty}</strong><small>{difficultyInfo[game.difficulty]}</small></div>
      <div><span>Jugadores</span><strong><Icon name="users" />{game.players}</strong></div>
      <div><span>Duración</span><strong><Icon name="clock" />{game.time}</strong></div>
      <div><span>Edad</span><strong>{game.age}</strong></div>
    </div>
    <span className="detailLabel">Géneros</span><div className="genreChips">{game.genres.map((item) => <span key={item}>{item}</span>)}</div>
    <span className="detailLabel">La aventura</span><p className="gameDescription">{game.description}</p>
    {game.rulesUrl && <a className="rulesLink" href={game.rulesUrl} target="_blank" rel="noopener noreferrer">Ver reglas</a>}
    <Button onClick={onBook} analyticsEvent="clic_reserva_desde_juego" analyticsLabel="Reserva desde ficha de juego">Reservar mesa con este juego</Button>
  </ModalFrame>;
}
