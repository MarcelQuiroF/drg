import { useState } from "react";
import { trackBookingRequest } from "../analytics";
import type { Game } from "../catalog";
import { WHATSAPP_NUMBER } from "../constants";
import { normalizeText } from "../utils/text";
import { Button } from "./Button";
import { Chip } from "./Chip";
import { Icon } from "./Icon";
import { ModalFrame } from "./ModalFrame";
import { Star } from "./Star";

export function BookingSheet({ games, selectedGames, setSelectedGames, onClose }: { games: Game[]; selectedGames: string[]; setSelectedGames: React.Dispatch<React.SetStateAction<string[]>>; onClose: () => void }) {
  const today = new Date();
  const localToday = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().split("T")[0];
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [people, setPeople] = useState(2);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [timeError, setTimeError] = useState("");
  const [gameQuery, setGameQuery] = useState("");
  const [comments, setComments] = useState("");
  const [dateError, setDateError] = useState("");
  const [sent, setSent] = useState(false);
  const valid = Boolean(name.trim() && date && time && !dateError && !timeError);


  
  const handleDate = (value: string) => {
    setDate(value);
    const chosen = new Date(`${value}T12:00:00`);
    setDateError(chosen.getDay() === 1 ? "Cerramos los lunes. Elige otro día." : "");
  };
  const handleTime = (value: string) => {
    setTime(value);
    setTimeError(value && (value < "16:00" || value > "23:00") ? "Elige una hora entre 16:00 y 23:00." : "");
  };
  const toggleGame = (game: string) => setSelectedGames((current) => current.includes(game) ? current.filter((item) => item !== game) : current.length < 3 ? [...current, game] : current);
  const bookingGames = games.filter((game) => game.name !== "Bamboo" && normalizeText(game.name).includes(normalizeText(gameQuery.trim())));
  const submit = () => {
    if (!valid) return;
    const message = `🐉 *NUEVA RESERVA - MESA DRAGÓN* 🎲

👤 *Nombre:* ${name}
👥 *Personas:* ${people}
📅 *Fecha:* ${date}
⏰ *Hora:* ${time} hs

🎮 *Juegos de preferencia:*
${selectedGames.length ? selectedGames.map(game => `  • ${game}`).join("\n") : "  • [Por elegir en el lugar]"}

💬 *Comentarios / Notas:*
${comments ? `  ${comments}` : "  [Sin comentarios]"}

¡Quedo a la espera de su confirmación! 🙌`;
    window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
    trackBookingRequest(people, selectedGames.length);
    setSent(true);
  };

  return <ModalFrame onClose={onClose} className="bookingSheet" analyticsSection="reserva">
    {sent ? <div className="successState"><Star /><span className="eyebrow">Solicitud enviada</span><h2>Listo, revisa WhatsApp para confirmar tu reserva</h2><div className="bookingSummary"><p><span>Nombre</span><strong>{name}</strong></p><p><span>Mesa</span><strong>{people} personas · {date} · {time}</strong></p><p><span>Juegos</span><strong>{selectedGames.join(", ") || "[por elegir]"}</strong></p></div><Button onClick={onClose}>Cerrar</Button></div> :
      <>
        <span className="eyebrow">Prepara la aventura</span><h2>Reserva tu mesa</h2><p className="sheetIntro">Completa los datos y te llevaremos a WhatsApp para confirmar.</p>
        <div className="formGrid">
          <label><span>Nombre:</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Tu nombre" /></label>
          
          <div className="peopleField"><span>Personas:</span><div><button onClick={() => setPeople(Math.max(2, people - 1))} disabled={people === 2} aria-label="Quitar una persona">−</button><strong>{people}<small>{people >= 9 ? " grupo" : ""}</small></strong><button onClick={() => setPeople(Math.min(12, people + 1))} disabled={people === 12} aria-label="Añadir una persona">+</button></div></div>
          <label><span>Fecha:</span><input className="bookingDateInput" type="date" min={localToday} value={date} onChange={(event) => handleDate(event.target.value)} />{dateError && <small className="error">{dateError}</small>}</label>
        </div>
        <div className="bookingBlock">
          <span>Hora:</span>
          <div className="timeChips">{["16:00", "17:30", "19:00", "20:30"].map((item) => 
            <Chip className="reservas" active={time === item} onClick={() => handleTime(item)} key={item}>{item} hs</Chip>)}
            </div>
              <label className="customTime">
                <span>O elige otra hora</span>
                <input className="bookingTimeInput" type="time" min="16:00" max="23:00" value={time} onChange={(event) => handleTime(event.target.value)} aria-describedby={timeError ? "booking-time-error" : undefined} />
              </label>{timeError && <small id="booking-time-error" className="error">{timeError}</small>}
            </div>

        <div className="bookingBlock"><span>Juegos para tu mesa <small className="optional">(opcional, hasta 3)</small></span><label className="bookingSearchLabel" htmlFor="booking-game-search">Busca tu juego</label><label className="search bookingGameSearch"><Icon name="search" /><input id="booking-game-search" value={gameQuery} onChange={(event) => setGameQuery(event.target.value)} placeholder="Buscar un juego..." /></label><div className="gameSelect">{bookingGames.map((game) => <Chip key={game.name} active={selectedGames.includes(game.name)} onClick={() => toggleGame(game.name)} className={`reservas ${!selectedGames.includes(game.name) && selectedGames.length >= 3 ? "limitReached" : ""}`}>{game.name}</Chip>)}{!bookingGames.length && <p className="gameSearchEmpty">No encontramos juegos con ese nombre.</p>}</div></div>
        <label><span>Comentarios <small className="optional">(opcional)</small></span><textarea value={comments} onChange={(event) => setComments(event.target.value)} placeholder="Cumpleaños, accesibilidad, juego favorito..." rows={3} /></label>
        <div className="bookingSummary"><p><span>Tu mesa</span><strong>{people} personas{date ? ` · ${date}` : ""}{time ? ` · ${time}` : ""}</strong></p><p><span>Juegos</span><strong>{selectedGames.join(", ") || "[por elegir]"}</strong></p></div>
        <Button onClick={submit} disabled={!valid} className="reservas">Enviar solicitud por WhatsApp</Button>
        {!valid && <p className="requiredNote">Completa nombre, fecha y hora para continuar.</p>}
        <p className="bookingTerms">💡 La confirmación se realiza por WhatsApp y el pago se efectúa directamente en el local  (QR y/o efectivo).</p>
      </>}
  </ModalFrame>;
}
