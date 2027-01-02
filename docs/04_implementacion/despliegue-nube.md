# Guía de despliegue en la nube (accesible desde internet)

> Versión 0.3 · 31/12/2026 · Issue #182 (S-3 del [ADR-010](../03_diseno/adr/010-despliegue-internet.md)) · Issue #214: la landing pasa a Cloudflare Pages ([ADR-013](../03_diseno/adr/013-landing-en-el-repo.md)) · Issue #500: la landing vuelve a este servidor, con el proxy de Cloudflare delante ([ADR-021](../03_diseno/adr/021-landing-en-el-servidor.md))
> **Estado:** borrador. Los comandos de Ubuntu y Oracle Cloud (secciones 3, 4 y 8) salen de una instancia de prueba que sí se montó y se probó en vivo. La **configuración de Nginx** se probó contra una aplicación de mentira (límites, redirecciones, 404, la IP real) y los **scripts** pasaron `shellcheck`, pero **nada se ejecutó todavía en un servidor real con certificado y base de datos**: la sección 15 lista lo que falta probar. Hasta entonces, léela como una receta por verificar, no como una receta garantizada.

Esta guía deja DRG funcionando en **un servidor en la nube con HTTPS**, junto con la PWA de Dragomonedas y la landing, y explica **por qué** se hace cada cosa. No reemplaza a la [guía de instalación](instalacion.md): esa deja el sistema corriendo en una PC de desarrollo; esta lo prepara para que lo vea internet.

> Todo lo que parezca un dato real (dominio, IP, contraseñas, llaves) es un **marcador de lugar**. **Nunca** se escribe un dato real en este repositorio: el repo es público.

## Índice

0. [Qué decide el dueño y qué decidimos nosotros](#0-qué-decide-el-dueño-y-qué-decidimos-nosotros)
1. [Cómo queda armado](#1-cómo-queda-armado)
2. [Dominio, subdominios y DNS](#2-dominio-subdominios-y-dns)
3. [Crear el servidor (Oracle Cloud)](#3-crear-el-servidor-oracle-cloud)
4. [Instalar lo que necesita DRG](#4-instalar-lo-que-necesita-drg)
5. [Primer arranque, con el servidor todavía cerrado](#5-primer-arranque-con-el-servidor-todavía-cerrado)
6. [Nginx: HTTPS, límites y la IP real](#6-nginx-https-límites-y-la-ip-real)
7. [Servir el sistema, la PWA de puntos y la landing](#7-servir-el-sistema-la-pwa-de-puntos-y-la-landing)
8. [Firewall en dos capas](#8-firewall-en-dos-capas)
9. [Respaldos de PostgreSQL](#9-respaldos-de-postgresql)
10. [Restaurar un respaldo](#10-restaurar-un-respaldo)
11. [Actualizar después de un merge](#11-actualizar-después-de-un-merge)
12. [Antes de abrir al público](#12-antes-de-abrir-al-público)
13. [Mantenimiento y si algo falla](#13-mantenimiento-y-si-algo-falla)
14. [Pausar o eliminar el servidor](#14-pausar-o-eliminar-el-servidor)
15. [Qué falta probar en un servidor real](#15-qué-falta-probar-en-un-servidor-real)

---

## 0. Qué decide el dueño y qué decidimos nosotros

El [ADR-010](../03_diseno/adr/010-despliegue-internet.md) está **Aceptado** (el dueño aceptó el 10/12/2026 que el sistema esté en internet) y reemplaza al ADR-003. Aun así, esta guía se puede seguir con datos ficticios, pero **no con datos reales** hasta responder lo siguiente:

| Tema | Estado |
|------|--------|
| ¿El dueño acepta que el sistema dependa de internet? | El dueño lo aceptó y pidió poder seguir sin conexión (RNF-11): la caja toma órdenes y cobra sin internet (sección 12.4) |
| ¿De quién son el servidor y el dominio, y quién paga? | ⚠ pendiente de definir con el dueño |
| Dominio definitivo (puede ser `orelqu.com` de Marcelo mientras tanto, o uno del negocio) | ⚠ pendiente de definir con el dueño |
| Dónde se guarda la copia de los respaldos (lo decide Marcelo) y quién la revisa (P-14) | ⚠ pendiente: la sección 9.4 recomienda Cloudflare R2 |
| Cuántos respaldos se conservan (14 días y 12 meses, valores de prueba del ADR-004) | ⚠ pendiente: lo decide Marcelo (P-14) |
| Detalles de un corte de internet: respaldo de conexión, abrir o cerrar el día, a nombre de quién queda lo hecho (P-47, P-50, P-51) | ⚠ pendiente de definir con el dueño (sección 12.4) |

Lo técnico sí está decidido en el ADR-010: servidor en la nube, HTTPS, Nginx delante de Node, PostgreSQL solo en `localhost`, firewall en dos capas.

## 1. Cómo queda armado

```
                 Internet
                    │
       personal y puntos          público de la landing
                    │                      │
                    │              Proxy de Cloudflare (nube naranja:
                    │              guarda copias de fotos, CSS y JS)
                    │                      │
        ┌───────────┴──────────────────────┴───┐
        │  NSG del proveedor                   │  capa 1: solo 22, 80 y 443
        │  iptables de Ubuntu                  │  capa 2: lo mismo, dentro del servidor
        └───────────┬──────────────────────────┘
                    │
              Nginx (:80 → redirige a :443)
                    │ HTTPS (:443)
   ┌────────────────┼──────────────────────────┐
   │                │                          │
drg.<dominio>   puntos.<dominio>       <dominio> (landing)
 sistema          solo /puntos/          archivos compilados
 (personal)       y 1 ruta de la API     y 1 ruta de la API
   │                │                          │
   └───────┬────────┴──────────────────────────┘
           ▼
   Node/Express con pm2 (127.0.0.1:3000)
           │
   PostgreSQL 16 (127.0.0.1:5432)
```

| Decisión | Por qué |
|----------|---------|
| **Nginx delante, Node en `127.0.0.1:3000`** | Solo Nginx recibe tráfico de internet. Nginx termina el HTTPS, pone los límites de ritmo y tamaño y es quien manda `Strict-Transport-Security`. |
| **Un solo servidor y un solo proceso de DRG para el sistema y la PWA** | Es lo que se decidió el 09/12: la PWA lee la misma base, así que no hay copia ni sincronización que mantener. |
| **Subdominios distintos para el personal y para el público** | El subdominio público (`puntos.`) solo deja pasar `/puntos/` y la ruta de saldo; el login y el panel no se alcanzan desde ahí. Así, aunque alguien comparta o escanee el enlace público, la superficie expuesta es mínima. |
| **Nube gris (solo DNS) para `drg.` y `puntos.`** | El certificado lo pone Let's Encrypt en nuestro Nginx, y Nginx ve la IP real del visitante sin configurar nada. |
| **Nube naranja solo para la landing** ([ADR-021](../03_diseno/adr/021-landing-en-el-servidor.md)) | Cloudflare guarda copias de las fotos y los archivos, así que el público casi no carga el servidor. A cambio, Nginx necesita saber leer la IP real en ese sitio (§6.3). |
| **`iptables` y no `ufw`** | La imagen de Ubuntu de Oracle ya trae reglas de `iptables`; mezclar `ufw` encima crea dos conjuntos de reglas que se pisan. |
| **PostgreSQL 16, Node 26** | Son las versiones del CI y del repo (`.nvmrc`, `engines`). |
| **pm2 como usuario normal, no root** | Reinicia la app si se cae o si se reinicia el servidor, y un fallo no corre con permisos de root. |
| **No `NODE_ENV=production`** | DRG usa la misma configuración en desarrollo y producción: se corre exactamente el camino que prueba el CI. |

## 2. Dominio, subdominios y DNS

Nombres que usa esta guía (reemplázalos al copiar):

| Para qué | Nombre en la guía | Ejemplo con el dominio de Marcelo |
|----------|-------------------|-----------------------------------|
| Sistema del personal (POS, admin) | `drg.midominio.example` | `drg.orelqu.com` |
| PWA de Dragomonedas (clientes) | `puntos.midominio.example` | `puntos.orelqu.com` |
| Landing (página pública) | `midominio.example` | `mesadragon.orelqu.com` mientras el dominio sea el de Marcelo |

- Usa **subdominios de un solo nivel** (`algo.orelqu.com`). Un subdominio de dos niveles (`a.b.orelqu.com`) no lo cubre el certificado gratis de Cloudflare; con la nube gris y Let's Encrypt no importa, pero evita complicaciones.
- ⚠ Si el dominio definitivo es el del negocio, los nombres cambian y nada más: toda la guía usa los tres nombres de arriba.

**Registros DNS** (en Cloudflare: **DNS → Records → Add record**). Los tres son de tipo `A`, con la **IP pública reservada** del servidor (sección 3):

| Tipo | Nombre | Valor | Proxy |
|------|--------|-------|-------|
| A | `drg` | IP del servidor | gris (*DNS only*) |
| A | `puntos` | IP del servidor | gris (*DNS only*) |
| A | `@` o `mesadragon` (el nombre de la landing) | IP del servidor | **gris al principio**; naranja (*Proxied*) después de emitir el certificado (§6.4) |

El proxy de la landing **no esconde el servidor**: `drg.` y `puntos.` apuntan a la misma IP en gris. Sirve para guardar copias y ahorrar tráfico, no como protección del servidor.

Comprueba con `nslookup drg.<dominio>` que ya responde con la IP (puede tardar unos minutos). Let's Encrypt necesita esto **antes** de emitir el certificado (sección 6.2). Con la nube naranja, `nslookup` muestra direcciones de Cloudflare y no la del servidor: es lo esperado.

**Cuidado con los registros colgados:** si algún día borras el servidor o liberas la IP, borra **antes o junto con eso** los tres registros `A` (`drg`, `puntos` y el de la landing). Un nombre que apunta a una IP que el proveedor le da después a otra persona es un riesgo real.

**La cuenta de Cloudflare es parte de la seguridad:** quien entre a ella controla adónde apuntan todos los subdominios. Activa la verificación en dos pasos.

## 3. Crear el servidor (Oracle Cloud)

Los pasos de consola ya se probaron en vivo en una instancia de prueba. Aquí van resumidos y con lo que se aprendió; si la consola cambió de nombres, vale la idea, no el menú.

1. **Llave SSH propia** para esta instancia (en Windows, PowerShell):

   ```powershell
   ssh-keygen -t ed25519 -f $env:USERPROFILE\.ssh\drg-nube -C "drg-nube"
   ```

   *Porqué:* Ubuntu en Oracle solo acepta llaves, no contraseñas, y una llave por instancia se puede revocar sin afectar a las demás. La privada no se comparte ni se sube a ningún lado.

2. **NSG propio y vacío** (`drg-nube`) en la VCN del proyecto. *Porqué vacío:* el puerto 80 y el 443 no deben existir hacia internet hasta la sección 12. Las reglas del NSG se **suman** a las de la Security List (que trae 22 e ICMP), no se anulan.

3. **Crear la instancia:**

   | Campo | Valor |
   |-------|-------|
   | Imagen | **Canonical Ubuntu 24.04** (para ARM, la versión *aarch64*). **La normal, no la «Minimal»**: la Minimal trae menos programas y esta guía asume la normal. |
   | Shape | `VM.Standard.A1.Flex`, **1 OCPU y 6 GB** alcanzan para DRG, PostgreSQL y Nginx |
   | Subred | la pública, con el NSG `drg-nube` marcado |
   | SSH | pegar la llave **pública** (`drg-nube.pub`) |

   Si sale «Out of capacity», reintentar con la OCI CLI. El usuario de Ubuntu se llama **`ubuntu`** y tiene `sudo` sin contraseña.

4. **Reservar la IP pública.** Una IP automática se pierde si se termina la instancia; la reservada no, y es la que apuntan los DNS. En la VNIC primaria → IPv4 addresses → editar → *Reserved public IP* → crear una nueva (`drg-nube-ip`). Anota la IP (en esta guía, `IP_SERVIDOR`).

5. Comprueba la conexión:

   ```powershell
   ssh -i $env:USERPROFILE\.ssh\drg-nube ubuntu@IP_SERVIDOR
   ```

### 3.1 Endurecer el acceso por SSH

Ya dentro del servidor:

```bash
sudo sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin)'
```

Debe decir `passwordauthentication no` y `permitrootlogin` en `no` o `prohibit-password`. Si no, créale un archivo en `/etc/ssh/sshd_config.d/` con `PasswordAuthentication no` y `PermitRootLogin no`, y recarga con `sudo systemctl reload ssh`. *Porqué:* con el servidor en internet, el puerto 22 recibe intentos de contraseña de bots todo el día; sin contraseñas habilitadas, ese ruido no puede entrar.

Opcional pero recomendable: `sudo apt-get install -y fail2ban` (su configuración por defecto ya vigila SSH y bloquea por un rato a quien falla varias veces).

## 4. Instalar lo que necesita DRG

Todo esto se hace con el servidor **todavía cerrado** a internet (solo el 22 abierto).

### 4.1 Paquetes y actualizaciones

```bash
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get -y upgrade
sudo DEBIAN_FRONTEND=noninteractive apt-get -y install \
  nginx postgresql postgresql-contrib git curl openssl nano xz-utils ca-certificates \
  build-essential python3 iptables-persistent certbot gnupg
```

Si pregunta por `iptables-persistent` (guardar las reglas actuales), responde **Yes**.

*Porqué `build-essential` y `python3`:* `bcrypt` puede necesitar compilarse en ARM. *Porqué `certbot`:* es el cliente de Let's Encrypt (sección 6.2).

Las actualizaciones de seguridad automáticas ya vienen activas en Ubuntu (`unattended-upgrades`). Compruébalo:

```bash
systemctl is-enabled unattended-upgrades    # debe decir "enabled"
```

*Porqué es importante:* con el servidor en internet, un parche de OpenSSL, Nginx o del kernel no puede esperar a que alguien se acuerde. No se activa el reinicio automático; algunos parches (el kernel) piden reiniciar, y eso se revisa en la sección 13.

### 4.2 Node 26 (con verificación del checksum)

Ubuntu 24.04 trae un Node viejo. El repo exige **26.x**. Se instala desde nodejs.org verificando el checksum, para no depender de repositorios de terceros:

```bash
cd /tmp
BASE=https://nodejs.org/dist/latest-v26.x
curl -fsSLO "$BASE/SHASUMS256.txt"
ARCH=$(dpkg --print-architecture)               # arm64 en Oracle ARM, amd64 en Intel/AMD
case "$ARCH" in arm64) NODE_ARCH=arm64 ;; amd64) NODE_ARCH=x64 ;; esac
ARCHIVO=$(grep -o "node-v26[^ ]*-linux-${NODE_ARCH}\.tar\.xz" SHASUMS256.txt | head -1)
curl -fsSLO "$BASE/$ARCHIVO"
grep " $ARCHIVO\$" SHASUMS256.txt | sha256sum -c -      # tiene que decir: OK
sudo tar -xJf "$ARCHIVO" -C /usr/local --strip-components=1
rm -f "$ARCHIVO" SHASUMS256.txt
node -v && npm -v
sudo npm install -g pm2
```

### 4.3 PostgreSQL 16, solo en `localhost`

El PostgreSQL de Ubuntu 24.04 es el 16, la versión del ADR-003 y del CI. Crea un **rol propio, sin superusuario, dueño de su base**:

```bash
CLAVE_DB=$(openssl rand -hex 16)
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE ROLE drg LOGIN PASSWORD '$CLAVE_DB'"
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE mesa_dragon OWNER drg"
echo "$CLAVE_DB"      # cópiala para el .env del paso 4.5; no la guardes en ningún otro lado
```

Comprueba que la base **solo escucha en el propio servidor**:

```bash
sudo ss -ltnp | grep 5432      # debe mostrar 127.0.0.1:5432 (y ::1), nunca 0.0.0.0
```

*Porqué:* es la regla que más importa para los datos. Si PostgreSQL escucha hacia afuera y alguien abre el puerto por error, la base queda expuesta. Por defecto en Ubuntu escucha solo en `localhost`; **no se cambia `listen_addresses`**, y el 5432 no se abre en ningún firewall.
*Porqué un rol sin superusuario:* DRG no necesita más. Si alguien explota la app, no puede tocar el resto del servidor de PostgreSQL.

### 4.4 El código

```bash
git clone https://github.com/MarcelQuiroF/drg.git ~/drg
cd ~/drg/backend
npm ci
```

- `npm ci` instala **exactamente** lo del `package-lock.json` (reproducible, a diferencia de `npm install`).
- Se instala **con** las dependencias de desarrollo a propósito: `npm run db:preparar` usa `sequelize-cli` (migraciones y seed), que el repo declara como dependencia de desarrollo. Con `--omit=dev` falla con «Cannot find module 'sequelize-cli'» (se descubrió al probar la instancia de prueba).
- Con npm 11 puede salir un aviso sobre los *install scripts* de `bcrypt` y `@parcel/watcher` (compilan código nativo). Si el login falla después con un error de `bcrypt`, corre `npm install-scripts approve bcrypt` y luego `npm rebuild bcrypt`.

### 4.5 El archivo `.env`

```bash
cd ~/drg/backend
cat > .env <<EOF
PORT=3000
DATABASE_URL=postgres://drg:${CLAVE_DB}@127.0.0.1:5432/mesa_dragon
JWT_SECRET=$(openssl rand -hex 32)
JWT_EXPIRATION=8h
FOTOS_DIR=/var/lib/drg/fotos
EOF
chmod 600 .env
unset CLAVE_DB
```

| Variable | Qué se pone | Porqué |
|----------|-------------|--------|
| `DATABASE_URL` | la base local del paso 4.3 | Solo `127.0.0.1`. Es obligatoria. |
| `JWT_SECRET` | 64 caracteres al azar, **generados en el servidor** | Firma las sesiones. Es obligatoria y de 32 caracteres o más: si no, el servidor no arranca (#191). Quien la conozca puede fabricar tokens: nunca pasa por el repo ni por un chat. |
| `JWT_EXPIRATION` | `8h` (un turno) | Es el valor por defecto; aquí queda a la vista. ⚠ Cuánto dura la sesión: pendiente de definir con el dueño (RF-74). |
| `CORS_ORIGINS` | **vacía** (no se escribe) | Ver abajo. |
| `LANDING_ORIGINS` | **vacía** (no se escribe) | La landing lee el catálogo desde su propio dominio, así que no hay un origen que aceptar. Ver abajo. |
| `REGISTRO_ACCESOS_DIR` | **vacía** (no se escribe) | Carpeta del registro de accesos (sección 13). Sin ella, `backend/logs/`, que está en `.gitignore`. |
| `AVISOS_CLAVE_PUBLICA`, `AVISOS_CLAVE_PRIVADA`, `AVISOS_CONTACTO` | nada todavía: se agregan en la sección 7.5 | Avisos de "Listo" en el celular del mesero (#386). Van las tres juntas; sin ellas no hay avisos y lo demás funciona igual. |
| `PORT` | `3000` | Nginx le hace proxy a este puerto, que **no se abre** en ningún firewall. |
| `FOTOS_DIR` | `/var/lib/drg/fotos` (ruta completa) | Fotos subidas desde el panel (#463). Sin ella irían a `backend/fotos`, donde Nginx no puede entrar para mostrarlas en la landing. Ver abajo. |

**`CORS_ORIGINS`.** Con este despliegue **no hace falta**: el sistema y la PWA llaman a la API desde su propio origen (Nginx le pasa cada subdominio a la misma app), y CORS solo interviene cuando *otro* origen llama a la API. Sin la variable, solo se aceptan `localhost` y `127.0.0.1`, que en el servidor no sirven a nadie de afuera: es lo más seguro. Si algún día otro sitio tiene que llamar a la API desde el navegador (la landing con datos de la API, o una app web aparte), se agrega **solo ese origen**, completo y sin ruta: `CORS_ORIGINS=https://puntos.midominio.example`. Un valor mal escrito (con ruta, con `*`) detiene el arranque con un mensaje claro, a propósito.

**`LANDING_ORIGINS`.** Tampoco hace falta: Nginx pasa `GET /api/v1/publico/catalogo` del dominio de la landing a la misma app (§7.2), así que para el navegador la página y la API están en el **mismo origen** y no hay CORS. La variable sigue existiendo para el caso de publicar la landing en otro servidor (por ejemplo, si se vuelve atrás a Cloudflare Pages): ahí se escribe el origen completo y sin ruta, y solo vale para esa ruta.

**La carpeta de fotos** se crea una vez, a nombre del usuario de la app y legible por Nginx (`755`):

```bash
sudo install -d -o "$USER" -g "$USER" -m 755 /var/lib/drg /var/lib/drg/fotos
```

En un servidor ya armado, además se agrega `FOTOS_DIR` al `.env` **antes** de actualizar.

`backend/.env` está en `.gitignore`. **No se copia al repo ni se pega en una conversación.**

## 5. Primer arranque, con el servidor todavía cerrado

Este orden es deliberado. Las contraseñas del seed (`drg-desarrollo`) son **públicas**, porque el repo es público; los bots recorren todas las IP de internet todo el tiempo. Por eso **en el servidor no se carga el seed**: el seed se niega a correr sin `PERMITIR_SEED=1` (que el `.env` de la sección 4.5 no lleva) y con `NODE_ENV=production` (#188). El primer administrador se crea con `npm run admin:crear`, y hasta abrir el sistema solo se entra por un túnel SSH.

### 5.1 Crear las tablas y arrancar

```bash
cd ~/drg/backend
npm run db:preparar        # crea tablas y aplica migraciones; NO carga el seed (avisa que no hay usuarios)
npm run admin:crear        # pide CI, nombre y contraseña (sin mostrarla) y crea al administrador real
npm run catalogo:cargar    # una sola vez: los juegos y el menú de la landing, sin tamaños (#217)
pm2 start src/server.js --name drg --cwd ~/drg/backend
pm2 save
pm2 startup systemd -u ubuntu --hp /home/ubuntu     # imprime una línea "sudo env PATH=..."
```

Copia y ejecuta **tal cual** la línea `sudo env PATH=...` que imprime el último comando, y luego:

```bash
pm2 save
pm2 status                          # "drg" debe decir online
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/    # 200
sudo ss -ltnp | grep 3000           # Node escucha en todas las interfaces: por eso el 3000 no se abre jamás (sección 8)
```

> **Sobre el seed:** en este servidor **no se corre nunca**. Sin `PERMITIR_SEED=1` en el `.env`, `db:preparar` no lo carga y `db:seed:all` falla con un mensaje claro, sin tocar la base. **No agregues `PERMITIR_SEED` al `.env` del servidor ni copies el `.env.example`** (lo trae para desarrollo). `npm run admin:crear` también sirve para **cambiar la contraseña** de un administrador existente (mismo CI) y no necesita el servidor abierto.
>
> **Sobre `catalogo:cargar` (#217):** carga los 250 juegos y los 29 productos de la landing desde `backend/datos/catalogo-inicial/`. Va **después** de `db:preparar` (necesita las tablas) y de `admin:crear`, y se corre **una sola vez**: no duplica ni pisa nada si se repite, pero compara por nombre, así que un juego que el admin renombró se volvería a agregar con el nombre original. Los juegos quedan sin tamaño y el POS no los presta hasta que el admin les asigne uno. ⚠ Los precios del menú, la zona de cada categoría y el tamaño de cada juego son valores de prueba, pendientes de definir con el dueño (P-36 a P-38). Las fotos se sirven desde `landing/public/juegos/` del mismo clon, en `/juegos/`.
>
> ⚠ **Pendiente (se descubrió en #188):** el seed también cargaba la configuración de reservas (`configuracion`) y la tabla de descuentos por atraso. Las dos las cargan ahora las migraciones (#230 y #335). Sin seed, el servidor arranca sin pisos ni mesas. El catálogo lo carga `catalogo:cargar`; qué más hay que cargar, en qué orden y desde dónde está en [Datos reales para arrancar](datos-iniciales.md) (#197).

### 5.2 Entrar por un túnel SSH y cargar los datos reales

En tu PC, en PowerShell (déjala abierta):

```powershell
ssh -i $env:USERPROFILE\.ssh\drg-nube -L 8080:127.0.0.1:3000 ubuntu@IP_SERVIDOR
```

Abre **`http://localhost:8080`**. Es el sistema real, pero por el túnel cifrado de SSH y directo a Node (todavía no hay Nginx).

1. Entra como `ADMIN` con la CI y la contraseña que pusiste en `npm run admin:crear`.
2. Los empleados reales los crea el ADMIN desde **Empleados**, cada uno con una contraseña que **no uses en ningún otro lado**.
3. Los pisos, mesas y clientes reales se cargan desde el panel; el catálogo, con `npm run catalogo:cargar` (sección 5.1), y después el admin asigna el tamaño a cada juego. La lista completa y el orden están en [Datos reales para arrancar](datos-iniciales.md).
4. **Si el seed ya se cargó alguna vez en este servidor** (una instalación anterior a #188): **desactiva o borra** a los usuarios de prueba (CI `1234567LP`, `2345678LP` y `3456789LP`, y desde #200 `4567890LP` y `5678901LP`) después de crear al administrador real (el sistema no deja desactivar al último administrador activo, por eso se crea primero el real), y revisa los datos ficticios (clientes, productos, juegos, mesas y pisos). ⚠ Qué se borra y qué se deja lo decide Marcelo con el dueño.

## 6. Nginx: HTTPS, límites y la IP real

### 6.1 Ajustes generales

Crea el archivo de límites, que va en el contexto `http` (por eso está en `conf.d`):

```bash
sudo tee /etc/nginx/conf.d/drg-limites.conf >/dev/null <<'NGX'
# Límites de ritmo por IP (zonas compartidas de 10 MB: cabe información de unas 160.000 IP cada una)
limit_req_zone $binary_remote_addr zone=drg_login:10m   rate=30r/m;
limit_req_zone $binary_remote_addr zone=drg_publico:10m rate=60r/m;
limit_req_zone $binary_remote_addr zone=drg_api:10m     rate=30r/s;

# Cuando se pasa del límite: 429 (la app también responde 429 en sus límites)
limit_req_status 429;

# No anunciar la versión de Nginx en las respuestas ni en las páginas de error
server_tokens off;
NGX
```

**Por qué hay límites en Nginx si la app ya limita** (`limiteDeIntentos` en el login y en la consulta pública, #174 y #170): son **dos capas**. Nginx corta el ritmo bruto **antes** de que la petición llegue a Node, así que un bot que manda miles de peticiones por segundo no gasta CPU de la app ni de PostgreSQL. La app, que conoce las reglas de negocio, sigue haciendo el límite fino (por CI, por número, con espera creciente). Los límites de Nginx son generosos a propósito:

| Zona | Dónde se usa | Valor | Porqué |
|------|--------------|-------|--------|
| `drg_login` | `/api/v1/auth/` | 30 por minuto por IP, con ráfaga de 20 | Cuenta **todos** los inicios, también los correctos, y todo el personal del café comparte **una sola IP pública**: al empezar el turno entran varios a la vez. Solo corta el tráfico bruto; quien cuenta los fallos es la app, que distingue los dispositivos conocidos (RNF-13, #303). Nginx no puede hacerlo: no sabe comprobar la firma de la cookie. |
| `drg_publico` | `/api/v1/publico/puntos` y `/api/v1/publico/catalogo` | 60 por minuto por IP, con ráfaga de 20 | La app ya limita a 30 por minuto por IP y 6 por IP y número en la consulta de saldo, y 120 por minuto por IP en el catálogo; Nginx es el techo grueso. ⚠ Los celulares con datos móviles pueden compartir IP (CGNAT): si clientes reales reciben 429, se sube. |
| `drg_api` | el resto de `/api/v1/` | 30 por segundo por IP, con ráfaga de 60 | Muy por encima del uso humano de un POS; solo frena a un script. |

⚠ Todos son **valores técnicos de prueba**, no reglas del negocio: se ajustan mirando el uso real (`sudo grep ' 429 ' /var/log/nginx/access.log`).

Crea el fragmento que usan todos los `proxy_pass`:

```bash
sudo mkdir -p /etc/nginx/snippets
sudo tee /etc/nginx/snippets/drg-proxy.conf >/dev/null <<'NGX'
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
# SOBRESCRIBE X-Forwarded-For con la IP que vio Nginx (no la "agrega" a lo que mande el cliente)
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_read_timeout 60s;
NGX
```

**Cómo se conectan Nginx y la app para saber la IP real** (esto es lo que más se rompe en silencio):

- La app tiene `app.set('trust proxy', 'loopback')` (`backend/src/app.js`, #172). Significa: *solo si la petición llega desde la propia máquina (Nginx), me creo el `X-Forwarded-For`*. Así `req.ip` es la IP del visitante y los límites por IP (login, consulta pública, firma con credenciales) funcionan por visitante.
- Si Nginx **no** mandara la cabecera, `req.ip` sería siempre `127.0.0.1` y **todos los visitantes compartirían un solo contador**: un bot bloquearía a todo el mundo, incluido el cajero.
- `X-Forwarded-For $remote_addr` (en lugar de `$proxy_add_x_forwarded_for`) **descarta** lo que el cliente haya escrito en esa cabecera. Un atacante podría mandar `X-Forwarded-For: 1.2.3.4` para cambiar de «IP» en cada petición y esquivar el límite; así no puede.
- Node escucha en todas las interfaces, pero el puerto 3000 **no está abierto** en el NSG ni en `iptables` (sección 8): nadie de afuera puede llegarle directo y saltarse a Nginx. Ese cierre es parte de esta defensa.

### 6.2 Certificado de Let's Encrypt

Let's Encrypt comprueba que controlas el nombre pidiendo un archivo por HTTP en el puerto 80 (*HTTP-01*). Por eso, **solo para este paso**, se abre el 80 en el NSG y en `iptables` (sección 8), con un Nginx que **no** sirve la app: solo responde a Let's Encrypt y redirige lo demás.

1. Abre el **puerto 80** (sección 8, pasos 1 y 2). Todavía no el 443.
2. Crea la carpeta de las pruebas de Let's Encrypt y el sitio provisional (cambia los tres nombres por los tuyos, sección 2; el de la landing todavía en **nube gris**):

   ```bash
   sudo mkdir -p /var/www/certbot
   sudo tee /etc/nginx/sites-available/drg >/dev/null <<'NGX'
   server {
       listen 80 default_server;
       server_name drg.midominio.example puntos.midominio.example midominio.example;
       location /.well-known/acme-challenge/ { root /var/www/certbot; }
       location / { return 404; }
   }
   NGX
   sudo ln -sf /etc/nginx/sites-available/drg /etc/nginx/sites-enabled/drg
   sudo rm -f /etc/nginx/sites-enabled/default
   sudo nginx -t && sudo systemctl reload nginx
   ```

3. Pide **un solo certificado para los tres nombres**:

   ```bash
   sudo certbot certonly --webroot -w /var/www/certbot \
     -d drg.midominio.example -d puntos.midominio.example -d midominio.example \
     --deploy-hook "systemctl reload nginx" \
     -m CORREO_QUE_REVISAS --agree-tos --no-eff-email
   ```

   Los archivos quedan en `/etc/letsencrypt/live/drg.midominio.example/` (el nombre es el del **primer** `-d`, o sea `drg.…`). El correo es para los avisos de vencimiento: pon uno que revises.

4. Comprueba que la **renovación automática** funciona (los certificados duran 90 días y `certbot` instala un temporizador que renueva solo):

   ```bash
   systemctl list-timers | grep certbot
   sudo certbot renew --dry-run
   ```

Si ya existe un certificado solo con `drg.` y `puntos.`, se agrega el tercer nombre repitiendo el comando con `--expand`.

*Porqué `certonly --webroot` y no `certbot --nginx`:* el complemento de Nginx **reescribe** tus archivos de configuración. Con `certonly` solo obtiene el certificado y la configuración final (6.3 y sección 7) queda en el repo y en tu control, reproducible.

### 6.3 El sitio final

Cuando el certificado exista, la sección 7 da el contenido final de `/etc/nginx/sites-available/drg` (reemplaza al provisional). Allí están, por cada subdominio:

- La redirección de HTTP a HTTPS.
- **HSTS** (`Strict-Transport-Security`), que se pone **en Nginx y no en la app**, a propósito: lo decidió el PR #180 porque Nginx es quien termina el HTTPS, y si lo mandaran los dos habría dos cabeceras iguales.
- Los límites de la sección 6.1.

Lo demás (CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`) **ya lo manda la app** con `helmet` (#179). Nginx **no las repite** en los sitios que son la app. La landing no la sirve la app, así que sus cabeceras las pone Nginx (§7.2).

**HSTS, con cuidado.** Esta cabecera le dice al navegador «no entres a este sitio nunca por HTTP» durante el tiempo que indiques, y **no se puede deshacer desde el servidor** hasta que ese tiempo pase.

- Empieza con `max-age=300` (5 minutos). Cuando todo funcione, súbelo a `max-age=31536000` (un año).
- **No pongas `includeSubDomains` ni `preload`** mientras el dominio sea `orelqu.com`: ese dominio también sirve otros proyectos y sus subdominios quedarían forzados a HTTPS. Si el dominio es del negocio y solo se usa para esto, se reconsidera.

### 6.4 La IP real detrás del proxy de Cloudflare

Con la nube naranja, a Nginx le llegan las peticiones de la landing **desde una IP de Cloudflare**, no desde el visitante. Sin corregirlo, los límites por IP (Nginx y la app) contarían a miles de personas como unas pocas. Cloudflare manda la IP del visitante en la cabecera `CF-Connecting-IP`, y Nginx la usa **solo si la petición viene de un rango de Cloudflare** ([documentación oficial](https://developers.cloudflare.com/support/troubleshooting/restoring-visitor-ips/restoring-original-visitor-ips/)):

```bash
sudo mkdir -p /etc/nginx/snippets
{
  for f in ips-v4 ips-v6; do
    { curl -fsS "https://www.cloudflare.com/$f"; echo; } | tr -d '\r' | sed -n 's/^\([0-9a-fA-F.:/]\+\)$/set_real_ip_from \1;/p'
  done
  echo 'real_ip_header CF-Connecting-IP;'
} | sudo tee /etc/nginx/snippets/drg-cloudflare-ip.conf
grep -c set_real_ip_from /etc/nginx/snippets/drg-cloudflare-ip.conf   # 22 el 31/12/2026; si sale 0, no sigas
```

- El fragmento se incluye **solo en el `server` de la landing** (§7.2). `drg.` y `puntos.` van en gris y no deben creerle esa cabecera a nadie.
- Nginx cambia `$remote_addr` antes de limitar y antes de pasar `X-Forwarded-For` a la app, así que `drg-proxy.conf` y `trust proxy` (§6.1) siguen igual.
- Quien llegue directo a la IP del servidor no viene de un rango de Cloudflare: su `CF-Connecting-IP` se ignora.
- Cloudflare cambia esos rangos muy de vez en cuando: se revisan cada mes (sección 13).

**Certificado y modo de cifrado.** Una vez emitido el certificado (§6.2) y puesto el sitio final (§7.2):

1. Cambia el registro de la landing a **nube naranja**.
2. **SSL/TLS → Overview → Full (strict)**: Cloudflare se conecta a nuestro Nginx por HTTPS y exige un certificado válido. Con *Flexible* la conexión al servidor iría sin cifrar y con un bucle de redirecciones. Este modo afecta a **todos los nombres en naranja del dominio**: si el dominio tiene otros proyectos (como `orelqu.com`), revísalos antes o usa una regla de configuración solo para la landing.
3. **No actives *Always Use HTTPS*** en Cloudflare: Nginx ya redirige, y así las pruebas de Let's Encrypt por el puerto 80 llegan sin cambios.
4. Comprueba la renovación **con el proxy ya puesto**: `sudo certbot renew --dry-run`. Renueva por el mismo método (HTTP-01): la petición pasa por Cloudflare y llega a `/.well-known/acme-challenge/`, que la landing atiende en el 80 y en el 443.

## 7. Servir el sistema, la PWA de puntos y la landing

### 7.1 Las tres piezas

> **Cambió el 31/12/2026 (ADR-021, #500):** la landing vuelve a publicarse en este servidor, con el proxy de Cloudflare delante. Entre el 15/12 y el 31/12 la guía la publicaba en Cloudflare Pages (ADR-013).

| Subdominio | Qué sirve | Quién entra |
|------------|-----------|-------------|
| `drg.midominio.example` | Todo DRG: login, POS, admin, la API completa | El personal |
| `puntos.midominio.example` | **Solo** `/puntos/` (la PWA, que sirve Express desde `frontend/puntos/`) y `POST /api/v1/publico/puntos` | Los clientes |
| `midominio.example` | La landing compilada (la sirve Nginx) y `GET /api/v1/publico/catalogo` | El público |

*Porqué `puntos.` y la landing no dejan pasar el resto:* cada una necesita sus archivos y **una** ruta anónima. Todo lo demás (login, panel, importación de Excel) no tiene por qué existir para un cliente, y lo que no está expuesto no se ataca.

*Porqué subdominios separados aunque compartan servidor:* el navegador aísla cada origen, así que un error en la página pública (que carga scripts de terceros, como Google Tag Manager) no alcanza la sesión del personal.

*Porqué no hay CORS:* las dos páginas públicas llaman a la API **en su propio dominio**. Por eso `CORS_ORIGINS` y `LANDING_ORIGINS` quedan vacías.

### 7.2 El archivo de Nginx

Reemplaza el sitio provisional. Los tres nombres de ejemplo se cambian con un solo comando al final:

```bash
sudo tee /etc/nginx/sites-available/drg >/dev/null <<'NGX'
# ───── Cualquier otro nombre o la IP pelada: no se sirve nada ─────
server {
    listen 80 default_server;
    server_name _;
    return 444;
}
server {
    listen 443 ssl default_server;
    server_name _;
    ssl_reject_handshake on;
}

# ───── HTTP: solo Let's Encrypt, y todo lo demás a HTTPS ─────
server {
    listen 80;
    server_name drg.midominio.example puntos.midominio.example midominio.example;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 301 https://$host$request_uri; }
}

# ───── Sistema del personal ─────
server {
    listen 443 ssl;
    server_name drg.midominio.example;

    ssl_certificate     /etc/letsencrypt/live/drg.midominio.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/drg.midominio.example/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;

    # Súbelo a 31536000 cuando todo funcione (sección 6.3)
    add_header Strict-Transport-Security "max-age=300" always;

    # El mismo límite que acepta la app para lo que sube la caja sin internet (#576)
    client_max_body_size 1m;

    # Login y firma con credenciales
    location /api/v1/auth/ {
        limit_req zone=drg_login burst=20 nodelay;
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }

    # Subida de fotos (#463): la app acepta hasta 2 MB por foto; el margen es por el formato multipart
    location = /api/v1/fotos {
        client_max_body_size 3m;
        limit_req zone=drg_api burst=60 nodelay;
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }

    # Importación de Excel: acepta archivos más grandes
    location /api/v1/importacion/ {
        client_max_body_size 10m;
        limit_req zone=drg_api burst=60 nodelay;
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }

    location /api/v1/ {
        limit_req zone=drg_api burst=60 nodelay;
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }

    # El frontend (HTML, CSS y JS) lo sirve la misma app
    location / {
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }
}

# ───── PWA de Dragomonedas (clientes) ─────
server {
    listen 443 ssl;
    server_name puntos.midominio.example;

    ssl_certificate     /etc/letsencrypt/live/drg.midominio.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/drg.midominio.example/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;

    add_header Strict-Transport-Security "max-age=300" always;

    client_max_body_size 1k;

    location = / { return 302 /puntos/; }

    # La PWA (archivos estáticos que sirve Express)
    location /puntos/ {
        limit_req zone=drg_api burst=60 nodelay;
        limit_except GET HEAD { deny all; }
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }

    # La única ruta anónima de la API: solo POST
    location = /api/v1/publico/puntos {
        limit_req zone=drg_publico burst=20 nodelay;
        limit_except POST { deny all; }
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }

    # Todo lo demás no existe para el público
    location / { return 404; }
}

# ───── Landing (público, detrás del proxy de Cloudflare) ─────
server {
    listen 443 ssl;
    server_name midominio.example;

    # IP real del visitante, solo en este sitio (§6.4)
    include snippets/drg-cloudflare-ip.conf;

    ssl_certificate     /etc/letsencrypt/live/drg.midominio.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/drg.midominio.example/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;

    # ⚠ Falta la Content-Security-Policy: se define mirando la landing en el navegador
    add_header Strict-Transport-Security "max-age=300" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    client_max_body_size 1k;

    # La landing compilada (§7.3)
    root /var/www/mesadragon/publico;
    index index.html;

    location / { try_files $uri $uri/ =404; }

    # "expires" es el tiempo que Cloudflare y el navegador guardan cada archivo. Se usa en lugar de
    # add_header, que en un location borraría las cabeceras de arriba. Valores técnicos de prueba.
    location = /index.html { expires -1; }      # siempre se vuelve a pedir
    location /assets/      { expires 1y; }      # el nombre cambia con el contenido
    location /juegos/      { expires 1d; }
    location /images/      { expires 1d; }

    # Fotos subidas desde el panel (#463, FOTOS_DIR). Cada foto tiene un nombre único y no cambia.
    location /fotos/ { alias /var/lib/drg/fotos/; expires 1y; }

    # La única ruta de la API en este dominio: el catálogo público (#218), solo lectura. El
    # Cache-Control y el ETag los pone la app. El add_header evita que aquí se repitan las cabeceras de
    # arriba, que la app ya manda.
    location = /api/v1/publico/catalogo {
        limit_req zone=drg_publico burst=20 nodelay;
        limit_except GET HEAD { deny all; }
        add_header Strict-Transport-Security "max-age=300" always;
        proxy_pass http://127.0.0.1:3000;
        include snippets/drg-proxy.conf;
    }

    location /api/ { return 404; }

    # Renovación del certificado cuando la petición llega por HTTPS
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
}
NGX
```

Después reemplaza los dos nombres de ejemplo por los tuyos (con el ejemplo de la sección 2):

```bash
SISTEMA=drg.orelqu.com; PUNTOS=puntos.orelqu.com; LANDING=mesadragon.orelqu.com
sudo sed -i \
  -e "s/drg\.midominio\.example/$SISTEMA/g" \
  -e "s/puntos\.midominio\.example/$PUNTOS/g" \
  -e "s/midominio\.example/$LANDING/g" \
  /etc/nginx/sites-available/drg
grep -n 'server_name\|letsencrypt/live' /etc/nginx/sites-available/drg     # revisa el resultado
```

`SISTEMA` tiene que ser el **mismo nombre que pusiste primero en `certbot -d`**: certbot nombra la carpeta `/etc/letsencrypt/live/…/` con él, y el archivo de Nginx la busca con ese nombre. El mismo `sed` sirve para el sitio provisional de la sección 6.2.

Antes de recargar, **prueba la sintaxis** y luego recarga:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

### 7.3 Publicar la landing

La landing vive en la carpeta `landing/` de este repo (proyecto React aparte, [ADR-013](../03_diseno/adr/013-landing-en-el-repo.md)). Hay que **compilarla** y copiar el resultado a la carpeta que sirve Nginx. No se sirve desde `~/drg` porque Ubuntu no deja que Nginx (usuario `www-data`) entre en la carpeta personal, y así además una compilación que falla no rompe la página publicada.

```bash
sudo install -d -o "$USER" -g "$USER" -m 755 /var/www/mesadragon     # una sola vez
mkdir -p ~/scripts
cat > ~/scripts/publicar-landing.sh <<'EOF'
#!/usr/bin/env bash
# Compila la landing del clon actual y la deja publicada. La versión anterior queda en "anterior".
set -euo pipefail
DESTINO=/var/www/mesadragon

cd ~/drg/landing
npm ci
VITE_API_URL= npm run build          # vacía: la página pide /api/... a su propio dominio

rm -rf "$DESTINO/nueva"
cp -r dist "$DESTINO/nueva"
chmod -R a+rX "$DESTINO/nueva"
rm -rf "$DESTINO/anterior"
[ ! -d "$DESTINO/publico" ] || mv "$DESTINO/publico" "$DESTINO/anterior"
mv "$DESTINO/nueva" "$DESTINO/publico"
echo "Landing publicada"
EOF
chmod 700 ~/scripts/publicar-landing.sh
~/scripts/publicar-landing.sh
```

- **`VITE_API_URL`** queda **vacía**: se fija al compilar y vacía significa «el mismo dominio». No crees un `landing/.env` en el servidor.
- **Datos del catálogo:** la landing lee los juegos y el menú de la API (`GET /api/v1/publico/catalogo`, #218). Un cambio en el panel se ve en unos 5 minutos, sin volver a compilar.
- **Fotos:** las del catálogo inicial van dentro de la compilación (`/juegos/`). Las que se suben desde el panel (#463) quedan en `FOTOS_DIR` (sección 4.5): Nginx las lee de ahí en `/fotos/`, sin volver a compilar.
- **Copias en Cloudflare:** si un cambio de foto no se ve, **Caching → Configuration → Purge Everything**.
- **Probar:** `curl -I https://midominio.example` responde 200 con la cabecera `server: cloudflare`; `https://midominio.example/api/v1/publico/catalogo` trae el catálogo; `https://midominio.example/api/v1/empleados` da 404.
- ⚠ pendiente de definir con el dueño: de quién es la cuenta de Cloudflare del dominio (como el proveedor del servidor, sección 0).

### 7.4 La PWA

La PWA vive en el repo (`frontend/puntos/`) y la sirve la misma app: **no hay nada que publicar aparte**. Cada `git pull` (sección 11) la actualiza junto con el resto.

- El *service worker* tiene alcance `/puntos/` y guarda solo la «cáscara» de la PWA, nunca respuestas de la API: el saldo de un cliente no queda en el celular de otro.
- La PWA solo se puede instalar con **HTTPS**: por eso no se abre a internet sin la sección 6.
- ⚠ **Comprobar en el servidor real:** abrir `https://puntos.<dominio>/puntos/` con las herramientas del navegador (pestaña *Red*) y ver que **todo** lo que pide (fuentes, logo, íconos, `manifest`) está bajo `/puntos/`. Si pide algo fuera de esa carpeta, aparecerá como 404 y hay que agregar su `location` en el bloque de `puntos.`.
- El enlace para los clientes (un QR en la mesa o en la caja, o un botón en la landing) es `https://puntos.<dominio>/puntos/`.

### 7.5 Avisos de "Listo" en el celular (#386)

El mesero recibe una notificación cuando cocina marca un plato como Listo, aunque tenga la app minimizada o el celular bloqueado ([ADR-019](../03_diseno/adr/019-avisos-con-la-app-minimizada.md)). No tiene costo ni hace falta una cuenta: el servidor se identifica con un par de claves propias.

Se activa **una sola vez**, con el servidor ya actualizado y con HTTPS:

```bash
cd ~/drg/backend
# Genera las dos claves y las agrega al .env sin mostrarlas
node -e "const k = require('web-push').generateVAPIDKeys(); console.log('AVISOS_CLAVE_PUBLICA=' + k.publicKey + '\nAVISOS_CLAVE_PRIVADA=' + k.privateKey)" >> .env
# La dirección del sitio: la ven Google y Apple si hay un problema con los avisos
echo 'AVISOS_CONTACTO=https://drg.midominio.example' >> .env
pm2 reload drg
```

- Si falta una de las tres o las claves no son pareja, el servidor no arranca y el mensaje dice cuál (`pm2 logs drg`).
- **No se cambian** sin motivo: con claves nuevas, cada celular deja de recibir avisos hasta que se vuelve a abrir la app. La demo y el servidor del negocio llevan claves distintas.
- El servidor necesita **salida** a internet por el 443 (la tiene por defecto): les escribe a los servicios de Google, Apple, Mozilla y Microsoft. No se abre ningún puerto de entrada.
- En cada celular: entrar a la app, tocar **Activar avisos** y aceptar. En **iPhone** (iOS 16.4 o posterior) primero hay que agregarla a la pantalla de inicio desde Safari (*Compartir → Agregar a inicio*) y entrar por ese ícono.
- Si no llegan: revisar en los ajustes del celular las notificaciones de la app, No molestar y el ahorro de batería. `pm2 logs drg` muestra `Aviso de "Listo": falló …` con el servicio y el código si el problema es del envío.

### Destinos de los QR (#58)

Usar el dominio HTTPS de la landing pública. El **QR de la mesa** apunta al menú de comida en `https://<dominio>/#menu`. El catálogo de juegos se abre en `https://<dominio>/#juegos`. Ambos funcionan sin sesión. Antes de imprimir, abrir cada dirección en un celular y comprobar que, al terminar de cargar los juegos, se mantiene visible la sección elegida.

## 8. Firewall en dos capas

Dos capas independientes: si una se configura mal un día, la otra sigue protegiendo.

| Puerto | Para qué | Capa 1: NSG de Oracle | Capa 2: `iptables` de Ubuntu |
|--------|----------|-----------------------|------------------------------|
| **22** | SSH | ya lo trae la Security List; si tu IP es fija, restringe el origen a `TU_IP/32` | ya viene abierto |
| **80** | HTTP (redirige y Let's Encrypt) | regla de entrada, `0.0.0.0/0`, TCP | abrir |
| **443** | HTTPS | regla de entrada, `0.0.0.0/0`, TCP | abrir |
| 3000 | Node | **nunca** | **nunca** |
| 5432 | PostgreSQL | **nunca** | **nunca** |

**Paso 1 — NSG.** ☰ → Networking → tu VCN → Security → *Network security groups* → `drg-nube` → *Security rules* → *Add rules*: **Ingress**, origen CIDR `0.0.0.0/0`, TCP, *Destination port range* `80`, no *stateless*. Repite con `443`. (Para el §6.2 abre primero solo el 80; el 443 se abre cuando el certificado ya existe.)

**Paso 2 — `iptables`.** Las imágenes de Ubuntu de Oracle traen reglas que **rechazan todo menos SSH**, por eso aunque el NSG abra el 80, hay que abrirlo también aquí. Mira primero las reglas:

```bash
sudo iptables -L INPUT -n --line-numbers
```

Verás `ACCEPT` para estados establecidos, ICMP, loopback y el 22, y al final un `REJECT all`. **Inserta las reglas ARRIBA del `REJECT`**: si las pones al final (con `-A`), nunca se aplican, porque el `REJECT` ya cortó antes. Si el `REJECT` está en la línea 6, usa `6`; la del 443 va en la misma posición, que queda empujando al `REJECT` una línea más abajo:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80  -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
sudo iptables -L INPUT -n --line-numbers      # el 80 y el 443 deben quedar arriba del REJECT
```

**Paso 3 — Comprobar desde afuera** (desde tu celular con datos móviles, no tu Wi-Fi, o con `nmap`/un escáner de puertos en línea): deben responder el 80 y el 443; el 22 solo si lo dejaste abierto; el 3000 y el 5432 **no**.

*Porqué no `ufw`:* ver sección 1. *Porqué no se abre el 3000 ni el 5432:* solo Nginx debe ser alcanzable. Node escucha en todas las interfaces, así que **el firewall es lo único** que lo mantiene fuera de internet.

## 9. Respaldos de PostgreSQL

Implementa el [ADR-004](../03_diseno/adr/004-respaldos.md) y RF-54 (#75) para el servidor en la nube. El ADR dice que la copia **no puede quedar solo en la misma máquina**: si el servidor se pierde o alguien lo ataca, se pierde también el respaldo.

### 9.1 Cómo funciona

| Qué | Cómo |
|-----|------|
| **Cuándo** | Cada madrugada a las 04:15 (cron), al cerrar el día, a mano desde *Configuración → Respaldos* y antes de cada actualización (sección 11) |
| **Qué guarda** | Toda la base, en un archivo `drg-AAAAMMDD-HHMMSS.dump` (hora de Bolivia), y al lado un `.json` con las filas que tenía cada tabla |
| **Dónde** | En el servidor, en `RESPALDOS_DIR`, y cifrado fuera de él (9.3 y 9.4) |
| **Fotos subidas** | Cada respaldo copia las fotos nuevas a `RESPALDOS_DIR/fotos/` y nunca borra ahí. Con `RESPALDO_SUBIR`, cada foto nueva sale cifrada como `foto-<uuid>.<ext>.gpg`, con el mismo script (#463) |
| **Cuántos quedan en el servidor** | Todos los de los últimos 14 días y el primero de cada uno de los últimos 12 meses (⚠ valores de prueba, `backend/src/config/respaldos.js`) |
| **Cómo se vigila** | El administrador ve la fecha del último en *Configuración*, y un aviso en la pantalla de inicio si tiene más de un día o si algo falló |

*Porqué `pg_dump -Fc`:* un solo archivo comprimido, que `pg_restore` puede restaurar completo o por partes. Con el volumen de un café pesa pocos megas y no hace falta parar el sistema.
*Porqué se lee entero después de crearlo:* un respaldo que no se puede abrir no sirve, y es mejor saberlo ese día.
*Porqué cron y no un reloj dentro de la app:* se respalda aunque la app esté caída, que es cuando más falta hace.
*Porqué el `.json` va aparte y no en una tabla:* si se pierde la base, esa información tiene que seguir ahí.
*Porqué los viejos se borran solo después de un respaldo bueno:* si los respaldos empiezan a fallar, los anteriores se quedan.

### 9.2 Activarlos en el servidor

Sin `RESPALDOS_DIR` no hay respaldos (así, en desarrollo, cerrar el día no crea archivos).

```bash
sudo install -d -o "$USER" -g "$USER" -m 700 /var/backups/drg
echo 'RESPALDOS_DIR=/var/backups/drg' >> ~/drg/backend/.env
cd ~/drg/backend && npm run -s respaldo:crear        # el primero, a mano
pm2 reload drg                                       # para que la app lea la variable
```

Tiene que decir `Respaldo listo: drg-….dump`, y avisar que todavía no hay copia fuera del servidor.

### 9.3 Cifrar con una llave pública (la privada nunca está en el servidor)

La copia local queda sin cifrar: está en el mismo disco que la base, así que cifrarla no agrega protección. La que **sale** del servidor tiene datos personales (CI y teléfonos de empleados, teléfonos de clientes) y viaja a una cuenta ajena: esa va siempre cifrada, y el sistema no arranca si se configura la subida sin la llave.

Hay dos maneras de cifrar. **Con una contraseña** (`gpg --symmetric`) obliga a guardar la contraseña en el servidor para que el respaldo corra solo, y quien entre al servidor se lleva contraseña y copias. **Con una llave pública** el servidor solo puede *cifrar*; para *abrir* hace falta la llave privada, que se guarda **fuera** del servidor. Es la que elegimos.

En **tu PC** (no en el servidor; en Windows, desde *Git Bash*, que trae `gpg`):

```bash
gpg --quick-generate-key "drg-respaldos" default default never    # pide una frase de contraseña: guárdala bien
gpg --export --armor drg-respaldos > drg-respaldos.pub.asc         # SOLO la pública
gpg --export-secret-keys --armor drg-respaldos > drg-respaldos.privada.asc   # guárdala fuera de la PC: gestor de contraseñas o USB
```

Copia **solo** `drg-respaldos.pub.asc` al servidor e impórtala:

```bash
gpg --import ~/drg-respaldos.pub.asc && rm ~/drg-respaldos.pub.asc
```

> **Si se pierde la llave privada (o su frase), las copias cifradas no se pueden abrir nunca.** Guarda la privada en dos lugares, y que el dueño sepa dónde está (⚠ quién la guarda lo decide el dueño, P-14). La llave privada **nunca** va al repo ni al servidor.

### 9.4 Subir la copia fuera del servidor

Después de cada respaldo, la app llama al programa de `RESPALDO_SUBIR` con la ruta del archivo ya cifrado. Que sea un script aparte permite cambiar de destino sin tocar el código. ⚠ **El destino lo decide Marcelo (P-14).**

| Opción | A favor | En contra |
|--------|---------|-----------|
| **A · Cloudflare R2** (recomendada, valor de prueba) | Otro proveedor: si se pierde la cuenta de Oracle, las copias siguen. Un *bucket lock* impide borrarlas, también a quien tome el servidor. 10 GB por mes gratis | Hay que activar R2 en la cuenta del negocio (⚠ puede pedir una tarjeta) |
| **B · Object Storage de Oracle** | Sin llaves en el disco. Entra en el cupo gratuito | Misma cuenta que el servidor: si se cierra o la suspenden, se pierden las dos cosas |
| **C · Google Drive** con `rclone` | El dueño ve los archivos en su Drive | El permiso guardado en el servidor también deja borrar las copias |

**Opción A · Cloudflare R2**

1. En el panel de Cloudflare → **R2** → crea un *bucket* privado `drg-respaldos`.
2. En el *bucket* → **Settings**: en **Bucket lock rules**, una regla que retenga todo **30 días** (⚠ valor de prueba); en **Object lifecycle rules**, borrar lo que tenga más de **365 días** y cuyo nombre empiece con **`drg-`** (el prefijo es obligatorio: sin él se borrarían las copias de las fotos, `foto-…`, que se suben una sola vez) (⚠ valor de prueba). Con dos respaldos por día de 5 MB son unos 4 GB al año.
3. **R2 → Manage API Tokens** → token con permiso **Object Read & Write**, solo para ese *bucket*. Muestra dos claves una sola vez.
4. En el servidor (reemplaza lo que está en mayúsculas):

   ```bash
   sudo apt-get install -y rclone            # 1.59 o más nueva; Ubuntu 24.04 trae la 1.60
   mkdir -p ~/.config/rclone ~/scripts
   ( umask 077; cat > ~/.config/rclone/rclone.conf <<'EOF'
   [respaldos]
   type = s3
   provider = Cloudflare
   access_key_id = ACCESS_KEY_ID
   secret_access_key = SECRET_ACCESS_KEY
   endpoint = https://ACCOUNT_ID.r2.cloudflarestorage.com
   acl = private
   no_check_bucket = true
   EOF
   )
   cat > ~/scripts/subir-respaldo.sh <<'EOF'
   #!/usr/bin/env bash
   # Copia fuera del servidor el archivo cifrado que recibe
   set -euo pipefail
   rclone copyto "$1" "respaldos:drg-respaldos/$(basename "$1")"
   EOF
   chmod 700 ~/scripts/subir-respaldo.sh
   ```

**Opción B · Object Storage de Oracle:** un *bucket* privado; un grupo dinámico con la instancia y una política que **solo le deje crear objetos** (⚠ sin probar): `Allow dynamic-group GRUPO to manage objects in compartment mesa-dragon where all {target.bucket.name='drg-respaldos', request.permission='OBJECT_CREATE'}`. Con la OCI CLI instalada, el script llama a `oci os object put --auth instance_principal --bucket-name drg-respaldos --file "$1" --name "$(basename "$1")" --force` (con la ruta completa de `oci`: cron no lee tu `PATH`).

**Opción C · Google Drive:** un remoto `respaldos` de tipo `drive` en `rclone`, con una cuenta que no sea la principal, y el mismo script de la opción A.

**Conectarlo** (cualquier opción):

```bash
cat >> ~/drg/backend/.env <<EOF
RESPALDO_SUBIR=$HOME/scripts/subir-respaldo.sh
RESPALDO_LLAVE_GPG=drg-respaldos
EOF
cd ~/drg/backend && npm run -s respaldo:crear; echo "código $?"
pm2 reload drg
```

`código 0`: el respaldo está y la copia salió. `código 2`: el respaldo está en el servidor, pero la copia no salió (el motivo está en la salida y en el panel). `código 1`: no hay respaldo.

### 9.5 Programarlo

El servidor trabaja en **UTC** (compruébalo con `timedatectl`): Bolivia es UTC-4. Una hora de la madrugada en Bolivia, cuando el café está cerrado:

```bash
( crontab -l 2>/dev/null; echo '15 8 * * * cd $HOME/drg/backend && PATH=/usr/local/bin:$PATH npm run -s respaldo:crear >> $HOME/respaldo.log 2>&1' ) | crontab -
```

Eso corre a las 08:15 UTC, que son las **04:15** en Bolivia. El `PATH` va escrito porque cron no busca en `/usr/local/bin`, que es donde está Node. **Al día siguiente**, comprueba en *Configuración → Respaldos* que el último sea *el de cada madrugada*.

## 10. Restaurar un respaldo

Un respaldo que nunca se restauró es una esperanza, no un respaldo (RNF-07). **Se prueba la restauración antes de abrir al público y después cada cierto tiempo** (⚠ cada cuánto, a definir; propuesta: una vez al mes).

`npm run respaldo:restaurar -- ARCHIVO BASE` restaura en una base **vacía** del mismo servidor y compara, tabla por tabla, las filas con las que había al respaldar. Si la base ya tiene tablas no la toca, así que no puede pisar la que está en uso. Si algo falla, la deja vacía.

### 10.1 Probar la restauración sin tocar la base viva

```bash
cd ~/drg/backend
ARCHIVO=$(ls -t /var/backups/drg/drg-*.dump | head -1)          # el más reciente
sudo -u postgres createdb -O drg mesa_dragon_prueba
npm run -s respaldo:restaurar -- "$ARCHIVO" mesa_dragon_prueba   # tiene que decir "Coincide, tabla por tabla"
sudo -u postgres dropdb mesa_dragon_prueba
```

**La copia de afuera también se prueba.** Baja una del destino, ábrela **en tu PC**, que tiene la llave privada, y súbela al servidor en una carpeta aparte para restaurarla como arriba:

```bash
gpg --decrypt drg-AAAAMMDD-HHMMSS.dump.gpg > drg-AAAAMMDD-HHMMSS.dump
```

Sola, sin su `.json`, no se puede comparar: el comando lo avisa y muestra cuántas filas quedaron en cada tabla. Si ese respaldo todavía está en el servidor, copia su `.json` al lado y sí compara.

*Detalle:* `pg_restore` restaura en la misma versión de PostgreSQL o en una más nueva, no en una más vieja.

**Las fotos.** `respaldo:restaurar` las devuelve desde la carpeta `fotos/` que esté **junto al `.dump`**. En el servidor ya está (`/var/backups/drg/fotos/`). Si solo queda la copia de afuera, baja las `foto-*.gpg` junto con el respaldo, descífralas en tu PC (en *Git Bash*) y súbelas a una carpeta `fotos/` al lado del `.dump`:

```bash
mkdir -p fotos
for f in foto-*.gpg; do gpg --decrypt "$f" > "fotos/${f%.gpg}"; done
```

### 10.2 Restaurar de verdad (la base se perdió o se dañó)

Esto **reemplaza** la base viva con el respaldo: lo trabajado después del respaldo se pierde (el ADR-004 acepta hasta un día).

```bash
cd ~/drg/backend
ARCHIVO=/var/backups/drg/drg-AAAAMMDD-HHMMSS.dump        # el que quieras
pm2 stop drg
sudo -u postgres psql -v ON_ERROR_STOP=1 \
  -c "ALTER DATABASE mesa_dragon RENAME TO mesa_dragon_anterior" \
  -c "CREATE DATABASE mesa_dragon OWNER drg"
npm run -s respaldo:restaurar -- "$ARCHIVO" mesa_dragon
npm run db:preparar     # aplica migraciones pendientes si el código es más nuevo que el respaldo
pm2 start drg && sleep 3
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/
```

Se **renombra** la base vieja en lugar de borrarla: si algo sale mal, está ahí. Se borra cuando todo se comprobó:

```bash
sudo -u postgres psql -c "DROP DATABASE mesa_dragon_anterior"
```

> **En un servidor nuevo y vacío** (se perdió todo el servidor): repite las secciones 3 a 4, **no corras `db:preparar` antes** de restaurar (dejaría las tablas creadas y la restauración se negaría), crea la base vacía y restaura la copia de afuera como arriba, con la carpeta `FOTOS_DIR` creada (sección 4.5) y las fotos descifradas en `fotos/` junto al `.dump` (sección 10.1). Como el respaldo trae la tabla de migraciones, `db:preparar` después solo aplica lo que falte. El seed no se carga en ningún caso (#188). Hay que **recrear `backend/.env`** (el `JWT_SECRET` nuevo cierra las sesiones abiertas, y no pasa nada), volver a hacer los DNS y el certificado, y **activar otra vez los respaldos** (sección 9).

## 11. Actualizar después de un merge

Equivale en el servidor a lo que `CONTRIBUTING.md` pide en cada máquina: `git pull` y, si hubo migraciones, `npm run db:preparar`. Con respaldo antes, porque una migración puede cambiar datos.

```bash
cat > ~/scripts/actualizar-drg.sh <<'EOF'
#!/usr/bin/env bash
# Trae lo último de main, respalda, aplica migraciones nuevas, reinicia la app y publica la landing.
set -euo pipefail

echo "==> Respaldo antes de actualizar"
cd ~/drg/backend
# Código 2: el respaldo está en el servidor, pero falló la copia de afuera. Alcanza para actualizar
npm run -s respaldo:crear -- actualizacion || [ $? -eq 2 ]

cd ~/drg
ANTES=$(git rev-parse --short HEAD)
git fetch origin
git checkout main
git pull --ff-only origin main        # falla (en vez de mezclar) si el servidor tiene cambios locales
echo "==> Cambios de $ANTES a $(git rev-parse --short HEAD):"
git --no-pager log --oneline "$ANTES..HEAD"

cd backend
npm ci
npm run db:preparar                   # solo aplica migraciones pendientes; nunca carga el seed
pm2 reload drg
sleep 2
curl -fsS -o /dev/null -w "Respuesta local: %{http_code}\n" http://127.0.0.1:3000/
~/scripts/publicar-landing.sh         # sección 7.3
git -C ~/drg log -1 --format="Versión instalada: %h %s"
EOF
chmod 700 ~/scripts/actualizar-drg.sh
```

Para actualizar, cada vez (desde tu PC):

```powershell
ssh -i $env:USERPROFILE\.ssh\drg-nube ubuntu@IP_SERVIDOR "~/scripts/actualizar-drg.sh"
```

Cosas a saber:

- **Quién puede mergear** es solo Marcelo; **quién actualiza el servidor** también. Un merge no cambia el servidor solo: pasa cuando se corre este script.
- El **frontend y la PWA** son archivos que sirve la app: no hay paso de compilación. La **landing** sí se compila: este script llama a `publicar-landing.sh` (sección 7.3, hay que haberlo creado). Si esa compilación falla, el sistema ya quedó actualizado y la página sigue con la versión anterior.
- Si `db:preparar` falla, la app **sigue corriendo con la versión anterior** (`pm2 reload` viene después), pero la base pudo quedar a medias de una migración. Para volver atrás, lo seguro es **restaurar el respaldo de este mismo script** (sección 10.2) y volver al commit anterior (`git checkout <ANTES>`). No improvises con `db:migrate:undo`: solo se usa si la migración lo permite y se probó su `down`.
- Cuando un PR traiga una variable de entorno nueva (como `CORS_ORIGINS` en #179), el PR lo dice y se agrega al `.env` **antes** de actualizar: una variable inválida detiene el arranque a propósito.

## 12. Antes de abrir al público

**Esta lista es la puerta.** Hasta que todo esté marcado, el servidor no se abre con datos reales (el ADR-010 lo exige). Marca cada línea en tu copia de trabajo, no en este archivo.

### 12.1 Cuentas y claves

- [ ] El administrador real se creó con `npm run admin:crear` (sección 5.1), con una contraseña que no se usa en ningún otro lado, y **el seed nunca se cargó** en este servidor.
- [ ] `backend/.env` **no** tiene `PERMITIR_SEED`. Comprobado: `grep PERMITIR_SEED backend/.env` no imprime nada.
- [ ] Si el seed se cargó alguna vez: los usuarios de prueba (`1234567LP`, `2345678LP`, `3456789LP`, `4567890LP`, `5678901LP`) están desactivados o borrados, y se comprobó que `drg-desarrollo` ya no entra.
- [ ] No hay datos ficticios (clientes, productos, mesas) en el servidor, o fueron revisados y reemplazados.
- [ ] `backend/.env` tiene permisos `600` y `JWT_SECRET` y la clave de la base son **de este servidor** (no copiadas del `.env` de desarrollo ni de la demo).
- [ ] La verificación en dos pasos está activa en las cuentas de Oracle y de Cloudflare.

### 12.2 Vulnerabilidades de las dependencias

El 10/12/2026, `npm audit` reportaba **26 vulnerabilidades, entre ellas 1 alta y 1 crítica** (las cifras cambian cada día). El job *Dependencias* del CI pasa porque solo falla con críticas *de lo que va a producción*, así que **no son un bloqueo automático: hay que mirarlas a mano** antes de abrir. Detalle del proceso en [`dependencias.md`](dependencias.md).

```bash
cd ~/drg/backend
npm audit --omit=dev          # lo que realmente corre en producción: lo que importa antes de abrir
npm audit                     # todo, con las herramientas de pruebas
```

- [ ] Se revisó **cada** vulnerabilidad alta y crítica: ¿está en lo que corre en producción (`--omit=dev`) o solo en herramientas de desarrollo (Jest, nodemon, sequelize-cli)? Las de desarrollo no ponen en riesgo al servidor, pero el servidor las instala con `npm ci` (sección 4.4): por eso se anota cuáles son.
- [ ] Para las de producción: se actualizó, se reemplazó el paquete o se **documentó por escrito** por qué no es explotable aquí (qué ruta lo usa y quién puede alcanzarla). Ejemplo ya documentado: `uuid` dentro de `sequelize` (moderada), que solo se llama sin el argumento que dispara la falla.
- [ ] **No se usó `npm audit fix --force`.** Sube dependencias a versiones con cambios incompatibles sin revisarlas, y a veces el «arreglo» es una versión *más vieja*. Se usa `npm audit fix` (sin `--force`), que respeta los rangos de `package.json`, en una issue y PR aparte (`chore`), con las pruebas en verde.
- [ ] Las que queden sin arreglar están escritas en `dependencias.md` con el motivo.

### 12.3 Red y servidor

- [ ] HTTPS funcionando en los tres nombres, `sudo certbot renew --dry-run` sin errores, y HSTS subido de `max-age=300` a `31536000` (sección 6.3).
- [ ] La landing carga por Cloudflare (nube naranja, *Full (strict)*) y su catálogo aparece; `sudo grep catalogo /var/log/nginx/access.log` muestra la IP del visitante y no una de Cloudflare.
- [ ] Desde afuera: el 80 redirige a HTTPS; el 443 responde; **el 3000 y el 5432 no**; entrar por la **IP pelada** no muestra nada (sección 7.2).
- [ ] `https://puntos.<dominio>/` **no** muestra el login, y `https://puntos.<dominio>/api/v1/empleados` da 404.
- [ ] Prueba del límite: 12 inicios de sesión fallidos seguidos desde tu PC terminan en `429` (de Nginx o de la app), y desde otra red sigues pudiendo entrar con la contraseña correcta.
- [ ] La IP que ve la app es la real: después de la prueba anterior, un inicio de sesión desde **otra red** (el celular con datos móviles) sigue funcionando. Si fallara también, todos comparten un solo contador y falta el `X-Forwarded-For` (sección 6.1).
- [ ] Los respaldos están activados y programados (sección 9): *Configuración → Respaldos* no muestra avisos y, al día siguiente, el último es *el de cada madrugada*.
- [ ] Una **restauración de prueba** se hizo con éxito (sección 10.1) y la copia externa llega de verdad al destino (se abrió una en tu PC con la llave privada).
- [ ] `unattended-upgrades` activo, `sshd` sin contraseñas, `fail2ban` (si se instaló) corriendo.

### 12.4 Si se corta el internet del café

El sistema vive en la nube (ADR-010), pero **la PC de caja sigue trabajando sin conexión** ([ADR-016](../03_diseno/adr/016-modo-sin-internet.md), RNF-11): toma órdenes, imprime y cobra, y al volver internet sube todo sin duplicar. Los celulares de meseros, cocina y cafetería no sirven si dependen del WiFi del local.

Antes de abrir al público, con el servidor ya en HTTPS (sin HTTPS el navegador no deja activar el modo):

- [ ] En la PC de caja, entrar como administrador y en **Administración → Órdenes sin internet** pulsar **Marcar este navegador como caja** (fuera del modo privado). Se hace una vez por navegador; si se borran sus datos, hay que repetirlo.
- [ ] Hacer una prueba de corte: con el día abierto, desconectar internet, pulsar **Trabajar sin internet**, cobrar una mesa de prueba, reconectar y ver que sube.
- [ ] Imprimir la [guía de papel](guia-papel-sin-internet.md) y dejarla en la caja: explica qué hace el personal y qué se anota en papel porque el modo no lo cubre.

⚠ Pendiente de definir con el dueño: si habrá internet de respaldo (P-47), qué se hace si el corte cae al abrir o cerrar el día (P-50) y a nombre de quién queda lo hecho (P-51).

### 12.5 Lo que el dueño tiene que haber aceptado

- [ ] Costos y quién es dueño del servidor y del dominio, respondidos por el dueño (sección 0). El ADR-010 ya está *Aceptado* y RNF-01 actualizado.
- [ ] Texto del aviso de privacidad de la PWA aprobado (P-26 del plan de puntos).

## 13. Mantenimiento y si algo falla

**Cada semana (5 minutos):**

```bash
ls -t /var/backups/drg/*.dump | head -1    # ¿el último respaldo es de ayer o de hoy? (también en el panel)
tail -n 3 ~/respaldo.log                   # cómo salieron los de la madrugada
pm2 status
df -h /                                    # el disco no debe pasar del 80 %
[ -f /var/run/reboot-required ] && echo "Hay que reiniciar el servidor (parches del kernel)"
```

**Cada mes:** `npm audit --omit=dev` (sección 12.2), volver a generar el fragmento de IP de Cloudflare (§6.4) y recargar Nginx, una restauración de prueba (sección 10.1) y revisar la facturación del proveedor (que siga en 0 si se usa solo el cupo gratuito).

**Registros de la aplicación (#70).** Pino escribe JSON en la salida estándar, incluidos los errores. Para seguir los errores y fallos de arranque (niveles 50 y 60), usa `pm2 logs drg --out --raw --lines 100 | grep --line-buffered -E '"level":(50|60),'`. El filtro `--err` de pm2 solo muestra la salida de error del proceso.

Para cambiar el nivel mínimo, edita `LOG_LEVEL` en `backend/.env` y ejecuta `pm2 restart drg`. Si la variable ya viene del entorno de pm2, tiene prioridad sobre el archivo. En ese caso usa, por ejemplo, `LOG_LEVEL=warn pm2 restart drg --update-env`. Los niveles de menor a mayor son `trace`, `debug`, `info` (predeterminado), `warn`, `error` y `fatal`. Con `fatal` se omiten los errores HTTP. Un valor inválido genera un aviso y se usa `info`.

**Todos los registros:** `pm2 logs drg --lines 100` (la app), `sudo tail -f /var/log/nginx/error.log` y `sudo tail -f /var/log/nginx/access.log` (Nginx). Para que los registros de pm2 no llenen el disco: `pm2 install pm2-logrotate`.

**Registro de accesos (RNF-12, #192):** quién entró y qué intentos fallaron, en `~/drg/backend/logs/accesos-AAAA-MM-DD.log`, un archivo por día. **No hay que configurar la rotación:** la app borra sola lo que pasó de una semana. Por eso esa carpeta **no se agrega a los respaldos** (duraría más que esa semana). Los campos están en [`seguridad.md`](../03_diseno/seguridad.md#22-registro-de-accesos-rnf-12-192).

```bash
cd ~/drg/backend/logs
tail -n 20 accesos-$(TZ=America/La_Paz date +%F).log                    # lo último de hoy
grep -hE '"resultado":"(fallido|bloqueado)"' accesos-*.log              # todo lo que falló en la semana
grep -hE '"resultado":"(fallido|bloqueado)"' accesos-*.log \
  | grep -oE '"ip":"[^"]+"' | sort | uniq -c | sort -rn                 # ¿desde qué IP insisten más?
```


| Síntoma | Qué mirar |
|---------|-----------|
| `ssh` no conecta | Instancia *Running*; usuario `ubuntu` y la llave correcta (`-i`); si restringiste el 22 a tu IP, quizá cambió. |
| El sitio no carga, pero por el túnel sí | Casi siempre es el NSG (sección 8, paso 1) o `iptables` (paso 2): `curl -I https://127.0.0.1 -k` desde el servidor responde, entonces es la red. |
| 502 Bad Gateway | La app no corre: `pm2 status` y `pm2 logs drg --lines 50`. |
| 429 para todos los clientes | Un límite muy bajo o muchos clientes detrás de la misma IP (CGNAT): `grep ' 429 ' /var/log/nginx/access.log`; sube el valor de la zona. |
| 429 para todo el personal en el café | Si la respuesta trae `DEMASIADOS_INTENTOS`, lo puso la app: solo afecta a los equipos donde nadie entró en los últimos 30 días (#303); el registro de accesos dice quién falla. Si no lo trae, fue Nginx: se sube el límite de `drg_login`. |
| «No se pudo verificar» el certificado / HTTPS caduca | `sudo certbot renew` y `sudo systemctl reload nginx`; `systemctl list-timers \| grep certbot`. |
| Todos los usuarios con la misma IP en los límites (`::1` o `127.0.0.1`) | Falta el `X-Forwarded-For` de Nginx o `trust proxy` (sección 6.1). |
| Error de `bcrypt` al hacer login o `npm ci` | `npm install-scripts approve bcrypt` y `npm rebuild bcrypt`. |
| Se reinició el servidor y la app no volvió | Repite `pm2 startup systemd -u ubuntu --hp /home/ubuntu` (sección 5.1) y `pm2 save`. |
| `Faltan variables de entorno` o `CORS_ORIGINS: …` al arrancar | Falta o está mal una variable del `.env`; el mensaje dice cuál. |

## 14. Pausar o eliminar el servidor

- **Pausar para liberar el cupo** (una instancia *detenida* sigue contando): terminarla **conservando el boot volume**, dejar la IP reservada y los DNS como están; para volver, se crea una instancia desde ese volumen y se reasigna la IP.
- **Eliminar del todo**, en este orden: **primero los tres registros DNS** (sección 2), luego terminar la instancia **borrando** el boot volume (borra la base y todo lo que haya dentro: antes, un respaldo cifrado a un lugar seguro), la IP reservada, la regla y el NSG, y el bucket y la política de respaldos si los hay. Revisa después que no queden volúmenes sueltos y que la facturación esté en 0.

## 15. Qué falta probar en un servidor real

Esta guía **no se ejecutó de punta a punta**. Lo ya probado y lo pendiente:

| Parte | Estado |
|-------|--------|
| Instancia Ubuntu 24.04 ARM normal, `npm ci` con dependencias de desarrollo, `db:preparar`, pm2, regla de `iptables` arriba del `REJECT`, IP reservada (secciones 3, 4, 5.1, 8) | ✅ Probado en vivo en una instancia de prueba (por HTTP) |
| Configuración de Nginx (secciones 6 y 7) | 🔶 Probada con Nginx 1.24 (el de Ubuntu 24.04), un certificado autofirmado y un servidor Node de mentira: `nginx -t` correcto, HTTP redirige a HTTPS, `puntos.` solo deja pasar `/puntos/` y el `POST` de saldo (el resto da 404 o 403), la IP pelada no recibe nada, `X-Forwarded-For` llega con la IP vista por Nginx y los límites responden 429 pasada la ráfaga. **No se probó con la app real, con tráfico real ni con un certificado de Let's Encrypt** |
| Respaldo, restauración y cron (secciones 9 y 10) | 🔶 Ejecutados el 24/12/2026 en un Ubuntu 24.04 con PostgreSQL 16, pm2, gpg y cron, con datos del seed: el respaldo, la copia cifrada, la restauración de prueba y la de verdad. **Falta hacerlo en el servidor real, con datos reales** |
| Script de actualización (sección 11) | 🔶 Revisado con `shellcheck` y probado su paso de respaldo. No se ejecutó entero |
| Certificado de Let's Encrypt y su renovación | ⬜ Pendiente |
| Subir la copia a Cloudflare R2, a Oracle o a Drive (9.4) | ⬜ Pendiente, depende de P-14. El script se probó con `rclone` 1.60 hacia una carpeta |
| PWA bajo `puntos.` (7.4) | ⬜ Pendiente: la PWA ya está en `main`, pero no se probó en un servidor real |
| Landing en este servidor: compilación, Nginx, proxy de Cloudflare, IP real y renovación (6.4, 7.2 y 7.3) | ⬜ Pendiente. Solo se comprobó que `landing/` compila con `VITE_API_URL` vacía (con Node 22). El bloque de Nginx de la landing no se probó con `nginx -t` |

Al probarla de verdad, cada corrección va a esta guía en un PR aparte (con su issue).
