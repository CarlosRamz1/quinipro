# QuiniPro — Contexto completo del proyecto

> Versión pública del documento de contexto (sin datos de infraestructura). Última actualización: 26/11/2026.
> Reglas del juego y permisos al detalle: `docs/REGLAS.md`.

## 1. Qué es y por qué

App de **quinielas de fútbol** para grupos (empezó para una oficina; debe soportar muchos grupos y
cientos de personas). Reemplaza los papelitos: picks en el celular, cierre automático al pitazo, tabla en vivo
y resultados que llegan solos.

- **Nombre:** QuiniPro (logo: letras "QP" en Kanit ExtraBold Italic, negro sobre verde lima).
  Nombres descartados: Pitazo (albur), Quiniela Pro (ya existe en App Store).
- **No se cobra ni se maneja dinero.** La app solo muestra quién pagó (lo marca el admin). Decisión firme:
  cobrar comisión del pozo implicaría permisos de SEGOB y obligaciones antilavado.
- **Objetivo de calidad:** diseño y experiencia "para ganar un concurso de UI/UX". Moderno, sencillo, oscuro.
- **Dueño del proyecto:** el súper admin. Empresa paraguas: Automata (automataia.net).

## 2. Estado actual (en producción)

- **URL:** https://quinipro.automataia.net (PWA instalable; el dueño ya la tiene instalada).
- **Código:** https://github.com/CarlosRamz1/quinipro (rama `main`) y copia local en
  `C:\Users\carl-\OneDrive\Documentos\AUTOMATA\QUINIELA`.
- **Diseño de referencia:** lienzo de Claude Design "Quiniela · Diseño de pantallas"
  (https://claude.ai/artifact/C6WTV2xMZxZMv7gjBo2puC): Entrada, Jornada, Partido en vivo, Tabla, Admin y logo.
- **Pruebas:** 45 automáticas (`python -m unittest -v`), incluyen datos reales de ESPN del 26/11/2026.

### Funciona hoy
- Entrada por **enlace de invitación** + nombre (sin contraseñas; sesión con token, en BD solo el hash).
  No se permiten nombres repetidos en un grupo (sin importar mayúsculas/acentos). Si alguien abre la invitación
  y luego instala sin entrar, la app recuerda la invitación (`qp_invitacion`). La guía para instalar ya no está
  en la pantalla de invitación: se instala después de entrar.
- **Sesión en la app instalada:** Android comparte sesión con Chrome. En iPhone (Safari y la app instalada no la
  comparten) el manifest se reemplaza por uno con `start_url=/#/entrar/<token>` y la guía de instalación pone
  esa dirección, para que el ícono abra ya con la cuenta. Pendiente probarlo en un iPhone real.
- **Código de acceso (6 letras, un uso, 24 h; tabla `codigos_acceso`):** resuelve que quien se unió desde el
  navegador de WhatsApp (o cualquier otro) no tiene sesión en la app instalada. La app sin sesión pide el código;
  se ve al reabrir la invitación donde te uniste, en la guía de instalación ("Antes de instalar") y en el rescate
  del admin (Admin → Miembros). Al canjearlo se emite un token nuevo (la sesión anterior se cierra). En Android
  dentro de WhatsApp/FB/IG la guía ofrece "Abrir en Chrome" (`intent://…/?c=CODIGO`), que entra sin escribir nada.
  Freno: 15 intentos fallidos por IP cada 10 min. Con nombre repetido, el mensaje lleva al campo del código.
  **Código escrito en "Tu nombre" (4/12/2026):** alguien escribió su código en el campo del nombre y se creó un
  miembro "Whg9za" (llegó tarde, así que no entró a la quiniela; solo se veía en Admin → Miembros). Ahora, si el
  nombre parece código (6–8 letras/números pegados con algún número), la app intenta canjearlo y entra a su cuenta;
  si no es válido, avisa y lo pasa al campo del código. Los códigos siempre llevan al menos un número, para que un
  nombre normal nunca choque con un código. El mismo freno de intentos aplica en ese camino.
- **Rescate de sesión:** Admin → Miembros → "Nuevo enlace de acceso" (misma cuenta y picks; el anterior deja de
  servir). Un co-admin no puede para el dueño ni para admins de otros grupos; solo el súper admin.
- **Jornada:** botones Local / Empate / Visita, se guarda solo; cada partido se **bloquea a su pitazo**;
  aviso de "cierra en X min"; **partido estelar** con marcador para desempate; aviso "¡Quiniela completa!";
  botón "Listo". Tocar el pick ya marcado no lo quita (solo se cambia a otra opción).
- **Picks revelados** solo después del pitazo (ni admins los ven antes; lo garantiza el servidor).
- **Historial de picks** (tabla `historial_picks`): cada alta/cambio con hora; los admins lo ven en la
  pantalla del partido después del pitazo. Empezó a guardarse el 29/11/2026.
- **Cierre de inscripción:** quien se une antes del primer pitazo entra a la quiniela; después, queda en el grupo
  y entra a partir de la siguiente ("Esta jornada ya arrancó, ¡nos vemos en la siguiente!"). Sin excepciones.
  Al armar una quiniela, el admin elige "Quién participa" (todos palomeados; "Nuevo" = no estuvo en la anterior).
  Quien no participa ve partidos y tabla, pero no el pozo ni puede poner picks.
- **Entrada y pozo (informativos):** `quinielas.cuota` (pesos) y `mostrar_pozo`. Pozo = cuota × pagados
  marcados. Se ve en la invitación (cada quiniela abierta), la Jornada y la Tabla; el mensaje de "Copiar
  invitación" incluye la entrada. El admin edita la entrada y el interruptor en Admin; con el pozo oculto los
  participantes solo ven la entrada.
- **Tabla en vivo** (Server-Sent Events): podio, flechas sube/baja, tu lugar fijo abajo. Desde el 5/12/2026:
  buscador que sí filtra (incluye a los del podio, sin acentos ni mayúsculas, X para limpiar, "Nadie con ese
  nombre", no se borra con las actualizaciones en vivo); "pts" bajo los puntos; "+N en vivo" para quien va
  acertando un partido en juego; "Hasta N pts" (puntos que aún puede alcanzar: los suyos ya seguros + partidos
  sin terminar con pick); estrella con la distancia del desempate (solo cuando el estelar ya tiene marcador).
  Los empates comparten lugar (8°, 8°…). **Tocar a alguien** abre sus picks (`#/q/{id}/tabla/u/{uid}`,
  `GET /api/quinielas/{id}/personas/{uid}`): solo partidos ya empezados, con acertó/falló, y su marcador del
  estelar si ya empezó; los demás dicen "N partidos por empezar".
- **Inicio:** todas las quinielas activas de todos tus grupos (varias a la vez), con picks faltantes.
- **Admin del grupo:** armar quiniela (varias ligas, estrella = estelar; "Armar siguiente" crea otra en el
  mismo grupo sin cerrar la actual), pagos con filtros y "marcar todos",
  copiar/cambiar invitación, miembros y roles, elegir qué quiniela administrar, zona de borrado.
- **Editar quiniela** (Admin → "Editar esta quiniela", `PUT /api/quinielas/{id}`): nombre, quitar/agregar partidos
  que no han empezado y cambiar el estelar (si ni el actual ni el nuevo empezaron; se borran los marcadores de
  desempate). Queda en bitácora y los participantes ven en la Jornada "El admin cambió esta quiniela: …" hasta
  tocar "Entendido" (`quinielas.aviso`/`aviso_utc`). No se edita una quiniela terminada.
- **Desempate opcional (7/12/2026):** switch "Desempate con partido estelar" en Armar y Editar (encendido por
  default). Apagado = `estelar: null`, sin tarjeta de marcador en la Jornada, sin estrella en la Tabla
  (`tabla.con_desempate=false`) y los empatados comparten lugar. Al editar solo se activa/quita si no ha empezado
  ningún partido de la quiniela (409 si ya arrancó).
- **Súper admin:** enlaces de un solo uso para que otra persona cree su propio grupo (con nota de a quién se
  dio; los no usados se pueden cancelar; al borrar un grupo se borra también su enlace), corregir marcadores
  "por revisar", ver y borrar cualquier grupo. Los permisos dentro de un grupo (co-admin) se dan en
  Admin → Miembros y roles, no en el panel de súper admin.
  **Entrar a cualquier grupo sin ser miembro:** botón "Abrir" en la lista de grupos del panel de súper admin; se ve
  el aviso "Viendo como súper admin" y no sale en su tabla ni cuenta para su pozo (el servidor ya permitía todo;
  faltaba la puerta en la interfaz). No hay que hacerse co-admin de grupos ajenos: eso te vuelve participante.
  **Seguimiento (7/12/2026, solo súper admin; quizá después algo para co-admins):** arriba del panel, cifras
  (usuarios, con la app, en línea, usaron hoy/semana; `GET /api/super/resumen`) y botón "Seguimiento" por grupo
  (`#/super/g/{id}`, `GET /api/super/grupos/{id}/seguimiento`): por quiniela abierta quién ya llenó (Completa /
  Le faltan N / sin marcador estelar / Sin picks; solo cuenta, nunca dice cuáles) y "Copiar recordatorio para los
  que faltan"; por miembro "En línea" (actividad < 3 min) o "Visto hace X" y "App instalada". Se anota en
  `usuarios.ultimo_acceso_utc` (máx. 1 escritura/min) y `app_instalada_utc` (encabezado `X-QP-Modo: app` cuando
  la app se abre en modo standalone). La app manda un latido `POST /api/latido` cada minuto mientras está a la vista.
  "App instalada" cuenta desde el 7/12/2026 (quien ya la tenía aparece al abrirla desde el ícono).
- **Instalar en mi celular:** detecta Android / iPhone Safari / iPhone en otro navegador / computadora y
  muestra pasos con dibujitos; tarjeta en la Jornada que se puede posponer 7 días.
- **Barra de navegación flotante** tipo cápsula con efecto vidrio; la sección activa es una píldora lima.

## 3. Reglas clave (resumen)

- L/E/V, 1 punto por acierto, cuenta el **resultado a 90'** (prórroga y penales no).
- Desempate: marcador exacto del estelar → menor distancia de goles → comparten lugar.
- Pospuesto/suspendido/cancelado = **anulado para todos**.
- Roles: **súper admin** (único que corrige marcadores, porque los partidos son compartidos entre
  grupos, y único que autoriza crear grupos) · **dueño** (quien crea el grupo) · **co-admin** (lo nombra el
  dueño; no borra ni cambia roles) · **participante**. Un grupo nunca se queda sin dueño.

## 4. Arquitectura

```
robot/      Python puro (sin dependencias)
  proveedores/espn.py         fuente principal: JSON público de ESPN, gratis, sin llave (no oficial)
  proveedores/apifootball.py  respaldo opcional (plan gratis 100/día, variable API_FOOTBALL_KEY)
  explorador.py               cada 6 h: revisa las 13 ligas del catálogo, guarda partidos, marca activas
  main.py                     24/7: con partidos en juego consulta cada 60 s; si no, duerme hasta el siguiente
  puntuacion.py               reglas puras (puntos, desempate, bloqueo)
  db.py / schema.sql          SQLite (WAL); tabla de posiciones precalculada con posición anterior
  catalogo.py                 ligas: mex.1, mex.2, eng.1, esp.1, ita.1, ger.1, fra.1, usa.1,
                              uefa.champions, uefa.europa, concacaf.champions, conmebol.libertadores, fifa.world
app/        FastAPI: main.py (API + sirve la PWA), admin.py (comandos), seguridad.py (tokens)
web/        PWA sin frameworks: index.html, app.js (rutas #/...), estilos.css, sw.js, manifest, iconos
tests/      unittest (robot + API)
```

Endpoints principales: `/api/unirse`, `/api/yo`, `/api/grupos/...`, `/api/quinielas/{id}` (+ `/picks`,
`/desempate`, `/tabla`, `/partidos/{pid}`, `/pagos`, `/eventos` SSE), `/api/super/...`. Documentación
automática en `/api/docs`.

## 5. Infraestructura

Producción corre en un VPS con Docker (proyecto `quinipro`: web, robot y respaldo diario) detrás de un proxy
con HTTPS automático. El código se descarga de este repositorio por commit al arrancar los contenedores.
Los datos del servidor, credenciales y el procedimiento de despliegue están en el **documento privado de
contexto** (proyecto "Quiniela" de Claude y carpeta local del dueño), no en este repositorio.

### Local (Windows)
`iniciar.bat` (instala, arranca robot + app, abre localhost:8000) y `admin.bat super|codigo|enlace|demo`.
La base local va en `%LOCALAPPDATA%\QuiniPro\quiniela.db` (fuera de OneDrive a propósito).

## 6. Lecciones aprendidas (no repetir errores)

- ESPN responde **403 si el User-Agent contiene "Bot"** → se usa `quiniela/1.0`.
- El scoreboard de ESPN **no trae goles por tiempo**; para prórroga se consulta
  `/summary?event=ID` (`header.competitions[0].competitors[].linescores[].displayValue`).
  Si aun así no hay desglose, el partido queda "por revisar" para el súper admin.
- **2/12/2026: ESPN empezó a responder 403 al VPS** (desde otras redes sí responde; no era el User-Agent).
  `site.web.api.espn.com` (mismo API, otro servidor) sí responde: el robot prueba normal → IPv4 → alterno →
  alterno IPv4 y recuerda la ruta que funcionó (log "ESPN respondió por la ruta 'alterno'").
- **Menos consultas a ESPN (2/12/2026):** en vivo solo se vigilan partidos que están en alguna quiniela no
  cerrada; al reiniciar no se repite la exploración si se hizo hace < 6 h (se toma de
  `competiciones.actualizado_utc`); ligas sin partidos próximos se revisan una vez al día; pausa mínima de 0.5 s
  entre consultas (sin ráfagas). Sospecha: las ráfagas de ~150 consultas en cada redespliegue (≈20 en 4 días) y
  vigilar ligas que nadie jugaba provocaron el 403.
- ESPN agrupa los días en horario de EE. UU.: se consultan el día del partido y el anterior.
- SQLite con FastAPI: `check_same_thread=False` (la conexión se abre y usa en hilos distintos).
- SQLite dentro de OneDrive da errores de disco: usar `QUINIELA_DB` fuera de OneDrive.
- El Docker Manager de Hostinger **no construye imágenes** desde `build:`; por eso el compose usa una imagen
  base y baja el código al arrancar.
- Al copiar archivos a la laptop del dueño, verificar con md5 (una copia llegó vieja una vez).
- En Android la barra de scroll de la ventana no se oculta con CSS: el scroll vive en `body`
  (`html{overflow:hidden}`), y el JS usa `document.body.scrollTop`, no `window.scrollY`.
- El servidor manda `Cache-Control: no-cache` a html/css/js y el service worker pide con `cache:'no-cache'`,
  para que las actualizaciones lleguen al abrir la app.
- **2/12/2026, sesiones perdidas al instalar:** la gente abre la invitación desde WhatsApp (su navegador
  interno), se une ahí y luego instala; la app instalada no comparte esa sesión y pedía un enlace sin dónde
  ponerlo. Arreglo: código de acceso de 6 letras (ver "Código de acceso"). Ojo: en Android, con la app ya
  instalada, tocar otra vez el enlace lo abre **dentro de la app** (sin sesión), así que la persona no ve su
  código: **el código lo da el admin** desde Admin → Miembros → "Nuevo enlace de acceso". Los textos de la
  pantalla de código dicen "Pídele tu código al admin de tu grupo".
- Probar la UI con Playwright + Chrome en el contenedor; las fuentes y escudos externos no cargan ahí (normal).
- **Pitazo retrasado (5/12/2026):** ESPN marcó Man United–Coventry como `STATUS_DELAYED` (empezó 9:40 en vez de 9:00)
  y el robot lo trataba como pospuesto: "Anulado para todos" y dejaba de vigilarlo. Arreglo: un retraso sigue
  "programado"; pospuestos/suspendidos se vigilan hasta 5 h después de su hora por si se reanudan, y mientras
  tanto no cierran la jornada.
- **Copia vieja pisaba el en vivo (5/12/2026):** ya arrancado, el partido seguía en la app como "Delayed" sin
  marcador. El robot pide el mismo partido varias veces (hoy y por fecha) y la última copia, atrasada, pisaba a la
  buena. Ahora `espn.juntar()` se queda con la versión más avanzada (estado y goles) y al servidor alterno se le pide
  copia fresca (`&_=` cada 30 s) para no recibir lo guardado en caché.
- **Liga MX sin la final (7/12/2026):** terminó la semifinal, ESPN aún no publicaba la final, el robot marcó la
  liga inactiva y la dejó para dentro de 23 h. Ahora una liga que jugó en los últimos 7 días se revisa cada 6 h
  aunque esté inactiva (liguillas, finales, partidos publicados de último momento).

## 7. Diseño (sistema visual)

- Fondo `#0A0D12`, superficie `#12171F` / `#1A212B`, líneas `#232B36` / `#2A3340`.
- Texto `#F2F5F8`, secundario `#C9D2DC`, gris `#8B97A6`.
- Acento **lima `#D4FF3A`** (único acento), dorado estelar `#FFC53D`, naranja en vivo `#FF7A50`.
- Tipografía: Inter (texto), Space Grotesk (títulos y números), **Kanit 800 itálica solo para la marca**.
- Botones ≥ 44 px, sin emojis en la interfaz (íconos SVG de trazo), escudos de ESPN con siglas de respaldo.

## 8. Pendientes / ideas (en orden sugerido)

1. **Notificaciones push** ("cierra en 15 min", "caíste al 6°"); en iPhone requiere app instalada e iOS 16.4+.
2. **Chat de pique ("trash talk")** por grupo con avisos automáticos de cambios en la tabla. Idea que venía de
   una conversación previa con Gemini; se dejó para después.
3. Reglas opcionales por quiniela: comodín x2, marcador exacto (3/1), dobles estilo Progol.
4. **APK de Android** (Trusted Web Activity) con Android Studio; opcional, la PWA ya se instala.
5. Fútbol americano (ESPN tiene NFL con el mismo formato; en NFL casi no hay empates → solo L/V).
6. Logo definitivo (por ahora se usa el provisional QP en Kanit itálica).
7. **Pozo acumulado (propuesto 8/12/2026, pendiente):** switch al armar/editar; la app sugiere el pozo de la
   quiniela anterior y el admin lo corrige; se muestra desglosado en Jornada, Tabla e invitación.
