'use strict';
/* QuiniPro · PWA sin frameworks. Rutas con #/... y API en /api. */

const $app = document.getElementById('app');
const $nav = document.getElementById('nav');
const TZ = 'America/Mexico_City';
const S = { token: localStorage.getItem('qp_token'), ctx: {}, fuente: null, reloj: null };

// ------------------------------------------------------------------ utilidades

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ini = (n) => { const p = String(n || '?').trim().split(/\s+/); return ((p[0]?.[0] || '') + (p[1]?.[0] || p[0]?.[1] || '')).toUpperCase(); };
const fmt = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const cuando = (iso) => fmt.format(new Date(iso)).replace(/\./g, '').replace(',', '');
const fmtSeg = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const cuandoSeg = (iso) => fmtSeg.format(new Date(iso)).replace(',', '');
function faltan(iso) {
  const m = Math.round((new Date(iso) - Date.now()) / 60000);
  if (m <= 0) return 'ya';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} días`;
}
const resultado = (gl, gv) => (gl > gv ? 'L' : gv > gl ? 'V' : 'E');
const NOMBRE_PICK = { L: 'Local', E: 'Empate', V: 'Visita' };

let temporizadorAviso;
function aviso(msg) {
  const el = document.getElementById('aviso');
  el.textContent = msg; el.classList.add('ver');
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => el.classList.remove('ver'), 3200);
}

// ¿Abierta desde el ícono instalado? (seguimiento para el súper admin)
const enAppInstalada = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

async function api(ruta, { metodo = 'GET', datos } = {}) {
  const h = { Accept: 'application/json', 'X-QP-Modo': enAppInstalada() ? 'app' : 'web' };
  if (S.token) h.Authorization = 'Bearer ' + S.token;
  if (datos !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch('/api' + ruta, { method: metodo, headers: h, body: datos !== undefined ? JSON.stringify(datos) : undefined });
  let j = null;
  try { j = await r.json(); } catch (_) { /* sin cuerpo */ }
  if (!r.ok) {
    const e = new Error(j && typeof j.detail === 'string' ? j.detail : r.status === 422 ? 'Revisa los datos.' : 'Algo salió mal, intenta de nuevo.');
    e.status = r.status;
    throw e;
  }
  return j;
}

function guardarToken(t) { if (t) { S.token = t; localStorage.setItem('qp_token', t); } }

const pesos = (n) => '$' + Number(n).toLocaleString('es-MX');
// Línea de entrada y pozo (informativo; la app no maneja dinero)
function lineaPozo(pz, { corta = false } = {}) {
  if (!pz) return '';
  const total = pz.total != null ? `<span>Pozo <b style="color:var(--lima);font-family:'Space Grotesk',sans-serif;font-size:16px">${pesos(pz.total)}</b></span>` : '';
  const pag = pz.total != null && !corta ? `<small style="color:var(--gris)">${pz.pagados} de ${pz.participantes} ya pagaron · según pagos marcados</small>` : '';
  return `<div class="tarjeta" style="padding:12px 14px;gap:4px"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:14px;color:var(--suave)">
    <span>Entrada <b style="color:var(--texto)">${pesos(pz.cuota)}</b></span>${total}</div>${pag}</div>`;
}

async function copiar(texto, titulo, mensaje) {
  try {
    if (navigator.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) { await navigator.share({ title: titulo, text: mensaje || titulo, url: texto }); return; }
    await navigator.clipboard.writeText(mensaje ? `${mensaje}\n${texto}` : texto);
    aviso('Copiado. Pégalo en WhatsApp.');
  } catch (_) { aviso(texto); }
}

// Botones que piden un segundo toque para confirmar (sin ventanas emergentes).
function confirmado(btn) {
  if (btn.dataset.armado) return true;
  btn.dataset.armado = '1';
  const txt = btn.textContent;
  btn.textContent = 'Toca otra vez para confirmar';
  setTimeout(() => { delete btn.dataset.armado; btn.textContent = txt; }, 4000);
  return false;
}

// ------------------------------------------------------------------ instalación en el celular

let promptInstalar = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); promptInstalar = e; });
window.addEventListener('appinstalled', () => { promptInstalar = null; aviso('¡Listo! QuiniPro ya está en tu pantalla de inicio.'); });
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function plataforma() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|Instagram|WhatsApp|Line\//.test(ua) ? 'ios-otro' : 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'escritorio';
}
// En iPhone la app instalada no comparte sesión con Safari: el ícono se crea con tu acceso adentro
// (start_url = /#/entrar/<token>), así abre ya con tu cuenta sin pegar nada.
function iconoConAcceso() {
  if (!S.token || !plataforma().startsWith('ios') || instalada()) return;
  const url = `${location.origin}/#/entrar/${S.token}`;
  const m = { name: 'QuiniPro', short_name: 'QuiniPro', lang: 'es-MX', start_url: url, scope: location.origin + '/',
    display: 'standalone', background_color: '#0A0D12', theme_color: '#0A0D12',
    icons: [192, 512].map((n) => ({ src: `${location.origin}/iconos/icono-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })) };
  const link = document.querySelector('link[rel="manifest"]');
  if (link) link.href = URL.createObjectURL(new Blob([JSON.stringify(m)], { type: 'application/manifest+json' }));
}
// ---- Código de acceso (6 letras): pasa tu cuenta a la app instalada o la rescata
function formCodigo(titulo = '¿Ya te habías unido? Escribe tu código de acceso') {
  return `<form id="form-codigo" class="tarjeta" style="padding:16px;gap:10px" autocomplete="off">
    <label for="codigo-acceso" style="font-weight:600;font-size:15px">${titulo}</label>
    <div class="campo" style="flex-direction:row;gap:8px;margin:0"><input id="codigo-acceso" maxlength="8" placeholder="K7M4QX" autocapitalize="characters" spellcheck="false"
      style="flex:1;min-width:0;letter-spacing:.2em;text-transform:uppercase;font:600 20px 'Space Grotesk',sans-serif">
      <button class="boton" type="submit" style="width:auto;padding:0 20px">Entrar</button></div>
    <small style="color:var(--gris);line-height:1.5"><b style="color:var(--suave)">Pídele tu código al admin de tu grupo</b> (lo saca en Admin → Miembros). Son 6 letras y entras con tu misma cuenta y tus picks.</small></form>`;
}
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'form-codigo') return;
  e.preventDefault(); e.stopPropagation();
  const btn = e.target.querySelector('button'); btn.disabled = true;
  try {
    const r = await api('/acceso/canjear', { metodo: 'POST', datos: { codigo: document.getElementById('codigo-acceso').value } });
    guardarToken(r.token); S.yo = null;
    localStorage.removeItem('qp_invitacion');
    iconoConAcceso();
    aviso(`¡Listo, ${r.nombre}! Ya estás dentro.`);
    location.replace('#/'); navegar();
  } catch (err) { aviso(err.message); btn.disabled = false; }
}, true);
const enAppAjena = () => /WhatsApp|FBAN|FBAV|Instagram|Line\/|; wv\)/i.test(navigator.userAgent);
function tarjetaCodigo(c, { abrirChrome = false } = {}) {
  const chrome = abrirChrome && /Android/i.test(navigator.userAgent) && enAppAjena()
    ? `<a class="boton sec" href="intent://${location.host}/?c=${c.codigo}#Intent;scheme=https;package=com.android.chrome;end">${IC.flecha}Abrir en Chrome</a>
       <small style="color:var(--gris)">Estás dentro de WhatsApp u otra app. Ábrela en Chrome para instalarla; entras sin escribir nada.</small>` : '';
  return `<section class="tarjeta" style="padding:16px;gap:10px;border-color:var(--lima-borde)">
    <span style="font-size:13px;color:var(--suave)">Tu código para la app</span>
    <b style="font:700 32px 'Space Grotesk',sans-serif;letter-spacing:.18em;color:var(--lima)">${c.codigo}</b>
    <small style="color:var(--suave);line-height:1.5">Guárdalo: al abrir la app instalada por primera vez te lo va a pedir. Vale 24 horas y sirve una vez.</small>
    <button class="boton sec" type="button" data-copiar-codigo="${c.codigo}">Copiar código</button>${chrome}</section>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copiar-codigo]');
  if (!b) return;
  e.stopPropagation();
  try { await navigator.clipboard.writeText(b.dataset.copiarCodigo); aviso('Código copiado.'); } catch { aviso('Anótalo: ' + b.dataset.copiarCodigo); }
}, true);

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-aviso-ok]');
  if (!b || !S.q) return;
  e.stopPropagation();
  localStorage.setItem('qp_aviso_' + S.q.id, b.dataset.avisoOk);
  b.closest('section').remove();
}, true);

function avisoInstalarVisible() {
  if (instalada() || plataforma() === 'escritorio') return false;
  const hasta = +localStorage.getItem('qp_instalar_despues') || 0;
  return Date.now() > hasta;
}

// Dibujito de un celular con el lugar donde hay que tocar resaltado.
function celular(zona, icono) {
  const pos = { abajo: [60, 196], arribaDer: [94, 30], lista: [60, 118] }[zona];
  return `<svg width="92" height="168" viewBox="0 0 120 220" aria-hidden="true" style="flex:none">
    <rect x="4" y="4" width="112" height="212" rx="18" fill="#12171F" stroke="#2A3340" stroke-width="2"/>
    <rect x="16" y="44" width="88" height="10" rx="5" fill="#1A212B"/><rect x="16" y="62" width="64" height="8" rx="4" fill="#1A212B"/>
    <rect x="16" y="80" width="88" height="22" rx="6" fill="#1A212B"/>
    ${zona === 'lista' ? '<rect x="12" y="104" width="96" height="28" rx="8" fill="#16200C" stroke="#D4FF3A" stroke-width="2"/>' : '<rect x="16" y="108" width="88" height="22" rx="6" fill="#1A212B"/>'}
    <rect x="16" y="136" width="88" height="22" rx="6" fill="#1A212B"/>
    ${zona === 'abajo' ? '<rect x="4" y="180" width="112" height="32" fill="#0E1218"/>' : ''}
    <circle cx="${pos[0]}" cy="${pos[1]}" r="17" fill="#D4FF3A" opacity=".18"/><circle cx="${pos[0]}" cy="${pos[1]}" r="12" fill="#D4FF3A"/>
    <g transform="translate(${pos[0] - 8} ${pos[1] - 8})" fill="none" stroke="#0A0D12" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${icono}</g></svg>`;
}
const GLIFO = {
  compartir: '<path d="M8 1v10M4.5 4.5 8 1l3.5 3.5M3 8v6h10V8"/>',
  agregar: '<rect x="1.5" y="1.5" width="13" height="13" rx="3"/><path d="M8 5v6M5 8h6"/>',
  ok: '<path d="M3 8.5 6.5 12 13 4.5"/>',
  menu: '<circle cx="8" cy="3" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="8" cy="13" r="1.2"/>',
  bajar: '<path d="M8 1v9M4.5 6.5 8 10l3.5-3.5M2 14h12"/>',
};
function pasos(lista) {
  return lista.map(([zona, glifo, titulo, texto], i) => `<section class="tarjeta" style="flex-direction:row;align-items:center;gap:16px">
    ${celular(zona, GLIFO[glifo])}
    <div style="display:flex;flex-direction:column;gap:6px"><span style="font:700 13px 'Space Grotesk',sans-serif;color:var(--lima)">PASO ${i + 1}</span>
      <b style="font-size:16px;line-height:1.3">${titulo}</b><span style="font-size:13px;color:var(--gris);line-height:1.45">${texto}</span></div></section>`).join('');
}

// ------------------------------------------------------------------ íconos

const IC = {
  inicio: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  jornada: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  tabla: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 20V10M12 20V4M18 20v-7"/></svg>',
  admin: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
  perfil: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  reloj: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFC53D" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/></svg>',
  candado: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8B97A6" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  estrella: '<svg width="14" height="14" viewBox="0 0 24 24" fill="#FFC53D" aria-hidden="true"><path d="M12 2l3 6.5 7 .9-5.2 4.8 1.4 7L12 17.8 5.8 21.2l1.4-7L2 9.4l7-.9z"/></svg>',
  estrellaBtn: '<svg width="22" height="22" viewBox="0 0 24 24" stroke-width="2" aria-hidden="true"><path d="M12 2l3 6.5 7 .9-5.2 4.8 1.4 7L12 17.8 5.8 21.2l1.4-7L2 9.4l7-.9z"/></svg>',
  atras: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  estrellaMini: '<svg width="11" height="11" viewBox="0 0 24 24" fill="#FFC53D" aria-label="desempate" style="vertical-align:-1px"><path d="M12 2l3 6.5 7 .9-5.2 4.8 1.4 7L12 17.8 5.8 21.2l1.4-7L2 9.4l7-.9z"/></svg>',
  lupa: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8B97A6" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M16 16l4 4"/></svg>',
  enlace: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>',
  mas: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  flecha: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
};

// ------------------------------------------------------------------ armazón

function pintar(html, { nav = true, mantener = false } = {}) {
  const y = document.body.scrollTop;
  $app.innerHTML = html;
  $app.classList.toggle('sin-nav', !nav);
  $app.onclick = null; $app.oninput = null; $app.onchange = null; $app.onsubmit = null;
  $nav.hidden = !nav;
  if (nav) pintarNav();
  document.body.scrollTop = mantener ? y : 0;  // al refrescar la misma pantalla no se pierde el lugar
}

function pintarNav() {
  const c = S.ctx, h = location.hash;
  const items = [['#/grupos', 'Inicio', IC.inicio, h === '#/grupos']];
  if (c.qid) {
    items.push([`#/q/${c.qid}`, 'Jornada', IC.jornada, h === `#/q/${c.qid}` || h.startsWith(`#/q/${c.qid}/p/`)]);
    items.push([`#/q/${c.qid}/tabla`, 'Tabla', IC.tabla, h.startsWith(`#/q/${c.qid}/tabla`)]);
  }
  if (c.gid && c.admin) items.push([`#/g/${c.gid}/admin`, 'Admin', IC.admin, h.startsWith(`#/g/${c.gid}/`)]);
  items.push(['#/perfil', 'Perfil', IC.perfil, h === '#/perfil' || h.startsWith('#/super')]);
  document.getElementById('nav-in').innerHTML = items.map(([href, t, ic, act]) =>
    `<a href="${href}" aria-label="${t}"${act ? ' aria-current="page"' : ''}>${ic}<span>${t}</span></a>`).join('');
}

function cabecera(titulo, sub, { grupo, avatar = true, extra = '' } = {}) {
  return `<header class="cab"><div>
    <div class="marca"><b class="qp">QuiniPro</b>${grupo ? ' · ' + esc(grupo) : ''}</div>
    <h1>${esc(titulo)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
    ${extra}${avatar && S.yo ? `<a class="avatar" href="#/perfil" aria-label="Tu perfil">${esc(ini(S.yo.nombre))}</a>` : ''}</header>`;
}

const escudo = (logo, abrev, nombre, grande) =>
  `<span class="escudo${grande ? ' g' : ''}">${logo
    ? `<img src="${esc(logo)}" alt="" loading="lazy" data-a="${esc(abrev || ini(nombre))}" onerror="this.replaceWith(document.createTextNode(this.dataset.a))">`
    : esc(abrev || ini(nombre))}</span>`;

function cerrarFuente() { if (S.fuente) { S.fuente.close(); S.fuente = null; } clearInterval(S.reloj); }

function enVivo(qid, alCambiar) {
  if (!('EventSource' in window) || !S.token) return;
  S.fuente = new EventSource(`/api/quinielas/${qid}/eventos?token=${encodeURIComponent(S.token)}`);
  S.fuente.addEventListener('actualizacion', () => alCambiar());
}

async function asegurarYo() {
  if (!S.yo && S.token) S.yo = (await api('/yo')).usuario;
  return S.yo;
}

// ------------------------------------------------------------------ rutas

const RUTAS = [
  [/^#\/entrar\/([\w-]+)$/, (t) => { guardarToken(t); S.yo = null; location.replace('#/'); }],
  [/^#\/unirse\/([A-Za-z0-9]+)$/, vistaUnirse],
  [/^#\/crear\/([A-Za-z0-9]+)$/, vistaCrear],
  [/^#\/q\/(\d+)$/, vistaJornada],
  [/^#\/q\/(\d+)\/tabla$/, vistaTabla],
  [/^#\/q\/(\d+)\/tabla\/u\/(\d+)$/, vistaPersona],
  [/^#\/q\/(\d+)\/p\/(\d+)$/, vistaPartido],
  [/^#\/g\/(\d+)\/admin(?:\/(\d+))?$/, vistaAdmin],
  [/^#\/g\/(\d+)\/nueva$/, vistaNueva],
  [/^#\/g\/(\d+)\/editar\/(\d+)$/, vistaEditar],
  [/^#\/g\/(\d+)\/miembros$/, vistaMiembros],
  [/^#\/super$/, vistaSuper],
  [/^#\/super\/g\/(\d+)$/, vistaSeguimiento],
  [/^#\/perfil$/, vistaPerfil],
  [/^#\/grupos$/, () => vistaInicio(true)],
  [/^#\/instalar$/, vistaInstalar],
  [/^(#\/?)?$/, () => vistaInicio(false)],
];

async function navegar() {
  cerrarFuente();
  const h = location.hash || '#/';
  for (const [re, fn] of RUTAS) {
    const m = h.match(re);
    if (!m) continue;
    try { await fn(...m.slice(1)); } catch (e) { vistaError(e); }
    return;
  }
  location.replace('#/');
}
window.addEventListener('hashchange', navegar);

function vistaError(e) {
  if (e.status === 401) {
    localStorage.removeItem('qp_token'); S.token = null; S.yo = null;
    return pintar(`<div class="cuerpo" style="padding-top:80px;gap:20px"><h2 style="margin:0">Necesitas entrar de nuevo</h2>
      <p style="color:var(--suave);margin:0;line-height:1.6">Pídele tu código de acceso al admin de tu grupo y escríbelo aquí. Entras con tu misma cuenta y tus picks.</p>${formCodigo('Escribe tu código de acceso')}</div>`, { nav: false });
  }
  pintar(`<div class="vacio"><h2>Ups</h2><p>${esc(e.message)}</p><p><a href="#/">Volver al inicio</a></p></div>`, { nav: !!S.token });
}

// ------------------------------------------------------------------ inicio y entrada

async function vistaInicio(siempreLista) {
  if (!S.token) {
    const pendiente = localStorage.getItem('qp_invitacion');
    if (pendiente) return location.replace('#/unirse/' + pendiente);
    return pintar(`<div class="cuerpo" style="padding-top:80px;gap:24px">
      <span class="avatar" style="width:64px;height:64px;border-radius:20px;background:var(--lima);color:var(--fondo);font:italic 800 28px Kanit,sans-serif" aria-hidden="true">QP</span>
      <h1 style="margin:0;font:700 34px/1.1 'Space Grotesk',sans-serif">Bienvenido a <span class="qp">QuiniPro</span></h1>
      <p style="color:var(--suave);line-height:1.6;margin:0">Para unirte necesitas el enlace de invitación de tu grupo. Pídeselo a quien organiza la quiniela.</p>
      ${formCodigo()}</div>`, { nav: false });
  }
  const yo = await api('/yo');
  S.yo = yo.usuario;
  const activas = yo.grupos.flatMap((g) => g.quinielas.filter((q) => q.estado !== 'cerrada'));
  // Al abrir la app: si solo hay una quiniela activa, directo a ella. Desde "Inicio" siempre la lista.
  if (!siempreLista && activas.length === 1) return location.replace(`#/q/${activas[0].id}`);
  S.ctx = {};
  const ROL = { participante: 'Participante', dueno: 'Dueño', coadmin: 'Co-admin' };
  const ESTADO = { abierta: ['Abierta', 'var(--suave)'], en_juego: ['En juego', 'var(--vivo)'], cerrada: ['Terminada', 'var(--gris)'] };
  const tarjetaQ = (q) => {
    const falta = q.participa && q.estado !== 'cerrada' && q.mis_picks < q.partidos;
    return `<a href="#/q/${q.id}" style="display:flex;align-items:center;gap:12px;min-height:56px;padding:10px 12px;border-radius:14px;background:var(--sup2);color:var(--texto)">
      <span style="flex:1;display:flex;flex-direction:column;gap:2px;min-width:0"><b style="font-size:15px">${esc(q.nombre)}</b>
        <small style="font-size:12px;color:${falta ? 'var(--oro)' : 'var(--gris)'}">${!q.participa && q.estado !== 'cerrada' ? '¡Nos vemos en la siguiente!' : q.estado === 'cerrada' ? 'Ver resultados' : falta ? `Te faltan ${q.partidos - q.mis_picks} de ${q.partidos} picks` : `Completa · ${q.partidos} partidos`}</small></span>
      <span style="font-size:12px;font-weight:600;color:${ESTADO[q.estado][1]}">${ESTADO[q.estado][0]}</span>${IC.flecha}</a>`;
  };
  pintar(cabecera('Tus quinielas', yo.grupos.length > 1 ? `${yo.grupos.length} grupos` : null) + `<div class="cuerpo">
    ${yo.grupos.length ? yo.grupos.map((g) => `<section class="tarjeta">
        <div class="fila-meta"><b style="font:700 18px 'Space Grotesk',sans-serif;color:var(--texto)">${esc(g.nombre)}</b><span>${ROL[g.rol]}</span></div>
        ${g.quinielas.length ? g.quinielas.map(tarjetaQ).join('') : '<span style="font-size:13px;color:var(--gris)">Todavía sin quiniela</span>'}
        ${g.rol !== 'participante' ? `<a href="#/g/${g.id}/admin" style="font-size:13px;font-weight:600;min-height:36px;display:flex;align-items:center">Administrar grupo</a>` : ''}
      </section>`).join('')
      : `<div class="vacio">Aún no estás en ningún grupo. Abre el enlace de invitación que te compartieron.</div>`}
    ${yo.usuario.es_superadmin ? `<a class="boton sec" href="#/super">Panel QuiniPro (súper admin)</a>` : ''}</div>`);
}

async function vistaUnirse(codigo) {
  const inv = await api('/invitacion/' + codigo).catch((e) => { localStorage.removeItem('qp_invitacion'); throw e; });
  if (S.token) await asegurarYo().catch(() => null);
  if (!S.token) localStorage.setItem('qp_invitacion', codigo);
  const miCodigo = S.yo && !instalada() ? await api('/acceso/codigo', { metodo: 'POST' }).catch(() => null) : null;
  pintar(`<div class="cuerpo" style="padding-top:calc(56px + env(safe-area-inset-top));gap:28px;min-height:90vh">
    <div style="display:flex;align-items:center;gap:12px">
      <span class="avatar" style="width:56px;height:56px;border-radius:18px;background:var(--lima);color:var(--fondo);font:italic 800 26px Kanit,sans-serif" aria-hidden="true">QP</span>
      <span class="qp" style="font-size:30px;color:var(--texto)">QuiniPro</span></div>
    <div style="display:flex;flex-direction:column;gap:10px">
      <span style="font-size:14px;color:var(--gris)">Te invitaron a</span>
      <h1 style="margin:0;font:700 36px/1.05 'Space Grotesk',sans-serif;letter-spacing:-.02em">${esc(inv.grupo)}</h1>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><span class="chip">${inv.participantes} participantes</span></div></div>
    ${(inv.quinielas || []).length ? `<div style="display:flex;flex-direction:column;gap:8px">${inv.quinielas.map((q) => `<div class="tarjeta" style="padding:12px 14px;gap:6px">
        <div style="display:flex;justify-content:space-between;gap:12px"><b style="font-size:15px">${esc(q.nombre)}</b><span style="font-size:13px;color:var(--gris);white-space:nowrap">${q.partidos} partidos</span></div>
        ${q.arrancada ? '<span style="font-size:13px;color:var(--suave)">Esta jornada ya arrancó. Entras a partir de la próxima.</span>' : ''}
        ${q.pozo ? `<div style="display:flex;justify-content:space-between;gap:12px;font-size:14px;color:var(--suave)"><span>Entrada <b style="color:var(--texto)">${pesos(q.pozo.cuota)}</b></span>
          ${q.pozo.total != null ? `<span>Pozo actual <b style="color:var(--lima);font-family:'Space Grotesk',sans-serif">${pesos(q.pozo.total)}</b></span>` : ''}</div>` : ''}</div>`).join('')}</div>` : ''}
    <form id="f" style="display:flex;flex-direction:column;gap:16px">
      ${S.yo ? `<p style="margin:0;color:var(--suave)">Entrarás como <b>${esc(S.yo.nombre)}</b>.</p>` : `<div class="campo">
        <label for="nombre">Tu nombre</label>
        <input id="nombre" name="nombre" autocomplete="name" placeholder="Nombre y apellido" required minlength="2" maxlength="40">
        <small>Así aparecerás en la tabla. Sin contraseñas: te reconocemos en este teléfono.</small></div>`}
      <button class="boton" type="submit">Entrar a la quiniela ${IC.flecha}</button></form>
    ${miCodigo ? `<div style="display:flex;flex-direction:column;gap:8px"><span style="font-size:14px;color:var(--suave)">¿Instalaste la app y te pide entrar? Escribe este código en la app:</span>${tarjetaCodigo(miCodigo, { abrirChrome: true })}</div>` : ''}
    ${S.yo ? '' : `<div id="zona-codigo">${formCodigo()}</div>`}</div>`, { nav: false });
  $app.onsubmit = async (e) => {
    e.preventDefault();
    if (e.target.id !== 'f') return;
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      const r = await api('/unirse', { metodo: 'POST', datos: { codigo, nombre: e.target.nombre?.value } });
      guardarToken(r.token); S.yo = null;
      localStorage.removeItem('qp_invitacion');
      iconoConAcceso();
      location.hash = '#/';
    } catch (err) {
      aviso(err.message); btn.disabled = false;
      if (err.status === 409 || err.status === 422) {
        const z = document.getElementById('codigo-acceso');
        if (z) { if (err.status === 422) z.value = (e.target.nombre?.value || '').trim().toUpperCase(); z.scrollIntoView({ block: 'center' }); z.focus(); }
      }
    }
  };
}

async function vistaCrear(codigo) {
  if (S.token) await asegurarYo().catch(() => null);
  pintar(cabecera('Crea tu grupo', 'Quedarás como dueño: podrás armar quinielas e invitar gente.', { avatar: false }) + `
    <form id="f" class="cuerpo">
      <div class="campo"><label for="g">Nombre del grupo</label><input id="g" name="grupo" required minlength="2" maxlength="40" placeholder="Ej. Los de la oficina"></div>
      ${S.yo ? '' : `<div class="campo"><label for="n">Tu nombre</label><input id="n" name="nombre" autocomplete="name" required minlength="2" maxlength="40" placeholder="Nombre y apellido"></div>`}
      <button class="boton" type="submit">Crear grupo</button></form>`, { nav: false });
  $app.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/grupos', { metodo: 'POST', datos: { codigo, nombre: e.target.grupo.value, tu_nombre: e.target.nombre?.value } });
      guardarToken(r.token); S.yo = null;
      location.hash = `#/g/${r.id}/admin`;
    } catch (err) { aviso(err.message); }
  };
}

// ------------------------------------------------------------------ jornada (llenar picks)

async function vistaJornada(qid) {
  await asegurarYo();
  S.q = await api('/quinielas/' + qid);
  S.ctx = { qid: +qid, gid: S.q.grupo.id, admin: S.q.es_admin };
  pintarJornada(true);
  $app.onclick = clickJornada;
  enVivo(qid, async () => { S.q = await api('/quinielas/' + qid); pintarJornada(); });
  // Revisa cada 30 s si algún partido llegó a su pitazo, para bloquearlo en pantalla.
  S.reloj = setInterval(async () => {
    if (S.q.partidos.some((p) => p.editable && new Date(p.inicio_utc) <= new Date())) S.q = await api('/quinielas/' + qid);
    pintarJornada();
  }, 30000);
}

function metaPartido(p) {
  if (p.anulado) return `<span>Anulado</span>`;
  if (p.estado === 'en_juego') return `<span class="envivo">EN VIVO ${esc(p.minuto || '')}</span>`;
  if (p.estado === 'final') return `<span>Final</span>`;
  return `<span>${cuando(p.inicio_utc)}</span>`;
}

function estadoPick(p, qid) {
  const tu = p.mi_pick ? `Tu pick: <b>${NOMBRE_PICK[p.mi_pick]}</b>` : S.q && S.q.participa === false ? 'No juegas esta jornada' : 'No pusiste pick';
  if (p.anulado) return `<div class="cerrado">${IC.candado}<span>Anulado para todos</span><span></span></div>`;
  let txt = '', bien = false;
  if (p.goles_local_90 != null && p.mi_pick && (p.estado === 'en_juego' || p.estado === 'final')) {
    bien = resultado(p.goles_local_90, p.goles_visitante_90) === p.mi_pick;
    txt = p.estado === 'final' ? (bien ? ' · acertaste' : ' · fallaste') : (bien ? ' · vas acertando' : ' · vas fallando');
  }
  return `<a class="cerrado${bien ? ' bien' : ''}" href="#/q/${qid}/p/${p.id}"><span style="display:flex;align-items:center;gap:8px">${IC.candado}${tu}${txt}</span><span class="ver">Ver picks</span></a>`;
}

function botonesLEV(p) {
  return `<div class="lev" role="group" aria-label="Tu pick para ${esc(p.local)} vs ${esc(p.visitante)}">
    ${['L', 'E', 'V'].map((v) => `<button type="button" data-pick="${v}" data-pid="${p.id}" aria-pressed="${p.mi_pick === v}">${NOMBRE_PICK[v]}</button>`).join('')}</div>`;
}

function pintarJornada(arriba) {
  const q = S.q;
  const arranco = q.partidos.some((p) => p.estado !== 'programado' || new Date(p.inicio_utc) <= new Date());
  const fueraMsg = q.participa === false && q.estado !== 'cerrada' ? `<section class="aviso verde" style="flex-direction:column;align-items:flex-start;gap:4px">
      <b>${arranco ? 'Esta jornada ya arrancó, ¡nos vemos en la siguiente!' : 'No juegas esta jornada, ¡nos vemos en la siguiente!'}</b>
      <span style="font-size:13px;color:var(--suave)">Puedes ver los partidos y la tabla mientras tanto.</span></section>` : '';
  const ligas = [...new Set(q.partidos.map((p) => p.competicion_nombre))].join(' · ');
  const est = q.partidos.find((p) => p.es_estelar);
  const resto = q.partidos.filter((p) => !p.es_estelar);
  const sig = q.partidos.filter((p) => p.editable).sort((a, b) => a.inicio_utc.localeCompare(b.inicio_utc))[0];
  const llenos = q.partidos.filter((p) => p.mi_pick).length;
  const pct = Math.round((llenos / Math.max(1, q.partidos.length)) * 100);
  const d = q.mi_desempate || { goles_local: 0, goles_visitante: 0 };
  const completa = q.estado !== 'cerrada' && llenos === q.partidos.length && q.partidos.some((p) => p.editable)
    ? `<section class="aviso verde" style="border-color:var(--lima-borde);background:var(--lima-osc);flex-wrap:wrap">
        <div style="display:flex;flex-direction:column;gap:2px;flex:1;min-width:180px"><b style="color:var(--lima)">¡Quiniela completa!</b>
          <span style="color:#B5C98A">Ya quedó guardada. Puedes salir; si cambias de opinión, edítala antes del pitazo.</span></div>
        <a class="boton sec" href="#/q/${q.id}/tabla" style="width:auto;min-height:40px">Ver tabla</a></section>` : '';

  let banner = '';
  if (q.participa === false && q.rol === 'superadmin') banner = avisoSuper();
  else if (q.participa === false) banner = fueraMsg;
  else if (q.estado === 'cerrada') banner = `<a class="aviso verde" href="#/q/${q.id}/tabla"><b>Quiniela terminada</b><span style="margin-left:auto;color:var(--lima)">Ver tabla</span></a>`;
  else if (sig) banner = `<div class="aviso">${IC.reloj}<div style="display:flex;flex-direction:column;gap:2px"><b>${esc(sig.local)} vs ${esc(sig.visitante)} cierra en ${faltan(sig.inicio_utc)}</b><span>Cada partido se bloquea a su pitazo inicial</span></div></div>`;

  const estelarHTML = est ? `<section class="tarjeta estelar" aria-label="Partido estelar">
      <div class="fila-meta"><span class="etiqueta-oro">${IC.estrella} PARTIDO ESTELAR · DESEMPATE</span>${metaPartido(est)}</div>
      <div class="estelar-eqs">
        <div class="lado">${escudo(est.local_logo, est.local_abrev, est.local, true)}<span class="nom">${esc(est.local)}</span>
          ${q.desempate_editable ? `<div class="stepper"><button type="button" data-gol="l-" aria-label="Menos goles ${esc(est.local)}">−</button><span class="n">${d.goles_local}</span><button type="button" data-gol="l+" aria-label="Más goles ${esc(est.local)}">+</button></div>` : `<span class="n" style="font:700 28px 'Space Grotesk',sans-serif">${est.goles_local ?? '–'}</span>`}</div>
        <span class="vs">${q.desempate_editable ? 'vs' : '–'}</span>
        <div class="lado">${escudo(est.visitante_logo, est.visitante_abrev, est.visitante, true)}<span class="nom">${esc(est.visitante)}</span>
          ${q.desempate_editable ? `<div class="stepper"><button type="button" data-gol="v-" aria-label="Menos goles ${esc(est.visitante)}">−</button><span class="n">${d.goles_visitante}</span><button type="button" data-gol="v+" aria-label="Más goles ${esc(est.visitante)}">+</button></div>` : `<span class="n" style="font:700 28px 'Space Grotesk',sans-serif">${est.goles_visitante ?? '–'}</span>`}</div>
      </div>
      ${est.editable ? botonesLEV(est) : estadoPick(est, q.id)}
      <p class="nota">${q.participa === false ? 'Partido de desempate de esta jornada' : q.desempate_editable ? 'Si empatas en puntos, gana quien atine este marcador' : q.mi_desempate ? `Tu marcador: ${q.mi_desempate.goles_local} - ${q.mi_desempate.goles_visitante}` : 'No pusiste marcador de desempate'}</p>
    </section>` : '';

  const tarjetas = resto.map((p) => `<article class="tarjeta">
      <div class="fila-meta"><span>${esc(p.competicion_nombre)}</span>${metaPartido(p)}</div>
      <div class="equipos">
        <div class="eq">${escudo(p.local_logo, p.local_abrev, p.local)}<span class="nom">${esc(p.local)}</span></div>
        <span class="centro${p.goles_local != null ? ' marcador' : ''}">${p.goles_local != null ? `${p.goles_local} - ${p.goles_visitante}` : 'vs'}</span>
        <div class="eq der"><span class="nom">${esc(p.visitante)}</span>${escudo(p.visitante_logo, p.visitante_abrev, p.visitante)}</div>
      </div>
      ${p.editable ? botonesLEV(p) : estadoPick(p, q.id)}</article>`).join('');

  const instalar = avisoInstalarVisible() ? `<section class="tarjeta" style="border-color:var(--lima-borde);background:var(--lima-osc)">
      <div style="display:flex;align-items:center;gap:12px">
        <span class="avatar" style="width:44px;height:44px;border-radius:14px;background:var(--lima);color:var(--fondo);font:italic 800 18px Kanit,sans-serif" aria-hidden="true">QP</span>
        <div style="display:flex;flex-direction:column;gap:2px"><b style="font-size:15px">Instala QuiniPro en tu celular</b>
          <span style="font-size:12px;color:#B5C98A">Ábrela como app, sin buscar el enlace cada vez.</span></div></div>
      <div class="botones"><a class="boton" href="#/instalar" style="min-height:44px">Cómo instalar</a>
        <button class="boton sec" type="button" data-acc="instalar-despues" style="min-height:44px">Ahora no</button></div></section>` : '';

  pintar(cabecera(q.nombre, esc(ligas), { grupo: q.grupo.nombre }) + `<div class="cuerpo">
    ${q.aviso && localStorage.getItem('qp_aviso_' + q.id) !== q.aviso_utc ? `<section class="aviso verde" style="flex-direction:column;align-items:flex-start;gap:8px">
      <span style="font-size:13px;line-height:1.5"><b>El admin cambió esta quiniela:</b> ${esc(q.aviso)}.</span>
      <button class="boton sec" type="button" data-aviso-ok="${esc(q.aviso_utc)}" style="width:auto;min-height:40px;font-size:13px;padding:0 16px">Entendido</button></section>` : ''}
    ${instalar}${banner}${lineaPozo(q.pozo)}
    ${q.participa === false ? '' : `<div class="progreso"><div class="t"><span style="color:var(--gris)">Tu quiniela</span><b>${llenos} de ${q.partidos.length} llenos</b></div>
      <div class="barra"><div style="width:${pct}%"></div></div></div>`}
    ${completa}${estelarHTML}${tarjetas}
    <a class="boton" href="#/grupos" style="margin-top:6px">${q.participa === false ? 'Volver' : llenos === q.partidos.length || q.estado === 'cerrada' ? 'Listo' : 'Listo por ahora'}</a>
    <p class="nota">Tus picks se guardan solos al tocarlos. Puedes cambiarlos hasta el pitazo de cada partido.</p></div>`, { mantener: !arriba });
  $app.onclick = clickJornada;
}

let tDesempate;
async function clickJornada(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const q = S.q;
  if (b.dataset.acc === 'instalar-despues') {
    localStorage.setItem('qp_instalar_despues', Date.now() + 7 * 864e5);
    return pintarJornada();
  }
  if (b.dataset.pick) {
    const p = q.partidos.find((x) => x.id === +b.dataset.pid);
    if (!p || !p.editable) return;
    if (p.mi_pick === b.dataset.pick) return;  // tocar el pick que ya tienes no lo quita (evita borrarlo sin querer)
    const nuevo = b.dataset.pick;
    const antes = p.mi_pick;
    p.mi_pick = nuevo; pintarJornada();
    try { await api(`/quinielas/${q.id}/picks`, { metodo: 'PUT', datos: { partido_id: p.id, pick: nuevo } }); }
    catch (err) { p.mi_pick = antes; aviso(err.message); S.q = await api('/quinielas/' + q.id); pintarJornada(); }
  } else if (b.dataset.gol) {
    const d = q.mi_desempate || (q.mi_desempate = { goles_local: 0, goles_visitante: 0 });
    const k = b.dataset.gol[0] === 'l' ? 'goles_local' : 'goles_visitante';
    d[k] = Math.max(0, Math.min(20, d[k] + (b.dataset.gol[1] === '+' ? 1 : -1)));
    pintarJornada();
    clearTimeout(tDesempate);
    tDesempate = setTimeout(async () => {
      try { await api(`/quinielas/${q.id}/desempate`, { metodo: 'PUT', datos: d }); }
      catch (err) { aviso(err.message); S.q = await api('/quinielas/' + q.id); pintarJornada(); }
    }, 500);
  }
}

// ------------------------------------------------------------------ tabla

async function contextoQuiniela(qid) {
  if (S.ctx.qid !== +qid) {
    const q = await api('/quinielas/' + qid);
    S.ctx = { qid: +qid, gid: q.grupo.id, admin: q.es_admin, grupo: q.grupo.nombre };
  } else if (!S.ctx.grupo && S.q) S.ctx.grupo = S.q.grupo.nombre;
}

// Búsqueda sin acentos ni mayúsculas: "ramirez" encuentra a "Ramírez".
const plano = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function filaPos(f, qid, { podio = false } = {}) {
  const ant = f.posicion_anterior, d = ant ? ant - f.posicion : 0;
  const mov = d > 0 ? `<span class="m sube" aria-label="Subió ${d}">▲${d}</span>` : d < 0 ? `<span class="m baja" aria-label="Bajó ${-d}">▼${-d}</span>` : `<span class="m igual" aria-label="Sin cambio">–</span>`;
  const partes = [];
  if (f.maximo != null && f.maximo > f.puntos) partes.push(`Hasta ${f.maximo} pts`);
  if (f.exacto_estelar) partes.push(`${IC.estrellaMini} exacto`);
  else if (f.distancia != null) partes.push(`${IC.estrellaMini} a ${f.distancia} gol${f.distancia === 1 ? '' : 'es'}`);
  const vivo = f.en_vivo ? `<span class="vivo-mas" aria-label="${f.en_vivo} en vivo">+${f.en_vivo} en vivo</span>` : '';
  return `<li class="pos-fila${f.es_yo ? ' yo' : ''}${podio ? ' de-podio' : ''}" data-nombre="${esc(plano(f.nombre))}"${podio ? ' hidden' : ''}>
    <a class="pos-ir" href="#/q/${qid}/tabla/u/${f.usuario_id}" aria-label="Ver picks de ${esc(f.nombre)}">
    <span class="p">${f.posicion}°</span>${mov}<span class="avatar ch">${esc(ini(f.nombre))}</span>
    <span class="n"><b>${f.es_yo ? 'Tú' : esc(f.nombre)}</b>${partes.length ? `<small>${partes.join(' · ')}</small>` : ''}</span>
    <span class="pt">${f.puntos}<small>${f.puntos === 1 ? 'pt' : 'pts'}</small>${vivo}</span></a></li>`;
}

async function vistaTabla(qid) {
  await asegurarYo();
  await contextoQuiniela(qid);
  let busca = '';
  const filtrar = () => {
    const v = plano(busca), $l = document.getElementById('lista');
    if (!$l) return;
    const pod = document.getElementById('podio'), $x = document.getElementById('b-x'), $nada = document.getElementById('nadie');
    if (pod) pod.hidden = !!v;
    let n = 0;
    $l.querySelectorAll('li').forEach((li) => {
      const ver = v ? li.dataset.nombre.includes(v) : !li.classList.contains('de-podio');
      li.hidden = !ver; if (ver) n++;
    });
    if ($x) $x.hidden = !busca;
    if ($nada) $nada.hidden = !(v && !n);
  };
  const pintarTabla = async (arriba) => {
    const t = await api(`/quinielas/${qid}/tabla`);
    const y = document.body.scrollTop;
    const enfocado = document.activeElement && document.activeElement.id === 'b';
    const f = t.filas, yo = f.find((x) => x.es_yo);
    const conPodio = f.length >= 3;
    const podio = conPodio ? `<section class="podio" id="podio" aria-label="Podio">
        ${[f[1], f[0], f[2]].map((x, i) => `<a href="#/q/${qid}/tabla/u/${x.usuario_id}" aria-label="Ver picks de ${esc(x.nombre)}" class="${i === 1 ? 'uno' : ''}"><span class="avatar ch" style="${i === 1 ? 'width:52px;height:52px;border:2px solid var(--lima);color:var(--texto)' : 'width:44px;height:44px'}">${esc(ini(x.nombre))}</span>
          <span class="nom">${x.es_yo ? 'Tú' : esc(x.nombre.split(' ')[0])}</span><span class="pts">${x.puntos}<small style="font:600 11px Inter,sans-serif;color:var(--gris)"> pts</small></span><span class="pos">${x.posicion}°</span>${x.en_vivo ? `<span class="vivo-mas">+${x.en_vivo} en vivo</span>` : ''}</a>`).join('')}</section>` : '';
    const estado = t.quiniela.estado === 'cerrada' ? 'final' : 'provisional';
    pintar(cabecera('Tabla', `${f.length} participantes · ${t.terminados} de ${t.total} terminados · ${estado}`,
      { grupo: S.ctx.grupo, avatar: false, extra: t.en_juego ? `<span class="envivo" style="margin-top:28px">${t.en_juego} EN VIVO</span>` : '' }) + `
      <div class="cuerpo" style="padding-bottom:${yo ? 110 : 0}px">${lineaPozo(t.pozo, { corta: true })}
        ${f.length > 8 ? `<div class="buscar">${IC.lupa}<label class="oculto" for="b">Buscar participante</label><input id="b" type="search" autocomplete="off" placeholder="Buscar entre ${f.length}" value="${esc(busca)}">
          <button type="button" id="b-x" class="buscar-x" aria-label="Limpiar búsqueda" hidden>×</button></div>` : ''}
        ${podio}
        <ol class="lista" id="lista" aria-label="Posiciones">${f.map((x, i) => filaPos(x, qid, { podio: conPodio && i < 3 })).join('')}</ol>
        <p class="nota" id="nadie" hidden>Nadie con ese nombre.</p>
        <p class="nota">Toca a alguien para ver sus picks de los partidos que ya empezaron. "Hasta" = puntos que todavía puede alcanzar. ${t.con_desempate === false ? 'Sin desempate: si empatan en puntos, comparten el lugar.' : 'La estrella es el desempate: a cuántos goles quedó su marcador del partido estelar.'}</p></div>
      ${yo ? `<div class="mi-lugar">${filaPos(yo, qid).replace('<li', '<div').replace('</li>', '</div>').replace(' hidden>', '>')}</div>` : ''}`, { mantener: !arriba });
    filtrar();
    if (enfocado) { const b = document.getElementById('b'); b.focus(); b.setSelectionRange(busca.length, busca.length); }
    if (!arriba) document.body.scrollTop = y;
    $app.oninput = (e) => { if (e.target.id === 'b') { busca = e.target.value; filtrar(); } };
    $app.onclick = (e) => {
      if (e.target.closest('#b-x')) { busca = ''; const b = document.getElementById('b'); b.value = ''; filtrar(); b.focus(); }
    };
  };
  await pintarTabla(true);
  enVivo(qid, () => pintarTabla());
}

async function vistaPersona(qid, uid) {
  await asegurarYo();
  await contextoQuiniela(qid);
  const pintarU = async () => {
    const d = await api(`/quinielas/${qid}/personas/${uid}`);
    const ac = (p) => (p.pick && !p.anulado && p.goles_local_90 != null ? resultado(p.goles_local_90, p.goles_visitante_90) === p.pick : null);
    const filas = d.partidos.map((p) => {
      const a = ac(p), vivo = p.estado === 'en_juego';
      const marca = p.anulado ? '<span class="pp-est">Anulado</span>'
        : !p.pick ? '<span class="pp-est">Sin pick</span>'
        : a === null ? '<span class="pp-est">Por empezar</span>'
        : `<span class="pp-est ${a ? 'si' : ''}">${vivo ? (a ? 'Va acertando' : 'Va fallando') : (a ? 'Acertó' : 'Falló')}</span>`;
      return `<a class="pp" href="#/q/${qid}/p/${p.id}">
        <div class="pp-eq">${escudo(p.local_logo, p.local_abrev, p.local)}<span>${esc(p.local_abrev || p.local)}</span>
          <b class="pp-gol">${p.goles_local != null ? `${p.goles_local}–${p.goles_visitante}` : 'vs'}</b>
          <span>${esc(p.visitante_abrev || p.visitante)}</span>${escudo(p.visitante_logo, p.visitante_abrev, p.visitante)}
          ${p.es_estelar ? IC.estrella : ''}${vivo ? `<span class="envivo" style="font-size:10px">${esc(p.minuto || 'EN VIVO')}</span>` : ''}</div>
        <div class="pp-pk"><span class="pk${a ? ' si' : ''}">${p.pick || '—'}</span>${marca}</div></a>`;
    }).join('');
    const des = d.desempate ? `<div class="cerrado" style="min-height:48px;justify-content:flex-start;gap:10px">${IC.estrella}<span>Marcador del estelar: <b>${d.desempate.goles_local} – ${d.desempate.goles_visitante}</b></span></div>` : '';
    pintar(`<div style="padding:calc(12px + env(safe-area-inset-top)) 12px 0"><a href="#/q/${qid}/tabla" aria-label="Volver a la tabla" style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:var(--texto)">${IC.atras}</a></div>
      <section style="padding:0 20px 14px;display:flex;align-items:center;gap:14px"><span class="avatar ch" style="width:52px;height:52px">${esc(ini(d.nombre))}</span>
        <div style="min-width:0"><h1 style="margin:0;font:700 22px 'Space Grotesk',sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${d.es_yo ? 'Tus picks' : esc(d.nombre)}</h1>
        <span style="font-size:13px;color:var(--gris)">${d.posicion ? `${d.posicion}° lugar · ` : ''}${d.puntos} ${d.puntos === 1 ? 'punto' : 'puntos'}</span></div></section>
      <div class="cuerpo">${des}
        ${filas ? `<div class="lista">${filas}</div>` : '<div class="aviso verde"><span style="font-size:14px;color:var(--suave);line-height:1.5">Todavía no empieza ningún partido. Los picks se revelan al pitazo inicial.</span></div>'}
        ${d.por_revelar && filas ? `<p class="nota">${d.por_revelar} partido${d.por_revelar === 1 ? '' : 's'} por empezar: sus picks se ven al pitazo.</p>` : ''}</div>`, { mantener: true });
  };
  await pintarU();
  enVivo(qid, pintarU);
}

// ------------------------------------------------------------------ partido (picks revelados)

async function vistaPartido(qid, pid) {
  await asegurarYo();
  await contextoQuiniela(qid);
  const pintarP = async () => {
    const p = await api(`/quinielas/${qid}/partidos/${pid}`);
    const total = p.revelado ? p.picks.length : 0;
    const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
    const estado = p.estado === 'en_juego' ? `<span class="envivo">EN VIVO · ${esc(p.minuto || '')}</span>` : p.estado === 'final' ? '<span style="font-size:12px;color:var(--gris)">FINAL</span>' : `<span style="font-size:12px;color:var(--gris)">${cuando(p.inicio_utc)}</span>`;
    let mio = p.mi_pick ? `Tu pick: <b>${NOMBRE_PICK[p.mi_pick]}</b>` : 'No pusiste pick';
    let bien = false;
    if (p.mi_pick && p.goles_local_90 != null) {
      bien = resultado(p.goles_local_90, p.goles_visitante_90) === p.mi_pick;
      mio += `<span style="margin-left:auto;font-weight:600;color:${bien ? 'var(--lima)' : 'var(--gris)'}">${p.estado === 'final' ? (bien ? 'Acertaste' : 'Fallaste') : bien ? 'Vas acertando' : 'Vas fallando'}</span>`;
    }
    pintar(`<div style="padding:calc(12px + env(safe-area-inset-top)) 12px 0"><a href="#/q/${qid}" aria-label="Volver a la jornada" style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:var(--texto)">${IC.atras}</a></div>
      <section style="padding:0 20px 18px;display:flex;flex-direction:column;align-items:center;gap:14px">${estado}
        <div class="marcador-g"><div class="lado">${escudo(p.local_logo, p.local_abrev, p.local, true)}${esc(p.local)}</div>
          <span class="num">${p.goles_local != null ? `${p.goles_local} – ${p.goles_visitante}` : 'vs'}</span>
          <div class="lado">${escudo(p.visitante_logo, p.visitante_abrev, p.visitante, true)}${esc(p.visitante)}</div></div>
        <span style="font-size:12px;color:var(--gris)">${esc(p.competicion_nombre)} · cuenta el resultado a los 90'${p.es_estelar ? ' · partido estelar' : ''}</span></section>
      <div class="cuerpo">
        <div class="cerrado${bien ? ' bien' : ''}" style="min-height:52px">${mio}</div>
        ${!p.revelado ? `<div class="aviso verde"><span style="font-size:14px;color:var(--suave);line-height:1.5">Los picks de los demás se revelan al pitazo inicial. Antes nadie puede verlos, ni los admins.</span></div>` : `
        <section class="tarjeta" aria-label="Cómo votó el grupo"><div class="fila-meta"><b style="font-size:14px;color:var(--texto)">Cómo votó el grupo</b><span>${total} participantes</span></div>
          ${[['L', 'Local', 'var(--lima)'], ['E', 'Empate', '#7C8796'], ['V', 'Visita', '#4A5462']].map(([k, t, c]) => `<div class="voto">
            <div class="t"><b style="color:${k === 'L' ? 'var(--lima)' : 'var(--texto)'}">${t}</b><span style="color:var(--suave)"><b style="font-family:'Space Grotesk',sans-serif">${pct(p.conteo[k])}%</b> · ${p.conteo[k]}</span></div>
            <div class="b"><div style="width:${pct(p.conteo[k])}%;background:${c}"></div></div></div>`).join('')}
          ${p.sin_pick ? `<span style="font-size:12px;color:var(--gris)">${p.sin_pick} sin pick</span>` : ''}</section>
        ${total > 8 ? `<div class="buscar">${IC.lupa}<label class="oculto" for="b">Buscar a alguien</label><input id="b" type="search" placeholder="Buscar a alguien"></div>` : ''}
        <div class="rejilla" id="gente">${p.picks.map((x) => `<div class="persona" data-nombre="${esc(x.nombre.toLowerCase())}"><span class="avatar ch" style="width:30px;height:30px;font-size:11px">${esc(ini(x.nombre))}</span>
          <span class="nom">${x.usuario_id === S.yo.id ? 'Tú' : esc(x.nombre)}</span><span class="pk${x.pick && p.goles_local_90 != null && resultado(p.goles_local_90, p.goles_visitante_90) === x.pick ? ' si' : ''}">${x.pick || '—'}</span></div>`).join('')}</div>`}
        ${p.historial ? `<section class="tarjeta" aria-label="Historial de picks"><div class="fila-meta"><b style="font-size:14px;color:var(--texto)">Historial de picks</b><span>solo admins</span></div>
          ${p.historial.length ? p.historial.map((h) => `<div style="display:flex;gap:10px;font-size:13px;color:var(--suave);line-height:1.4"><span style="color:var(--gris);min-width:104px">${cuandoSeg(h.cuando_utc)}</span>
            <span><b style="color:var(--texto)">${esc(h.nombre)}</b> ${h.antes == null ? `puso <b>${NOMBRE_PICK[h.despues]}</b>` : h.despues == null ? `quitó <b>${NOMBRE_PICK[h.antes]}</b>` : `cambió <b>${NOMBRE_PICK[h.antes]}</b> a <b>${NOMBRE_PICK[h.despues]}</b>`}</span></div>`).join('')
            : '<span style="font-size:13px;color:var(--gris)">Sin registros. El historial empezó a guardarse el 29/11/2026.</span>'}</section>` : ''}
      </div>`);
    $app.oninput = (e) => {
      if (e.target.id !== 'b') return;
      const v = e.target.value.trim().toLowerCase();
      $app.querySelectorAll('#gente .persona').forEach((el) => { el.hidden = v && !el.dataset.nombre.includes(v); });
    };
  };
  await pintarP();
  enVivo(qid, pintarP);
}

// ------------------------------------------------------------------ admin del grupo

const avisoSuper = () => `<section class="aviso verde" style="gap:10px;align-items:center">${IC.ajustes || ''}<span style="font-size:13px;line-height:1.45"><b>Viendo como súper admin.</b> No eres miembro de este grupo: no sales en su tabla ni cuentas para el pozo.</span></section>`;
async function vistaAdmin(gid, qidSel) {
  await asegurarYo();
  const g = await api('/grupos/' + gid);
  if (!g.es_admin) return location.replace('#/');
  const q = g.quinielas.find((x) => x.id === +qidSel) || g.quinielas.find((x) => x.estado !== 'cerrada') || g.quinielas[0];
  const puedeBorrar = g.rol === 'dueno' || S.yo.es_superadmin;
  S.ctx = { qid: q ? q.id : null, gid: +gid, admin: true, grupo: g.nombre };
  let pagos = q ? await api(`/quinielas/${q.id}/pagos`) : [];
  let filtro = pagos.some((p) => !p.pagado) ? 'pend' : 'todos', busca = '';
  const invitacion = `${location.origin}/#/unirse/${g.codigo_invitacion}`;
  let primeraA = true;

  const pintarA = () => {
    const nPag = pagos.filter((p) => p.pagado).length, nPend = pagos.length - nPag;
    const vis = pagos.filter((p) => (filtro === 'todos' || (filtro === 'pend' ? !p.pagado : p.pagado)) && (!busca || p.nombre.toLowerCase().includes(busca)));
    const estadoQ = q ? { abierta: ['Abierta', 'var(--sup2)', 'var(--suave)'], en_juego: ['En juego', '#2A1A12', '#FF9A70'], cerrada: ['Terminada', 'var(--lima-osc)', 'var(--lima)'] }[q.estado] : null;
    pintar(cabecera('Admin', null, { grupo: g.nombre, avatar: false }) + `<div class="cuerpo">
      ${g.rol === 'superadmin' ? avisoSuper() : ''}
      <section class="tarjeta" style="padding:16px">
        ${q ? `<div class="fila-meta"><span style="font-weight:600;letter-spacing:.04em">QUINIELA ACTUAL</span><span style="padding:4px 10px;border-radius:999px;font-weight:600;background:${estadoQ[1]};color:${estadoQ[2]}">${estadoQ[0]}</span></div>
          <a href="#/q/${q.id}" style="font:700 20px 'Space Grotesk',sans-serif;color:var(--texto)">${esc(q.nombre)}</a>
          <span style="font-size:13px;color:var(--gris)">${q.partidos} partidos · ${pagos.length} participantes</span>`
        : `<b style="font:700 20px 'Space Grotesk',sans-serif">Todavía no hay quinielas</b><span style="font-size:13px;color:var(--gris)">Arma la primera e invita a tu grupo.</span>`}
        <div class="botones"><button class="boton sec" data-acc="invitar" type="button">${IC.enlace}Copiar invitación</button>
          <a class="boton" href="#/g/${gid}/nueva">${IC.mas}Armar ${q ? 'siguiente' : 'quiniela'}</a></div>
        ${q && q.estado !== 'cerrada' ? `<a class="boton sec" href="#/g/${gid}/editar/${q.id}">Editar esta quiniela</a>` : ''}
      </section>
      ${g.quinielas.length > 1 ? `<span class="titulo-sec">Quinielas del grupo</span><div style="display:flex;gap:8px;flex-wrap:wrap">
        ${g.quinielas.map((x) => `<a class="chip" href="#/g/${gid}/admin/${x.id}" style="min-height:40px;display:inline-flex;align-items:center;border:1px solid ${x.id === q.id ? 'var(--lima)' : 'var(--linea2)'};color:${x.id === q.id ? 'var(--lima)' : 'var(--suave)'}">${esc(x.nombre)}${x.estado === 'cerrada' ? ' · terminada' : ''}</a>`).join('')}</div>` : ''}
      <div class="botones"><a class="boton sec" href="#/g/${gid}/miembros">Miembros y roles (${g.miembros})</a>
        ${S.yo.es_superadmin ? `<a class="boton sec" href="#/super">Panel súper admin</a>` : ''}</div>
      ${q ? `<section class="tarjeta" aria-label="Entrada y pozo" style="padding:14px">
        <div class="campo" style="margin:0"><label for="cuota">Entrada por persona (pesos, solo informativa)</label>
          <div style="display:flex;gap:8px"><input id="cuota" type="number" inputmode="numeric" min="0" max="1000000" placeholder="Ej. 50" value="${q.cuota ?? ''}" style="flex:1">
          <button class="boton sec" type="button" data-acc="cuota" style="width:auto;padding:0 18px">Guardar</button></div></div>
        <div style="display:flex;align-items:center;gap:12px;min-height:44px"><span style="flex:1;font-size:14px;color:var(--suave)">Mostrar el pozo a todos<br><small style="color:var(--gris)">Entrada × los que ya pagaron. Se ve en la invitación, la Jornada y la Tabla.</small></span>
          <button class="switch" type="button" data-acc="pozo" aria-pressed="${!!q.mostrar_pozo}" aria-label="Mostrar el pozo a todos"><span></span></button></div>
      </section>
      <section aria-label="Pagos" style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;justify-content:space-between;align-items:flex-end"><div style="display:flex;flex-direction:column;gap:2px">
          <span class="titulo-sec" style="margin:0">Quién ya pagó</span><span style="font-size:12px;color:var(--gris)">${q.cuota ? `Pozo: <b style="color:var(--lima)">${pesos(q.cuota * nPag)}</b> · ` : ''}la app no maneja dinero</span></div>
          <span style="font:700 18px 'Space Grotesk',sans-serif">${nPag}<span style="color:var(--tenue)"> / ${pagos.length}</span></span></div>
        <div class="barra"><div style="width:${pagos.length ? Math.round((nPag / pagos.length) * 100) : 0}%"></div></div>
        ${pagos.length > 8 ? `<div class="buscar">${IC.lupa}<label class="oculto" for="b">Buscar participante</label><input id="b" type="search" placeholder="Buscar participante" value="${esc(busca)}"></div>` : ''}
        <div class="seg" role="group" aria-label="Filtrar">${[['pend', `Pendientes ${nPend}`], ['pag', `Pagados ${nPag}`], ['todos', `Todos ${pagos.length}`]].map(([k, t]) => `<button type="button" data-filtro="${k}" aria-pressed="${filtro === k}">${t}</button>`).join('')}</div>
        <ul class="lista">${vis.map((p) => `<li><span class="avatar ch" style="width:32px;height:32px">${esc(ini(p.nombre))}</span><span class="nom">${esc(p.nombre)}</span>
          <span style="font-size:12px;color:${p.pagado ? 'var(--lima)' : 'var(--pend)'}">${p.pagado ? 'Pagado' : 'Pendiente'}</span>
          <button class="switch" type="button" data-pago="${p.usuario_id}" aria-pressed="${!!p.pagado}" aria-label="${p.pagado ? 'Marcar pendiente a ' : 'Marcar pagado a '}${esc(p.nombre)}"><span></span></button></li>`).join('') || '<li><span class="nom" style="color:var(--gris)">Nadie en esta lista</span></li>'}</ul>
        ${filtro === 'pend' && nPend > 1 ? `<button class="boton borde" type="button" data-acc="todos">Marcar los ${nPend} como pagados</button>` : ''}
      </section>` : ''}
      <button class="boton sec" type="button" data-acc="regenerar" style="margin-top:8px">Cambiar enlace de invitación</button>
      <p class="nota">Si cambias el enlace, el anterior deja de funcionar (útil si se compartió de más).</p>
      ${puedeBorrar ? `<span class="titulo-sec" style="margin-top:12px">Zona de borrado</span>
        ${q ? `<button class="boton sec" type="button" data-acc="borrar-q" style="color:var(--baja)">Borrar la quiniela “${esc(q.nombre)}”</button>` : ''}
        <button class="boton sec" type="button" data-acc="borrar-g" style="color:var(--baja)">Borrar el grupo completo</button>
        <p class="nota">Borrar no se puede deshacer: se pierden picks, tablas y pagos.</p>` : ''}</div>`, { mantener: !primeraA });
    primeraA = false;
    const b = document.getElementById('b');
    if (b && busca) { b.focus(); b.setSelectionRange(busca.length, busca.length); }
    $app.onclick = clickA;
    $app.oninput = (e) => { if (e.target.id === 'b') { busca = e.target.value.trim().toLowerCase(); pintarA(); } };
  };

  const clickA = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.filtro) { filtro = b.dataset.filtro; pintarA(); }
      else if (b.dataset.pago) {
        const p = pagos.find((x) => x.usuario_id === +b.dataset.pago);
        p.pagado = !p.pagado; pintarA();
        await api(`/quinielas/${q.id}/pagos/${p.usuario_id}`, { metodo: 'PUT', datos: { pagado: !!p.pagado } });
      } else if (b.dataset.acc === 'todos') {
        await api(`/quinielas/${q.id}/pagos`, { metodo: 'PUT', datos: { pagado: true } });
        pagos = await api(`/quinielas/${q.id}/pagos`); filtro = 'todos'; pintarA();
      } else if (b.dataset.acc === 'cuota' || b.dataset.acc === 'pozo') {
        const v = document.getElementById('cuota').value.trim();
        if (b.dataset.acc === 'pozo') q.mostrar_pozo = !q.mostrar_pozo;
        q.cuota = v === '' ? null : Math.max(0, Math.round(+v)) || null;
        await api(`/quinielas/${q.id}/cuota`, { metodo: 'PUT', datos: { cuota: q.cuota, mostrar_pozo: !!q.mostrar_pozo } });
        aviso(b.dataset.acc === 'pozo' ? (q.mostrar_pozo ? 'El pozo ya se ve para todos.' : 'Pozo oculto: solo los admins lo ven.') : 'Entrada guardada.');
        pintarA();
      } else if (b.dataset.acc === 'invitar') {
        const abiertas = g.quinielas.filter((x) => x.estado !== 'cerrada');
        const msg = `Únete a ${g.nombre} en QuiniPro` + abiertas.map((x) => ` · ${x.nombre}${x.cuota ? `: entrada ${pesos(x.cuota)}` : ''}`).join('');
        await copiar(invitacion, `Únete a ${g.nombre} en QuiniPro`, msg);
      } else if (b.dataset.acc === 'borrar-q') {
        if (!confirmado(b)) return;
        await api(`/quinielas/${q.id}`, { metodo: 'DELETE' });
        aviso('Quiniela borrada.'); location.hash = `#/g/${gid}/admin`; if (!qidSel) vistaAdmin(gid);
      } else if (b.dataset.acc === 'borrar-g') {
        if (!confirmado(b)) return;
        await api(`/grupos/${gid}`, { metodo: 'DELETE' });
        aviso('Grupo borrado.'); location.hash = '#/grupos';
      } else if (b.dataset.acc === 'regenerar') {
        if (!confirmado(b)) return;
        const r = await api(`/grupos/${gid}/invitacion`, { metodo: 'POST' });
        g.codigo_invitacion = r.codigo_invitacion;
        aviso('Listo: el enlace anterior ya no funciona.');
        vistaAdmin(gid);
      }
    } catch (err) { aviso(err.message); pagos = q ? await api(`/quinielas/${q.id}/pagos`) : []; pintarA(); }
  };
  pintarA();
}

// ------------------------------------------------------------------ armar quiniela

async function vistaNueva(gid) {
  await asegurarYo();
  const [g, comps, partidos] = await Promise.all([api('/grupos/' + gid), api('/competiciones'), api('/partidos?dias=10')]);
  if (!g.es_admin) return location.replace('#/');
  const miembros = await api(`/grupos/${gid}/miembros`);
  const fuera = new Set();   // quiénes NO participan en esta quiniela
  S.ctx = { qid: g.quinielas[0]?.id, gid: +gid, admin: true, grupo: g.nombre };
  const activas = comps.filter((c) => partidos.some((p) => p.competicion === c.codigo));
  const elegidas = new Set(activas.slice(0, 3).map((c) => c.codigo));
  const sel = new Set();
  let estelar = null, conDesempate = true;
  const hoy = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(new Date());
  let nombre = `Jornada ${hoy}`, cuota = '';
  let primera = true;

  const pintarN = () => {
    const vis = partidos.filter((p) => elegidas.has(p.competicion));
    const porLiga = {};
    vis.forEach((p) => { (porLiga[p.competicion_nombre] ||= []).push(p); });
    const est = partidos.find((p) => p.id === estelar);
    pintar(cabecera('Armar quiniela', conDesempate ? 'Elige partidos de una o varias ligas y marca el estelar con la estrella.' : 'Elige partidos de una o varias ligas.', { grupo: g.nombre, avatar: false }) + `<div class="cuerpo">
      <div class="campo"><label for="nom">Nombre</label><input id="nom" maxlength="60" value="${esc(nombre)}"></div>
      <div class="campo"><label for="cuota">Entrada por persona en pesos (opcional, solo informativa)</label><input id="cuota" type="number" inputmode="numeric" min="0" max="1000000" placeholder="Ej. 50" value="${esc(cuota)}"></div>
      <div class="tarjeta" style="padding:12px 14px"><div style="display:flex;align-items:center;gap:12px;min-height:44px"><span style="flex:1;font-size:14px;color:var(--suave)">Desempate con partido estelar<br><small style="color:var(--gris)">${conDesempate ? 'Cada quien pone el marcador de un partido; desempata quien quede más cerca.' : 'Sin desempate: si empatan en puntos, comparten el lugar.'}</small></span>
          <button class="switch" type="button" data-acc="desempate" aria-pressed="${conDesempate}" aria-label="Desempate con partido estelar"><span></span></button></div></div>
      <span class="titulo-sec">Ligas con partidos en los próximos 10 días</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${activas.map((c) => `<button type="button" class="chip" data-liga="${esc(c.codigo)}" aria-pressed="${elegidas.has(c.codigo)}" style="border:1px solid ${elegidas.has(c.codigo) ? 'var(--lima)' : 'var(--linea2)'};color:${elegidas.has(c.codigo) ? 'var(--lima)' : 'var(--suave)'};min-height:40px;cursor:pointer">${esc(c.nombre)}</button>`).join('') || '<span class="nota">No hay partidos próximos. El robot los carga automáticamente.</span>'}</div>
      ${Object.entries(porLiga).map(([liga, ps]) => `<span class="titulo-sec">${esc(liga)}</span>${ps.map((p) => `
        <label class="check"><input type="checkbox" data-sel="${p.id}" ${sel.has(p.id) ? 'checked' : ''}>
          <span class="info"><b>${esc(p.local)} vs ${esc(p.visitante)}</b><small>${cuando(p.inicio_utc)}</small></span>
          ${conDesempate ? `<button type="button" class="estrella" data-est="${p.id}" aria-pressed="${estelar === p.id}" aria-label="Hacer estelar ${esc(p.local)} vs ${esc(p.visitante)}">${IC.estrellaBtn}</button>` : ''}</label>`).join('')}`).join('')}
      <span class="titulo-sec">Quién participa · ${miembros.length - fuera.size} de ${miembros.length}</span>
      ${miembros.map((m) => `<label class="check"><input type="checkbox" data-part="${m.id}" ${fuera.has(m.id) ? '' : 'checked'}>
          <span class="info"><b>${m.id === S.yo.id ? 'Tú' : esc(m.nombre)}${m.nuevo ? ' <span class="chip" style="font-size:11px;padding:2px 8px;margin-left:6px;color:var(--lima);border:1px solid var(--lima-borde)">Nuevo</span>' : ''}</b>
          ${m.nuevo ? '<small>Se unió después de que arrancó la quiniela anterior</small>' : ''}</span></label>`).join('')}
      <p class="nota">Quien se una antes del primer pitazo entra solo a esta quiniela; quien llegue después, a partir de la siguiente.</p>
      <div style="position:sticky;bottom:calc(84px + env(safe-area-inset-bottom));background:var(--fondo);padding:10px 0;display:flex;flex-direction:column;gap:8px">
        <span style="font-size:13px;color:var(--gris)">${sel.size} partido${sel.size === 1 ? '' : 's'} · ${!conDesempate ? 'sin desempate' : `estelar: ${est ? esc(`${est.local} vs ${est.visitante}`) : '<b style="color:var(--oro)">toca la estrella de uno</b>'}`}</span>
        <button class="boton" type="button" data-acc="crear" ${sel.size && (est || !conDesempate) && fuera.size < miembros.length ? '' : 'disabled'}>Crear quiniela</button></div></div>`, { mantener: !primera });
    primera = false;
    $app.onclick = clickN; $app.onchange = cambioN; $app.oninput = (e) => { if (e.target.id === 'nom') nombre = e.target.value; if (e.target.id === 'cuota') cuota = e.target.value; };
  };
  const cambioN = (e) => {
    if (e.target.dataset.part) { const u = +e.target.dataset.part; e.target.checked ? fuera.delete(u) : fuera.add(u); return pintarN(); }
    const id = +e.target.dataset.sel;
    if (!id) return;
    if (e.target.checked) sel.add(id); else { sel.delete(id); if (estelar === id) estelar = null; }
    pintarN();
  };
  const clickN = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.liga) { elegidas.has(b.dataset.liga) ? elegidas.delete(b.dataset.liga) : elegidas.add(b.dataset.liga); pintarN(); }
    else if (b.dataset.est) { e.preventDefault(); const id = +b.dataset.est; estelar = estelar === id ? null : id; if (estelar) sel.add(id); pintarN(); }
    else if (b.dataset.acc === 'desempate') { conDesempate = !conDesempate; pintarN(); }
    else if (b.dataset.acc === 'crear') {
      b.disabled = true;
      try {
        const r = await api(`/grupos/${gid}/quinielas`, { metodo: 'POST', datos: { nombre: nombre.trim(), partidos: [...sel], estelar: conDesempate ? estelar : null, cuota: Math.round(+cuota) > 0 ? Math.round(+cuota) : null, tipo: elegidas.size > 1 ? 'mixta' : 'jornada',
          participantes: fuera.size ? miembros.filter((m) => !fuera.has(m.id)).map((m) => m.id) : null } });
        aviso('Quiniela creada. Comparte la invitación.');
        location.hash = `#/q/${r.id}`;
      } catch (err) { aviso(err.message); b.disabled = false; }
    }
  };
  pintarN();
}

// ------------------------------------------------------------------ editar quiniela

async function vistaEditar(gid, qid) {
  await asegurarYo();
  const [g, q, proximos] = await Promise.all([api('/grupos/' + gid), api('/quinielas/' + qid), api('/partidos?dias=10')]);
  if (!g.es_admin || q.estado === 'cerrada') return location.replace(`#/g/${gid}/admin`);
  S.ctx = { qid: +qid, gid: +gid, admin: true, grupo: g.nombre };
  const empezo = (p) => p.estado !== 'programado' || new Date(p.inicio_utc) <= new Date();
  const enQ = q.partidos;
  const idsQ = new Set(enQ.map((p) => p.id));
  const sel = new Set(enQ.map((p) => p.id));
  const estOriginal = enQ.find((p) => p.es_estelar)?.id ?? null;
  let estelar = estOriginal, nombre = q.nombre, primera = true, conDesempate = estOriginal != null;
  const arrancada = enQ.some(empezo);   // ya pitó algún partido: el desempate queda fijo
  const disponibles = proximos.filter((p) => !idsQ.has(p.id) && !empezo(p));
  const ligas = [...new Set(disponibles.map((p) => p.competicion_nombre))];
  const abiertas = new Set();
  const estBloqueado = estOriginal && empezo(enQ.find((p) => p.id === estOriginal));
  const fila = (p, bloqueado) => `<label class="check"><input type="checkbox" data-sel="${p.id}" ${sel.has(p.id) ? 'checked' : ''} ${bloqueado ? 'disabled' : ''}>
      <span class="info"><b>${esc(p.local)} vs ${esc(p.visitante)}</b><small>${bloqueado ? 'Ya empezó: no se puede quitar' : cuando(p.inicio_utc)}</small></span>
      ${conDesempate ? `<button type="button" class="estrella" data-est="${p.id}" aria-pressed="${estelar === p.id}" ${bloqueado || estBloqueado ? 'disabled' : ''} aria-label="Hacer estelar ${esc(p.local)} vs ${esc(p.visitante)}">${IC.estrellaBtn}</button>` : ''}</label>`;

  const pintarE = () => {
    const todos = [...enQ, ...disponibles];
    const est = todos.find((p) => p.id === estelar);
    const quita = enQ.filter((p) => !sel.has(p.id)).length, agrega = disponibles.filter((p) => sel.has(p.id)).length;
    const estFinal = conDesempate ? estelar : null;
    const cambiaEst = estFinal !== estOriginal;
    pintar(cabecera('Editar quiniela', 'Solo puedes mover partidos que todavía no empiezan.', { grupo: g.nombre, avatar: false }) + `<div class="cuerpo">
      <div class="campo"><label for="nom">Nombre</label><input id="nom" maxlength="60" value="${esc(nombre)}"></div>
      <div class="tarjeta" style="padding:12px 14px"><div style="display:flex;align-items:center;gap:12px;min-height:44px"><span style="flex:1;font-size:14px;color:var(--suave)">Desempate con partido estelar<br><small style="color:var(--gris)">${conDesempate ? 'Cada quien pone el marcador de un partido; desempata quien quede más cerca.' : 'Sin desempate: si empatan en puntos, comparten el lugar.'}</small></span>
          <button class="switch" type="button" data-acc="desempate" aria-pressed="${conDesempate}" aria-label="Desempate con partido estelar"${arrancada ? ' disabled' : ''}><span></span></button></div></div>
      ${arrancada ? '<p class="nota">La quiniela ya arrancó: el desempate ya no se puede activar ni quitar.</p>' : ''}
      <span class="titulo-sec">En esta quiniela</span>
      ${enQ.map((p) => fila(p, empezo(p))).join('')}
      ${!conDesempate ? '' : estBloqueado ? '<p class="nota">El partido estelar ya empezó, así que ya no se puede cambiar.</p>' : '<p class="nota">Toca la estrella para cambiar el partido estelar. Si lo cambias, todos vuelven a poner su marcador de desempate.</p>'}
      ${ligas.length ? `<span class="titulo-sec">Agregar partidos (próximos 10 días)</span>
        ${ligas.map((l) => `<button type="button" class="chip" data-liga="${esc(l)}" aria-pressed="${abiertas.has(l)}" style="border:1px solid ${abiertas.has(l) ? 'var(--lima)' : 'var(--linea2)'};color:${abiertas.has(l) ? 'var(--lima)' : 'var(--suave)'};min-height:40px;cursor:pointer;margin:0 8px 8px 0">${esc(l)}</button>`).join('')}
        ${ligas.filter((l) => abiertas.has(l)).map((l) => `<span class="titulo-sec">${esc(l)}</span>${disponibles.filter((p) => p.competicion_nombre === l).map((p) => fila(p, false)).join('')}`).join('')}` : ''}
      <div style="position:sticky;bottom:calc(84px + env(safe-area-inset-bottom));background:var(--fondo);padding:10px 0;display:flex;flex-direction:column;gap:8px">
        <span style="font-size:13px;color:var(--gris)">${sel.size} partido${sel.size === 1 ? '' : 's'}${agrega ? ` · +${agrega}` : ''}${quita ? ` · −${quita}` : ''} · ${!conDesempate ? 'sin desempate' : `estelar: ${est ? esc(`${est.local} vs ${est.visitante}`) : '<b style="color:var(--oro)">toca la estrella de uno</b>'}`}</span>
        ${cambiaEst ? `<span style="font-size:13px;color:var(--oro)">${!conDesempate ? 'Al guardar se quita el desempate: si empatan en puntos, comparten el lugar. Todos reciben un aviso.' : estOriginal == null ? 'Al guardar se activa el desempate: todos reciben un aviso para poner su marcador.' : 'Al guardar se borran los marcadores de desempate y todos reciben un aviso para ponerlo de nuevo.'}</span>` : ''}
        <button class="boton" type="button" data-acc="guardar" ${sel.size && (est || !conDesempate) ? '' : 'disabled'}>Guardar cambios</button>
        <a class="boton sec" href="#/g/${gid}/admin/${qid}">Cancelar</a></div></div>`, { mantener: !primera });
    primera = false;
    $app.onclick = clickE; $app.onchange = cambioE; $app.oninput = (e) => { if (e.target.id === 'nom') nombre = e.target.value; };
  };
  const cambioE = (e) => {
    const id = +e.target.dataset.sel;
    if (!id) return;
    if (e.target.checked) sel.add(id); else { sel.delete(id); if (estelar === id) estelar = null; }
    pintarE();
  };
  const clickE = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.liga) { abiertas.has(b.dataset.liga) ? abiertas.delete(b.dataset.liga) : abiertas.add(b.dataset.liga); pintarE(); }
    else if (b.dataset.est) { e.preventDefault(); const id = +b.dataset.est; estelar = estelar === id ? null : id; if (estelar) sel.add(id); pintarE(); }
    else if (b.dataset.acc === 'desempate') { conDesempate = !conDesempate; pintarE(); }
    else if (b.dataset.acc === 'guardar') {
      const estFinal = conDesempate ? estelar : null;
      if (estFinal !== estOriginal && !confirmado(b)) return;
      b.disabled = true;
      try {
        const r = await api(`/quinielas/${qid}`, { metodo: 'PUT', datos: { nombre: nombre.trim(), partidos: [...sel], estelar: estFinal } });
        aviso(r.cambios.length ? 'Cambios guardados.' : 'No había cambios.');
        location.hash = `#/g/${gid}/admin/${qid}`;
      } catch (err) { aviso(err.message); b.disabled = false; }
    }
  };
  pintarE();
}

// ------------------------------------------------------------------ miembros y roles

async function vistaMiembros(gid) {
  await asegurarYo();
  const g = await api('/grupos/' + gid);
  if (!g.es_admin) return location.replace('#/');
  S.ctx = { qid: g.quinielas[0]?.id, gid: +gid, admin: true, grupo: g.nombre };
  const soyDueno = g.rol === 'dueno' || S.yo.es_superadmin;
  const ms = await api(`/grupos/${gid}/miembros`);
  const ROL = { dueno: 'Dueño', coadmin: 'Co-admin', participante: 'Participante' };
  pintar(cabecera('Miembros', `${ms.length} en el grupo`, { grupo: g.nombre, avatar: false }) + `<div class="cuerpo">
    <ul class="lista">${ms.map((m) => `<li style="flex-wrap:wrap;padding:10px">
      <span class="avatar ch" style="width:32px;height:32px">${esc(ini(m.nombre))}</span>
      <span class="nom">${m.id === S.yo.id ? 'Tú' : esc(m.nombre)}<br><small style="color:${m.rol === 'participante' ? 'var(--gris)' : 'var(--lima)'}">${ROL[m.rol]}</small></span>
      ${m.id !== S.yo.id && m.rol !== 'dueno' ? `<div class="botones" style="width:100%">
        ${soyDueno ? `<button class="boton sec" type="button" data-rol="${m.rol === 'coadmin' ? 'participante' : 'coadmin'}" data-uid="${m.id}" style="min-height:40px;font-size:13px">${m.rol === 'coadmin' ? 'Quitar co-admin' : 'Hacer co-admin'}</button>` : ''}
        ${soyDueno ? `<button class="boton sec" type="button" data-dueno="${m.id}" style="min-height:40px;font-size:13px">Hacer dueño</button>` : ''}
        ${soyDueno || m.rol === 'participante' ? `<button class="boton sec" type="button" data-acceso="${m.id}" data-nombre="${esc(m.nombre)}" style="min-height:40px;font-size:13px">Nuevo enlace de acceso</button>` : ''}
        ${soyDueno || m.rol === 'participante' ? `<button class="boton sec" type="button" data-sacar="${m.id}" style="min-height:40px;font-size:13px;color:var(--baja)">Sacar</button>` : ''}</div>` : ''}
    </li>`).join('')}</ul>
    <p class="nota">Solo el dueño nombra co-admins o transfiere el grupo. Nadie, ni los admins, ve picks ajenos antes del pitazo.</p>
    <p class="nota">¿Alguien perdió su sesión o cambió de celular? Toca "Nuevo enlace de acceso" y mándaselo: vuelve a entrar con su misma cuenta y sus picks. Su enlace anterior deja de servir.</p></div>`);
  $app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.rol) await api(`/grupos/${gid}/miembros/${b.dataset.uid}/rol`, { metodo: 'PUT', datos: { rol: b.dataset.rol } });
      else if (b.dataset.dueno) { if (!confirmado(b)) return; await api(`/grupos/${gid}/transferir`, { metodo: 'POST', datos: { usuario_id: +b.dataset.dueno } }); }
      else if (b.dataset.acceso) {
        if (!confirmado(b)) return;
        const r = await api(`/grupos/${gid}/miembros/${b.dataset.acceso}/acceso`, { metodo: 'POST' });
        b.closest('.tarjeta, li, div').insertAdjacentHTML('beforeend', `<div class="aviso verde" style="flex-direction:column;align-items:flex-start;gap:4px;width:100%">
          <span style="font-size:13px;color:var(--suave)">Código para la app de ${esc(r.nombre)} (vale 24 h, un uso):</span>
          <b style="font:700 26px 'Space Grotesk',sans-serif;letter-spacing:.18em;color:var(--lima)">${r.codigo}</b>
          <span style="font-size:12px;color:var(--gris)">Díctaselo o mándaselo. Lo escribe al abrir la app. También copiamos su enlace.</span></div>`);
        await copiar(`${location.origin}/#/entrar/${r.token}`, `Acceso a QuiniPro de ${r.nombre}`).catch(() => {});
        return aviso(`Código de ${r.nombre}: ${r.codigo}`);
      }
      else if (b.dataset.sacar) { if (!confirmado(b)) return; await api(`/grupos/${gid}/miembros/${b.dataset.sacar}`, { metodo: 'DELETE' }); }
      else return;
      aviso('Listo.');
      vistaMiembros(gid);
    } catch (err) { aviso(err.message); }
  };
}

// ------------------------------------------------------------------ perfil

async function vistaPerfil() {
  const yo = await api('/yo');
  S.yo = yo.usuario;
  pintar(cabecera(yo.usuario.nombre, yo.usuario.es_superadmin ? 'Administrador de QuiniPro' : null, { avatar: false }) + `<div class="cuerpo">
    <section class="tarjeta"><b>Tu enlace personal</b>
      <span style="font-size:13px;color:var(--gris);line-height:1.5">Sirve para abrir tu cuenta en otro celular o si borras la app. Es como tu llave: no lo compartas.</span>
      <button class="boton sec" type="button" data-acc="llave">${IC.enlace}Copiar mi enlace</button></section>
    ${instalada() ? '' : `<a class="boton" href="#/instalar">Instalar en mi celular</a>`}
    <span class="titulo-sec">Tus grupos</span>
    <ul class="lista">${yo.grupos.map((g) => `<li style="padding:10px"><span class="nom"><a href="${g.quiniela_actual ? `#/q/${g.quiniela_actual.id}` : `#/g/${g.id}/admin`}" style="color:var(--texto)">${esc(g.nombre)}</a></span>
      <button class="boton sec" type="button" data-salir="${g.id}" style="width:auto;min-height:40px;font-size:13px">Salir</button></li>`).join('') || '<li><span class="nom" style="color:var(--gris)">Sin grupos</span></li>'}</ul>
    ${yo.usuario.es_superadmin ? `<a class="boton sec" href="#/super">Panel súper admin</a>` : ''}
    <button class="boton sec" type="button" data-acc="salir-app" style="color:var(--baja)">Cerrar sesión en este teléfono</button>
    <p class="nota">Antes de cerrar sesión copia tu enlace personal: sin él no podrás volver a entrar con tu misma cuenta.</p></div>`);
  $app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.acc === 'llave') await copiar(`${location.origin}/#/entrar/${S.token}`, 'Mi acceso a QuiniPro');
      else if (b.dataset.salir) { if (!confirmado(b)) return; await api(`/grupos/${b.dataset.salir}/salir`, { metodo: 'POST' }); vistaPerfil(); }
      else if (b.dataset.acc === 'salir-app') { if (!confirmado(b)) return; localStorage.removeItem('qp_token'); S.token = null; S.yo = null; S.ctx = {}; location.hash = '#/'; }
    } catch (err) { aviso(err.message); }
  };
}

// ------------------------------------------------------------------ instalar en mi celular

async function vistaInstalar() {
  if (S.token) await asegurarYo().catch(() => null);
  const pf = plataforma();
  const enlace = location.origin + '/';
  if (pf === 'ios' && S.token && !instalada()) { iconoConAcceso(); history.replaceState(null, '', '#/entrar/' + S.token); }
  const miCodigo = S.token && !instalada() ? await api('/acceso/codigo', { metodo: 'POST' }).catch(() => null) : null;
  const paso0 = miCodigo ? `<span class="titulo-sec" style="margin:0">Antes de instalar</span>${tarjetaCodigo(miCodigo, { abrirChrome: true })}<span class="titulo-sec" style="margin:0">Cómo instalar</span>` : '';
  let contenido;
  if (instalada()) {
    contenido = `<div class="aviso verde" style="flex-direction:column;align-items:flex-start;gap:6px"><b>Ya la tienes instalada</b>
      <span style="font-size:13px;color:var(--suave)">Estás usando QuiniPro como app. Búscala en tu pantalla de inicio con el ícono QP.</span></div>`;
  } else if (pf === 'android') {
    contenido = `${promptInstalar ? `<button class="boton" type="button" data-acc="instalar" style="min-height:56px;font-size:16px">${IC.flecha}Instalar QuiniPro</button>
      <p class="nota">Un toque y listo. Si no aparece la ventana, sigue estos pasos:</p>` : ''}
      ${pasos([
        ['arribaDer', 'menu', 'Toca el menú ⋮', 'Son los tres puntitos arriba a la derecha de Chrome.'],
        ['lista', 'bajar', 'Elige “Instalar aplicación”', 'En algunos celulares dice “Agregar a la pantalla principal”.'],
        ['arribaDer', 'ok', 'Confirma con “Instalar”', 'Aparecerá el ícono QP junto a tus otras apps.'],
      ])}`;
  } else if (pf === 'ios' || pf === 'ios-otro') {
    contenido = `${pf === 'ios-otro' ? `<div class="aviso" style="flex-direction:column;align-items:flex-start;gap:10px">
        <b>Primero ábrela en Safari</b><span>En iPhone solo se puede instalar desde Safari. Copia el enlace, abre Safari y pégalo en la barra de direcciones.</span>
        <button class="boton sec" type="button" data-acc="copiar">${IC.enlace}Copiar enlace</button></div>` : ''}
      ${pasos([
        ['abajo', 'compartir', 'Toca el botón Compartir', 'Es el cuadrito con una flecha hacia arriba, en la barra de abajo de Safari.'],
        ['lista', 'agregar', 'Elige “Agregar a pantalla de inicio”', 'Desliza la lista hacia abajo si no lo ves a la primera.'],
        ['arribaDer', 'ok', 'Toca “Agregar”', 'Arriba a la derecha. Listo: el ícono QP queda con tus apps.'],
      ])}
      <p class="nota">Para recibir avisos en iPhone necesitas iOS 16.4 o más nuevo y abrir QuiniPro desde el ícono.</p>`;
  } else {
    contenido = `<div class="aviso verde" style="flex-direction:column;align-items:flex-start;gap:10px"><b>Ábrela en tu celular</b>
        <span style="font-size:13px;color:var(--suave);line-height:1.5">QuiniPro está hecha para el celular. Mándate este enlace por WhatsApp, ábrelo en tu teléfono y vuelve a tocar “Instalar en mi celular”.</span>
        <button class="boton sec" type="button" data-acc="copiar">${IC.enlace}Copiar enlace</button></div>
      ${promptInstalar ? `<button class="boton sec" type="button" data-acc="instalar">Instalar también en esta computadora</button>` : ''}`;
  }
  pintar(`<div style="padding:calc(12px + env(safe-area-inset-top)) 12px 0"><a href="${S.token ? '#/' : 'javascript:history.back()'}" aria-label="Volver" style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:var(--texto)">${IC.atras}</a></div>
    <header class="cab" style="padding-top:0"><div><div class="marca"><b class="qp">QuiniPro</b></div><h1>Instalar en mi celular</h1>
      <div class="sub">${pf === 'android' ? 'Android' : pf.startsWith('ios') ? 'iPhone' : 'Computadora'} · tarda 10 segundos y no ocupa espacio</div></div></header>
    <div class="cuerpo">${pf === 'android' || pf.startsWith('ios') ? paso0 : ''}${contenido}</div>`, { nav: !!S.token });
  $app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.acc === 'copiar') await copiar(enlace, 'QuiniPro');
    if (b.dataset.acc === 'instalar' && promptInstalar) {
      promptInstalar.prompt();
      const r = await promptInstalar.userChoice.catch(() => null);
      promptInstalar = null;
      if (r && r.outcome === 'accepted') vistaInstalar();
    }
  };
}

// ------------------------------------------------------------------ súper admin

// Latido: con la app abierta y a la vista, avisa cada minuto (para "En línea" del súper admin).
function latir() { if (S.token && document.visibilityState === 'visible') api('/latido', { metodo: 'POST' }).catch(() => {}); }
setInterval(latir, 60000);
document.addEventListener('visibilitychange', latir);

// "hace 5 min", "hace 2 h", "hace 3 días"
function haceCuanto(iso) {
  if (!iso) return 'nunca';
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (m < 1) return 'hace un momento';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} día${d === 1 ? '' : 's'}`;
}

async function vistaSeguimiento(gid) {
  await asegurarYo();
  if (!S.yo.es_superadmin) return location.replace('#/');
  const pintarS = async () => {
    const d = await api(`/super/grupos/${gid}/seguimiento`);
    const enLinea = d.miembros.filter((m) => m.en_linea).length, conApp = d.miembros.filter((m) => m.app_instalada_utc).length;
    const bloqueQ = (q) => {
      const listos = q.participantes.filter((p) => p.completa).length, faltan = q.participantes.filter((p) => !p.completa);
      const estado = (p) => p.completa ? '<span class="seg-ok">Completa</span>'
        : p.picks === 0 ? '<span class="seg-no">Sin picks</span>'
        : `<span class="seg-falta">${p.faltan ? `Le falta${p.faltan === 1 ? '' : 'n'} ${p.faltan}` : ''}${p.faltan && p.falta_desempate ? ' · ' : ''}${p.falta_desempate ? 'sin marcador estelar' : ''}</span>`;
      return `<section class="tarjeta"><b style="font-size:16px">${esc(q.nombre)}</b>
        <span style="font-size:13px;color:var(--suave)"><b style="color:var(--lima)">${listos} de ${q.participantes.length}</b> completas · ${q.partidos} partidos${q.cierra_utc ? ` · el siguiente cierra ${cuando(q.cierra_utc)}` : ''}</span>
        <ul class="lista">${[...faltan, ...q.participantes.filter((p) => p.completa)].map((p) => `<li style="padding:8px 10px;min-height:44px"><span class="nom">${esc(p.nombre)}</span>${estado(p)}</li>`).join('')}</ul>
        ${faltan.length && q.cierra_utc ? `<button class="boton sec" type="button" data-recordar="${q.id}">Copiar recordatorio para los que faltan</button>` : ''}</section>`;
    };
    pintar(`<div style="padding:calc(12px + env(safe-area-inset-top)) 12px 0"><a href="#/super" aria-label="Volver al panel" style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:var(--texto)">${IC.atras}</a></div>
      <section style="padding:0 20px 14px"><h1 style="margin:0;font:700 24px 'Space Grotesk',sans-serif">${esc(d.grupo.nombre)}</h1>
        <span style="font-size:13px;color:var(--gris)">Seguimiento · solo tú lo ves</span></section>
      <div class="cuerpo">
        <div class="seg-cifras"><div><b>${d.miembros.length}</b><span>miembros</span></div><div><b>${enLinea}</b><span>en línea</span></div><div><b>${conApp}</b><span>con la app</span></div></div>
        <span class="titulo-sec">Quién ya llenó</span>
        ${d.quinielas.map(bloqueQ).join('') || '<p class="nota" style="text-align:left">No hay quinielas abiertas.</p>'}
        <span class="titulo-sec">Miembros</span>
        <ul class="lista">${d.miembros.map((m) => `<li style="padding:8px 10px;min-height:52px"><span class="nom">${esc(m.nombre)}<br><small style="color:var(--gris)">${m.en_linea ? '<b style="color:var(--lima)">En línea</b>' : `Visto ${haceCuanto(m.ultimo_acceso_utc)}`}</small></span>
          <span class="${m.app_instalada_utc ? 'seg-ok' : 'seg-no'}">${m.app_instalada_utc ? 'App instalada' : 'Sin app'}</span></li>`).join('')}</ul>
        <p class="nota">"En línea" = tiene la app abierta ahorita. "App instalada" cuenta desde el 7/12/2026: quien ya la tenía aparece en cuanto la abra desde el ícono. Solo se cuentan picks, nunca se ven cuáles.</p></div>`, { mantener: true });
    $app.onclick = async (e) => {
      const b = e.target.closest('[data-recordar]');
      if (!b) return;
      const q = d.quinielas.find((x) => x.id === +b.dataset.recordar);
      const nombres = q.participantes.filter((p) => !p.completa).map((p) => p.nombre.split(' ')[0]).join(', ');
      const texto = `Les falta llenar la quiniela "${q.nombre}": ${nombres}. El siguiente partido cierra ${cuando(q.cierra_utc)}. Entren a ${location.origin}`;
      try { await navigator.clipboard.writeText(texto); aviso('Recordatorio copiado. Pégalo en WhatsApp.'); } catch { aviso(texto); }
    };
  };
  await pintarS();
  clearInterval(S.relojSeg);
  S.relojSeg = setInterval(() => { if (location.hash === `#/super/g/${gid}`) pintarS().catch(() => {}); else clearInterval(S.relojSeg); }, 30000);
}

async function vistaSuper() {
  await asegurarYo();
  if (!S.yo.es_superadmin) return location.replace('#/');
  const [codigos, revisar, grupos, res] = await Promise.all([api('/super/codigos'), api('/super/revisar'), api('/super/grupos'), api('/super/resumen')]);
  pintar(cabecera('Súper admin', 'Solo tú ves esta pantalla.', { avatar: false }) + `<div class="cuerpo">
    <div class="seg-cifras"><div><b>${res.usuarios}</b><span>usuarios</span></div><div><b>${res.con_app}</b><span>con la app</span></div><div><b>${res.en_linea}</b><span>en línea</span></div></div>
    <span style="font-size:13px;color:var(--gris);text-align:center">${res.grupos} grupo${res.grupos === 1 ? '' : 's'} · ${res.hoy} usaron la app hoy · ${res.semana} esta semana</span>
    <section class="tarjeta"><b style="font-size:16px">Que otra persona cree su propio grupo</b>
      <span style="font-size:13px;color:var(--suave);line-height:1.5">Genera un enlace para que alguien arme un grupo <b>aparte</b> (por ejemplo, su quiniela con sus amigos). Esa persona será la dueña de su grupo. Cada enlace sirve una sola vez.</span>
      <div class="campo"><label for="nota">Nota para recordar a quién se lo diste</label><input id="nota" maxlength="80" placeholder="Ej. Grupo de mi hermano"></div>
      <button class="boton" type="button" data-acc="codigo">Generar y copiar enlace</button></section>
    <div class="aviso verde" style="flex-direction:column;align-items:flex-start;gap:4px"><b style="font-size:14px">¿Quieres dar permisos dentro de tu grupo?</b>
      <span style="font-size:13px;color:var(--suave);line-height:1.5">Eso no se hace aquí: ve a <b>Admin → Miembros y roles</b> y toca “Hacer co-admin” en la persona (primero debe entrar con tu invitación).</span></div>
    <span class="titulo-sec">Marcadores por revisar (${revisar.length})</span>
    ${revisar.map((p) => `<section class="tarjeta" data-pid="${p.id}"><div class="fila-meta"><span>${esc(p.competicion_nombre)}</span><span>${cuando(p.inicio_utc)}</span></div>
      <b>${esc(p.local)} vs ${esc(p.visitante)}</b><span style="font-size:12px;color:var(--gris)">Marcador final ${p.goles_local ?? '?'}-${p.goles_visitante ?? '?'} (con prórroga). Captura el de los 90'.</span>
      <div style="display:flex;gap:8px;align-items:center"><input type="number" min="0" max="30" aria-label="Goles local a 90'" data-gl style="width:70px;height:48px;border-radius:12px;border:1px solid var(--linea2);background:var(--sup2);color:var(--texto);font-size:18px;text-align:center">
        <span>-</span><input type="number" min="0" max="30" aria-label="Goles visitante a 90'" data-gv style="width:70px;height:48px;border-radius:12px;border:1px solid var(--linea2);background:var(--sup2);color:var(--texto);font-size:18px;text-align:center">
        <button class="boton" type="button" data-guardar="${p.id}" style="width:auto">Guardar</button>
        <button class="boton sec" type="button" data-anular="${p.id}" style="width:auto">Anular</button></div></section>`).join('') || '<p class="nota" style="text-align:left">Nada por revisar.</p>'}
    <span class="titulo-sec">Grupos (${grupos.length})</span>
    <ul class="lista">${grupos.map((g) => `<li style="padding:10px"><span class="nom"><a href="#/g/${g.id}/admin" style="color:var(--texto)">${esc(g.nombre)}</a><br><small style="color:var(--gris)">${g.miembros} miembros · dueño: ${esc(g.dueno || '—')}</small></span>
      <a class="boton sec" href="#/super/g/${g.id}" style="width:auto;min-height:44px;font-size:13px;padding:0 12px">Seguimiento</a>
      <a class="boton sec" href="#/g/${g.id}/admin" style="width:auto;min-height:40px;font-size:13px;padding:0 16px">Abrir</a>
      <button class="boton sec" type="button" data-borrar-g="${g.id}" style="width:auto;min-height:40px;font-size:13px;color:var(--baja)">Borrar</button></li>`).join('') || '<li><span class="nom" style="color:var(--gris)">Sin grupos</span></li>'}</ul>
    <span class="titulo-sec">Enlaces que has generado</span>
    <ul class="lista">${codigos.map((c) => `<li style="padding:10px"><span class="nom">${esc(c.nota || 'Sin nota')}<br><small style="color:var(--gris)">${c.usado_por ? 'Usado por ' + esc(c.usado_por) : 'Sin usar'}</small></span>
      ${c.usado_por ? '' : `<button class="boton sec" type="button" data-copiar="${esc(c.codigo)}" style="width:auto;min-height:40px;font-size:13px">Copiar</button>
        <button class="boton sec" type="button" data-cancelar="${esc(c.codigo)}" style="width:auto;min-height:40px;font-size:13px;color:var(--baja)">Cancelar</button>`}</li>`).join('') || '<li><span class="nom" style="color:var(--gris)">Aún no generas ninguno</span></li>'}</ul></div>`);
  $app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.acc === 'codigo') {
        const r = await api('/super/codigos', { metodo: 'POST', datos: { nota: document.getElementById('nota').value || null } });
        await copiar(`${location.origin}/#/crear/${r.codigo}`, 'Crea tu grupo en QuiniPro');
        vistaSuper();
      } else if (b.dataset.cancelar) {
        if (!confirmado(b)) return;
        await api(`/super/codigos/${b.dataset.cancelar}`, { metodo: 'DELETE' });
        aviso('Enlace cancelado: ya no sirve.'); vistaSuper();
      } else if (b.dataset.borrarG) {
        if (!confirmado(b)) return;
        await api(`/grupos/${b.dataset.borrarG}`, { metodo: 'DELETE' });
        aviso('Grupo borrado con todas sus quinielas.'); vistaSuper();
      } else if (b.dataset.copiar) await copiar(`${location.origin}/#/crear/${b.dataset.copiar}`, 'Crea tu grupo en QuiniPro');
      else if (b.dataset.guardar) {
        const t = b.closest('section');
        const gl = t.querySelector('[data-gl]').value, gv = t.querySelector('[data-gv]').value;
        if (gl === '' || gv === '') return aviso('Captura ambos goles.');
        await api(`/super/partidos/${b.dataset.guardar}`, { metodo: 'PUT', datos: { estado: 'final', goles_local_90: +gl, goles_visitante_90: +gv } });
        aviso('Marcador guardado y tablas recalculadas.'); vistaSuper();
      } else if (b.dataset.anular) {
        if (!confirmado(b)) return;
        await api(`/super/partidos/${b.dataset.anular}`, { metodo: 'PUT', datos: { estado: 'cancelado' } });
        aviso('Partido anulado.'); vistaSuper();
      }
    } catch (err) { aviso(err.message); }
  };
}

// ------------------------------------------------------------------ arranque

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
(async () => {
  const c = new URLSearchParams(location.search).get('c');
  if (c) {
    history.replaceState(null, '', '/' + location.hash);
    try { const r = await api('/acceso/canjear', { metodo: 'POST', datos: { codigo: c } }); guardarToken(r.token); S.yo = null; localStorage.removeItem('qp_invitacion'); }
    catch (err) { if (!S.token) aviso(err.message); }
  }
  iconoConAcceso();
  navegar();
})();
