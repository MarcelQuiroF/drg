import { useEffect, useMemo, useRef, useState } from "react";
import { initializeAnalyticsTracking } from "./analytics";
import { loadCatalog, type Game, type MenuItem } from "./catalog";
import { BookingSheet } from "./components/BookingSheet";
import { Button } from "./components/Button";
import { Chip } from "./components/Chip";
import { Filter } from "./components/Filter";
import { GameSheet } from "./components/GameSheet";
import { Icon } from "./components/Icon";
import { ReviewCard } from "./components/ReviewCard";
import { SectionTitle } from "./components/SectionTitle";
import { Star } from "./components/Star";
import { API_URL, CATALOG_ERROR_MESSAGE, MAPS_URL, SOCIAL_URLS } from "./constants";
import { difficultyClass } from "./data/difficulty";
import { HERO_IMAGES } from "./data/heroImages";
import { reviewsData } from "./data/reviews";
import { assetUrl, fallbackToOriginalGameImage, gameImageSrcSet, gameImageUrl } from "./utils/assets";
import { getOpenStatus } from "./utils/openStatus";
import { preloadHeroImage } from "./utils/preloadImage";
import { normalizeText } from "./utils/text";

function App() {
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingGame, setBookingGame] = useState<string[]>([]);
  const bookingHistoryOpen = useRef(false);
  const [query, setQuery] = useState("");
  const [difficulty, setDifficulty] = useState("Todos");
  const [players, setPlayers] = useState("Todos");
  const [duration, setDuration] = useState("Todas");
  const [genre, setGenre] = useState("Todos");
  const [games, setGames] = useState<Game[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [gamesError, setGamesError] = useState(false);
  const [menuError, setMenuError] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [menuTab, setMenuTab] = useState("Pizzas");
  const [heroImageIndex, setHeroImageIndex] = useState(0);
  const [heroVisible, setHeroVisible] = useState(true);
  const heroImageRef = useRef<HTMLDivElement>(null);
  const status = getOpenStatus();
  // Sin catálogo (cargando o con error) no se puede decir cuántos juegos hay ni que no hay ninguno.
  const gamesReady = !catalogLoading && !gamesError;
  const menuCategories = useMemo(() => [...new Set(menuItems.map((item) => item.category))], [menuItems]);
  const genres = [...new Set(games.flatMap((game) => game.genres).filter((item) => !item.startsWith("[")))];

  useEffect(() => initializeAnalyticsTracking(), []);

  useEffect(() => {
    let cancelled = false;
    const preloadImages = async () => {
      await Promise.all(HERO_IMAGES.slice(0, 3).map((image) => preloadHeroImage(image, "high")));
      for (const image of HERO_IMAGES.slice(3)) {
        if (cancelled) return;
        await preloadHeroImage(image, "low");
      }
    };

    void preloadImages();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let active = true;
    loadCatalog(API_URL)
      .then(({ games: catalogGames, gamesError: gameLoadError, menu, menuError: menuLoadError }) => {
        if (!active) return;
        if (catalogGames) {
          setGames(catalogGames);
        } else {
          console.error("No se pudieron cargar los juegos de la API.", gameLoadError);
          setGamesError(true);
        }
        if (menu) {
          setMenuItems(menu);
          setMenuTab((current) => menu.some((item) => item.category === current) ? current : (menu[0]?.category ?? current));
        } else {
          console.error("No se pudo cargar el menú de la API.", menuLoadError);
          setMenuError(true);
        }
        setCatalogLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("No se pudo cargar el catálogo.", error);
        setGamesError(true);
        setMenuError(true);
        setCatalogLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    // La lista de juegos cambia la posición del menú cuando llega la respuesta.
    const { hash } = window.location;
    if (hash === "#menu" || hash === "#juegos") {
      document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "instant" });
    }
  }, [catalogLoading]);

  useEffect(() => {
    const handleScroll = () => {
      const header = document.querySelector('.header');
      if (!header) return;
      if (window.scrollY > 30) {
        header.classList.add('scrolled');
      } else {
        header.classList.remove('scrolled');
      }
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      if (bookingHistoryOpen.current) {
        bookingHistoryOpen.current = false;
        setBookingOpen(false);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    const heroImage = heroImageRef.current;
    if (!heroImage) return;
    const observer = new IntersectionObserver(([entry]) => setHeroVisible(entry.isIntersecting));
    observer.observe(heroImage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!heroVisible) return;
    const intervalId = window.setInterval(() => {
      setHeroImageIndex((current) => (current + 1) % HERO_IMAGES.length);
    }, 2000);
    return () => window.clearInterval(intervalId);
  }, [heroVisible]);

  const filteredGames = useMemo(() => games.filter((game) => {
    const matchesQuery = normalizeText(game.name).includes(normalizeText(query));
    const matchesDifficulty = difficulty === "Todos" || game.difficulty === difficulty;
    const playerRanges: Record<string, [number, number]> = { "1–4": [1, 4], "5–8": [5, 8], "9–12": [9, 12] };
    const range = playerRanges[players];
    const matchesPlayers = players === "Todos" || (game.minPlayers !== null && game.maxPlayers !== null && game.minPlayers <= range[1] && game.maxPlayers >= range[0]);
    const matchesDuration = duration === "Todas" || (game.minMinutes !== null && game.maxMinutes !== null && (
      (duration === "<30" && game.minMinutes < 30) ||
      (duration === "30–60" && game.minMinutes <= 60 && game.maxMinutes >= 30) ||
      (duration === ">60" && game.maxMinutes > 60)
    ));
    const matchesGenre = genre === "Todos" || game.genres.includes(genre);
    return matchesQuery && matchesDifficulty && matchesPlayers && matchesDuration && matchesGenre;
  }), [games, query, difficulty, players, duration, genre]);

  const openBooking = (game?: string) => {
    if (game) setBookingGame((current) => current.includes(game) ? current : [...current, game].slice(0, 3));
    setSelectedGame(null);
    if (!bookingHistoryOpen.current) {
      window.history.pushState({ ...window.history.state, bookingModal: true }, "");
      bookingHistoryOpen.current = true;
    }
    setBookingOpen(true);
  };

  const closeBooking = () => {
    if (bookingHistoryOpen.current) {
      bookingHistoryOpen.current = false;
      if (window.history.state?.bookingModal) window.history.back();
    }
    setBookingOpen(false);
  };

  const resetFilters = () => { setQuery(""); setDifficulty("Todos"); setPlayers("Todos"); setDuration("Todas"); setGenre("Todos"); };

  return <div className="appShell">
    <header className="header">
      <a href="#inicio" className="logoLink" aria-label="Mesa Dragón, inicio">
        <span style={{ fontFamily: '"Pirata One", serif', fontSize: '20px', fontWeight: 'bold' }}>Mesa Dragón</span>
      </a>
      <nav aria-label="Navegación principal">
        <a href="#juegos">Juegos</a><a href="#menu">Menú</a><a href="#experiencia">Experiencia</a><a href="#ubicacion">Ubicación</a>
      </nav>
      <Button onClick={() => openBooking()} className="headerButton" analyticsEvent="clic_boton_reserva_1" analyticsLabel="Reserva 1 - encabezado">Reservar mesa</Button>
    </header>

    <main>
      <section id="inicio" className="hero">
        <div ref={heroImageRef} className="heroImage" role="img" aria-label="Personas compartiendo una partida de mesa en un café cálido">
          {HERO_IMAGES.map((image, index) => <div
            className={`heroBackground ${heroImageIndex === index ? "active" : ""}`}
            style={heroImageIndex === index ? { backgroundImage: `url("${image}")` } : undefined}
            key={image}
            aria-hidden="true"
          />)}
          <div className="heroLogo"><img src={assetUrl("/LOGISTICA.png")} alt="Logo Mesa Dragón" className="dragonMarkImage" /></div>
          <span className={`status ${status.open ? "isOpen" : ""}`}><i />{status.label}</span>
        </div>
        <div className="heroContent">
          <span className="eyebrow">Tu nueva mesa favorita</span>
          <h1>Te enseñamos<br />a jugar.</h1>
          <p className="heroPromise">Juega, descubre y comparte.</p>
          <p>Más de 260 juegos de mesa, amigos y comida en un solo lugar</p>
          <Button onClick={() => openBooking()} analyticsEvent="clic_boton_reserva_2" analyticsLabel="Reserva 2 - portada">Reservar una mesa</Button>
          <div className="heroLinks"><a href="#juegos">Ver juegos <span>↓</span></a><a href="#menu">Ver menú <span>↓</span></a></div>
        </div>
      </section>

      <section id="experiencia" className="experience section">
        <SectionTitle eyebrow="La experiencia" light>Tu aventura empieza aquí</SectionTitle>
        <div className="featureList">
          <article><div className="featureIcon"><Icon name="book" size={26} /></div><div><h3>Te enseñamos a jugar</h3><p>Nuestros escuderos te enseñan las reglas para que solo tengas que disfrutar.</p></div></article>
          <article><div className="featureIcon"><Icon name="users" size={26} /></div><div><h3>Para grupos de dos o más personas</h3><p>Parejas, familia o amigos: preparamos la mesa para tu grupo.</p></div></article>
          <article><div className="featureIcon"><Icon name="clock" size={26} /></div><div><h3>Rápidas, estratégicas o largas</h3><p>Desde partidas de 15 minutos hasta estrategia compleja para toda la noche.</p></div></article>
          <article><div className="featureIcon"><Icon name="dice" size={26} /></div><div><h3>Juegos y campañas de rol</h3><p>Grupos de 3 a 5 personas, consulta por nuestras mesas o campañas disponibles.</p></div></article>
        </div>
      </section>

      <section id="juegos" className="section gamesSection">
        <SectionTitle eyebrow="Nuestros juegos">Son sin límites de tiempo</SectionTitle>
        <p className="sectionIntro">
  Accede a toda nuestra ludoteca:<br />
  • Pase libre: Bs 10.00 por persona (juega todo lo que quieras)<br />
  <strong>Paga por QR o efectivo en el local</strong>
</p>
        
        <Filter label="Dificultad" options={["Todos", "Fácil", "Medio", "Medio-difícil", "Difícil"]} value={difficulty} onChange={setDifficulty} />
        <Filter label="Jugadores" options={["Todos", "1–4", "5–8", "9–12"]} value={players} onChange={setPlayers} />
        <span>ㅤ</span>
        <label className="search"><Icon name="search" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre..." /></label>
        
        {gamesReady && <div className="resultCount"><span>{filteredGames.length} {filteredGames.length === 1 ? "juego" : "juegos"}</span><i /></div>}
        <div className="gameList">
          {gamesError ? <p className="catalogError" role="alert">{CATALOG_ERROR_MESSAGE}</p> : catalogLoading ? <p role="status">Cargando juegos...</p> : filteredGames.map((game) => <button type="button" className="gameCard" key={game.name} onClick={() => setSelectedGame(game)}>
            <div className="gameArt">
              {game.image ? (
                <img
                  src={gameImageUrl(game.image)}
                  srcSet={gameImageSrcSet(game.image)}
                  sizes="72px"
                  alt={game.name}
                  className="gameThumb"
                  loading="lazy"
                  decoding="async"
                  onError={(event) => fallbackToOriginalGameImage(event, game.image)}
                />
              ) : (
              <Star />
              )}
            </div>
            <div className="gameMain"><h3>{game.name}</h3><div className="gameMeta">
              <span className={`difficulty ${difficultyClass[game.difficulty]}`}><i />{game.difficulty}</span>
              <span><Icon name="users" size={16} />{game.players}</span>
              <span><Icon name="clock" size={16} />{game.time}</span>
            </div></div>
            <span className="cardArrow">›</span>
          </button>)}
          {gamesReady && !filteredGames.length && <div className="empty"><Star /><h3>Ningún juego cruza esos caminos</h3><p>Prueba con menos filtros para descubrir otra partida.</p><Button variant="secondary" onClick={resetFilters}>Restablecer filtros</Button></div>}
        </div>
      </section>

      <section id="menu" data-analytics-section={`menu_${normalizeText(menuTab).replace(/\s+/g, "_")}`} className="section menuSection">
        <SectionTitle eyebrow="La cocina">Nuestro menú</SectionTitle>
        <p className="sectionIntro">Hecho para compartir sin abandonar la partida.</p>
        <div className="scrollChips">{menuCategories.map((tab) => <Chip key={tab} active={menuTab === tab} onClick={() => setMenuTab(tab)} analyticsEvent="clic_categoria_comida" analyticsLabel={`Categoría de comida: ${tab}`}>{tab}</Chip>)}</div>
        <div className="menuList">
          {menuError ? <p className="catalogError" role="alert">{CATALOG_ERROR_MESSAGE}</p> : catalogLoading ? <p role="status">Cargando menú...</p> : menuItems.filter((item) => item.category === menuTab).map(({ name, description, price, detail }, index) => <article className="menuCard" key={`${menuTab}-${name}-${detail}-${price}-${index}`}>
            <div className="menuCopy"><h3>{name}</h3><p>{description}</p>{detail && <span className="foodTag">{detail}</span>}</div><strong>{price}</strong>
          </article>)}
        </div>
        <p className="allergy"><span>!</span> Consulta por alergias. Con gusto te ayudamos.</p>
      </section>

      <section className="reviewsSection section" data-analytics-section="resenas" aria-label="Reseñas de Google Maps">
        <SectionTitle eyebrow="Reseñas de Google Maps">Lo que dicen nuestros aventureros</SectionTitle>
        <div className="googleRating" aria-label="Valoración de Google Maps: 4.8 de 5 estrellas">
          <span aria-hidden="true">⭐</span> 4.8 en Google Maps
        </div>
        {reviewsData.length ? <div className="reviewsGrid">
          {reviewsData.map((review, index) => <ReviewCard review={review} key={`${review.author}-${review.date}-${index}`} />)}
        </div> : <p className="reviewsEmpty">Pronto compartiremos aquí las opiniones de nuestros aventureros.</p>}
        <a className="button primary reviewsButton" href={"https://www.google.com/maps/place/Mesa+Drag%C3%B3n+Caf%C3%A9+L%C3%BAdico/@-21.5314791,-64.7310614,17z/data=!4m18!1m9!3m8!1s0x9406395b99ef60fd:0x8a2bcc2a297b7f00!2zTWVzYSBEcmFnw7NuIENhZsOpIEzDumRpY28!8m2!3d-21.5314791!4d-64.7310614!9m1!1b1!16s%2Fg%2F11t_z9dyl4!3m7!1s0x9406395b99ef60fd:0x8a2bcc2a297b7f00!8m2!3d-21.5314791!4d-64.7310614!9m1!1b1!16s%2Fg%2F11t_z9dyl4!18m1!1e1?entry=ttu&g_ep=EgoyMDI2MTAxOS4wIKXMDSoASAFQAw%3D%3D"} target="_blank" rel="noreferrer">
          Ver más opiniones en Google Maps
        </a>
      </section>

      <section id="ubicacion" className="section locationSection">
        <SectionTitle eyebrow="Ven a jugar">Encuentra tu mesa</SectionTitle>
        <div className="locationCard">
          <div className="mapPattern"><Icon name="map" size={42} /><span>Mesa Dragón</span></div>
          <div className="locationDetails">
            <div><Icon name="clock" /><p><strong>Martes a domingo</strong><br />16:00–23:00<br /><small>Cerramos los lunes</small></p></div>
            <div><Icon name="map" /><p><strong>Calle Colón</strong><br />entre Domingo Paz y Av. Potosí</p></div>
            <a className="button secondary" href={MAPS_URL} target="_blank" rel="noreferrer" data-analytics-event="clic_ver_ubicacion">Ver en Google Maps</a>
          </div>
        </div>
        <p className="followLabel">Sigue la aventura</p>
        <div className="socials">{Object.entries(SOCIAL_URLS).map(([name, url]) => <a href={url} target="_blank" rel="noreferrer" key={name} data-analytics-event="clic_sigue_aventura" data-analytics-label={`Sigue la aventura - ${name}`}>{name}</a>)}</div>
        <Button onClick={() => openBooking()} analyticsEvent="clic_boton_reserva_3" analyticsLabel="Reserva 3 - ubicación">Reservar mesa por WhatsApp</Button>
      </section>
    </main>

    <footer><Star /><strong>Mesa Dragón</strong><span>Café lúdico</span><p>© 2026 Todos los derechos reservados.</p></footer>

    {selectedGame && <GameSheet game={selectedGame} onClose={() => setSelectedGame(null)} onBook={() => openBooking(selectedGame.name)} />}
    {bookingOpen && <BookingSheet games={games} catalogReady={gamesReady} selectedGames={bookingGame} setSelectedGames={setBookingGame} onClose={closeBooking} />}
  </div>;
}

export default App;
