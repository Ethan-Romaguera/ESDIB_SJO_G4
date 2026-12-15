// ============================================================
//  RONA · lógica de la web
//  Los datos (puntos, productos, reto, usuario y donaciones) vienen
//  de la API /api/rona del servidor (MongoDB + Azure Blob Storage).
// ============================================================
const contenido = document.querySelector('#contenido');
const barra = document.querySelector('.dock');
const ventana = document.querySelector('#info-dialog');
const API = '/api/rona';
const CLAVE_TOKEN = 'rona-token';

let productos = {};
let puntos = {};
let reto = null;
let sesion = null;          // { usuario, intenciones, recibidas, medallas, recordatorio }
let misDonaciones = null;   // se cargan solo en las páginas que las necesitan
let posicionAnterior = 0, aviso;

// ---------- Utilidades ----------
function textoSeguro(t){return String(t ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");}
function paginaActual(){return document.body.dataset.page || 'inicio';}
function parametro(n){return new URLSearchParams(location.search).get(n);}
function existeProducto(id){return Object.prototype.hasOwnProperty.call(productos, id);}
function idActual(){const id=parametro('id');return existeProducto(id)?id:Object.keys(productos)[0];}
function mostrarAviso(m){const caja=document.querySelector('.toast');if(!caja)return;caja.textContent=m;caja.classList.add('visible');clearTimeout(aviso);aviso=setTimeout(()=>caja.classList.remove('visible'),3500);}
function token(){try{return localStorage.getItem(CLAVE_TOKEN);}catch(e){return null;}}
function guardarToken(t){try{t?localStorage.setItem(CLAVE_TOKEN,t):localStorage.removeItem(CLAVE_TOKEN);}catch(e){}}

// Llamada a la API (JSON o FormData) con el token de sesión
async function api(ruta, opciones = {}){
  const headers = { ...(opciones.headers || {}) };
  const t = token();
  if (t) headers.Authorization = 'Bearer ' + t;
  let body = opciones.body;
  if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  const res = await fetch(API + ruta, { ...opciones, headers, body });
  let datos = null;
  try { datos = await res.json(); } catch(e) {}
  if (res.status === 401 && ruta !== '/login') { guardarToken(null); sesion = null; }
  if (!res.ok) { const err = new Error(datos?.error || 'Error ' + res.status); err.status = res.status; throw err; }
  return datos;
}

// ---------- Carga inicial ----------
async function cargarDatos(){
  const d = await api('/datos');
  productos = d.productos; puntos = d.puntos; reto = d.reto;
  if (token()) {
    try { sesion = await api('/me'); } catch(e) { sesion = null; }
  }
}

async function cargarMisDonaciones(){
  if (!sesion) return [];
  if (!misDonaciones) misDonaciones = await api('/donaciones');
  return misDonaciones;
}

// ---------- Plantillas {{campo}} ----------
async function rellenarCampos(){
  const pagina = paginaActual(), id = idActual(), p = productos[id];
  const campos = {};
  if (p) Object.assign(campos, {
    productId: id, productName: p.nombre, entity: puntos[p.punto]?.nombre || '', missing: p.faltanTexto,
    progress: p.progreso, unit: p.unidad, requirements: p.requisitos, productIcon: p.imagen || '/img/ilustraciones/producto.svg',
    pointAddress: puntos[p.punto] ? `${puntos[p.punto].calle} · ${puntos[p.punto].cp} ${puntos[p.punto].municipio}` : ''
  });
  if (sesion) {
    Object.assign(campos, {
      username: sesion.usuario, intentions: sesion.intenciones, received: sesion.recibidas, medals: sesion.medallas,
      receivedSummary: sesion.recibidas === 1 ? '1 entrega confirmada' : sesion.recibidas + ' entregas confirmadas',
      firstBadgeClass: sesion.recibidas > 0 ? '' : 'locked',
      firstBadgeDescription: sesion.recibidas > 0 ? 'Desbloqueada' : 'Confirma tu primera entrega'
    });
  }
  let ultima = null;
  if (pagina === 'seguimiento' && sesion) {
    const lista = await cargarMisDonaciones();
    ultima = lista.find(d => d.id === parametro('donacion')) || lista[0] || null;
    if (ultima) {
      const pd = productos[ultima.producto];
      Object.assign(campos, {
        productName: pd?.nombre || ultima.producto,
        quantityLabel: ultima.cantidad + ' ' + (pd?.unidad || ''),
        reference: ultima.referencia,
        receivedClass: ultima.estado === 'recibida' ? 'done' : '',
        receivedState: ultima.estado === 'recibida' ? 'Recibida por el punto' : 'Pendiente de recepción'
      });
    }
  }
  let html = contenido.innerHTML;
  for (const [k, v] of Object.entries(campos)) html = html.replaceAll('{{' + k + '}}', textoSeguro(v));
  contenido.innerHTML = html;
  // imágenes cuyo src llega de la BD (así no se pide "{{productIcon}}" al servidor)
  document.querySelectorAll('[data-campo-src]').forEach(img => { if (campos[img.dataset.campoSrc]) img.src = campos[img.dataset.campoSrc]; });

  const form = document.querySelector('#donation-form');
  if (form) form.dataset.product = id;
  const reminder = document.querySelector('#reminder');
  if (reminder) reminder.checked = Boolean(sesion?.recordatorio);
  if (pagina === 'seguimiento') mostrarSeguimiento(ultima);
  document.title = 'RONA · ' + pagina;
}

// ---------- Navegación: estado activo y "Iniciar sesión / usuario" ----------
function actualizarNavegacion(){
  const pagina = paginaActual();
  let seleccionada = pagina;
  if (['campana','preparar','seguimiento'].includes(pagina)) seleccionada = 'donar';
  if (pagina === 'recompensas') seleccionada = 'logros';
  for (const a of document.querySelectorAll('[data-nav]')) {
    a.removeAttribute('aria-current');
    if (a.dataset.nav === seleccionada) a.setAttribute('aria-current', 'page');
  }
  const perfil = document.querySelector('[data-nav="perfil"]');
  if (perfil) {
    const texto = sesion ? sesion.usuario : 'Iniciar sesión';
    perfil.setAttribute('aria-label', texto);
    const span = perfil.querySelector('.sr-only');
    if (span) span.textContent = texto;
  }
}

// ---------- Formulario de inicio de sesión (reutilizable) ----------
function htmlLogin(titulo, texto){
  return `<section class="card login-card">
    <h2>${textoSeguro(titulo)}</h2>
    <p class="subtitle">${textoSeguro(texto)}</p>
    <form id="login-form" class="form-rona" novalidate>
      <label for="login-usuario">Usuario</label>
      <input id="login-usuario" name="usuario" autocomplete="username" required>
      <label for="login-password">Contraseña</label>
      <input id="login-password" name="password" type="password" autocomplete="current-password" required>
      <p class="form-error" id="login-error" role="alert" hidden></p>
      <button class="button block" type="submit">Iniciar sesión</button>
    </form>
  </section>`;
}

// ---------- Páginas ----------
function tarjetaProducto(id, p){
  const info = p.paginaInfo || ('campana.html?id=' + encodeURIComponent(id));
  return `<article class="card" data-category="${textoSeguro(p.categoria)}">
    <div class="product-top">
      <span class="product-icon"><img src="${textoSeguro(p.imagen || '/img/ilustraciones/producto.svg')}" alt="" width="32" height="38"></span>
      <div><h3>${textoSeguro(p.nombre)}</h3><small>${textoSeguro(p.faltanTexto)} pendientes</small></div>
    </div>
    <div class="progress" role="progressbar" aria-label="Objetivo de campaña recibido" aria-valuenow="${p.progreso}" aria-valuemin="0" aria-valuemax="100"><span style="width:${p.progreso}%"></span></div>
    <p class="meta">${p.progreso} % del objetivo recibido · ${textoSeguro(puntos[p.punto]?.municipio || '')}</p>
    <a class="button secondary block" href="${textoSeguro(info)}">Más información →</a>
    <a class="button block" href="campana.html?id=${encodeURIComponent(id)}" style="margin-top:8px">Ver campaña →</a>
  </article>`;
}

function pintarInicio(){
  const caja = document.querySelector('#necesidad-destacada');
  if (caja) {
    // La campaña con menos progreso es la que "hace falta hoy"
    const [id, p] = Object.entries(productos).sort((a, b) => a[1].progreso - b[1].progreso)[0] || [];
    if (p) {
      const pt = puntos[p.punto];
      caja.innerHTML = `<small>${textoSeguro((pt?.nombre || '') + ' · ' + (pt?.municipio || ''))}</small>
        <h3 style="margin-top:9px">${textoSeguro(p.nombre)}</h3>
        <p style="margin-bottom:0">Se necesitan ${textoSeguro(p.faltanTexto)}</p>
        <div class="progress" role="progressbar" aria-label="Objetivo de campaña recibido" aria-valuenow="${p.progreso}" aria-valuemin="0" aria-valuemax="100"><span style="width:${p.progreso}%"></span></div>
        <a class="button block" href="campana.html?id=${encodeURIComponent(id)}">Ver campaña →</a>`;
    }
  }
  pintarReto();
}

function pintarReto(){
  if (!reto) return;
  const pct = Math.min(100, Math.round(reto.actual / reto.objetivo * 100));
  document.querySelectorAll('[data-reto="titulo"]').forEach(e => e.textContent = `${reto.actual} de ${reto.objetivo} kits de higiene`);
  document.querySelectorAll('[data-reto="texto"]').forEach(e => e.textContent = `${reto.actual} kits completos. ${reto.descripcion}`);
  document.querySelectorAll('[data-reto="barra"]').forEach(e => e.style.width = pct + '%');
}

function pintarDonar(){
  const lista = document.querySelector('#product-list');
  if (lista) lista.innerHTML = Object.entries(productos).map(([id, p]) => tarjetaProducto(id, p)).join('');
  const caja = document.querySelector('#donar-form-caja');
  if (!caja) return;
  if (!sesion) {
    caja.innerHTML = htmlLogin('Inicia sesión para donar', 'Tu donación se guardará en tu perfil y sumará a las estadísticas.');
    return;
  }
  const preseleccion = existeProducto(parametro('id')) ? parametro('id') : '';
  const opciones = Object.entries(productos).map(([id, p]) =>
    `<option value="${textoSeguro(id)}" ${id === preseleccion ? 'selected' : ''}>${textoSeguro(p.nombre)} · ${textoSeguro(p.unidad)} (faltan ${textoSeguro(p.faltanTexto)})</option>`).join('');
  caja.innerHTML = `<form id="form-donar" class="card form-rona" enctype="multipart/form-data" novalidate>
      <h2>Haz tu donación</h2>
      <p class="subtitle">Donando como <strong>${textoSeguro(sesion.usuario)}</strong></p>
      <label for="donar-producto">¿Qué vas a donar?</label>
      <select id="donar-producto" name="producto" required>
        <option value="">Elige un producto</option>${opciones}
      </select>
      <label for="donar-cantidad">Cantidad</label>
      <input id="donar-cantidad" name="cantidad" type="number" min="1" max="100" value="1" required>
      <label for="donar-horario">Franja de entrega</label>
      <select id="donar-horario" name="horario" required>
        <option value="">Selecciona una franja</option>
        <option value="mañana">Mañana · 10:00–12:00</option>
        <option value="tarde">Tarde · 16:00–18:00</option>
      </select>
      <label for="donar-nota">Nota para el punto <span class="opcional">(opcional)</span></label>
      <textarea id="donar-nota" name="nota" rows="3" maxlength="300" placeholder="Ej.: llevaré 2 envases de 1 L"></textarea>
      <label for="donar-foto">Foto del producto <span class="opcional">(opcional · se guarda en Azure)</span></label>
      <input id="donar-foto" name="foto" type="file" accept="image/png,image/jpeg,image/webp">
      <p class="form-error" id="donar-error" role="alert" hidden></p>
      <button class="button block" type="submit">Donar</button>
    </form>`;
}

function pintarPerfil(){
  if (sesion) return; // la plantilla del HTML ya muestra "Hola, usuario"
  contenido.innerHTML = `<h1>Tu pequeño gran recorrido.</h1>` +
    htmlLogin('Iniciar sesión', 'Entra con tu usuario para ver tus donaciones, medallas y estadísticas.');
}

function pintarLogros(){
  if (sesion) return;
  const resumen = document.querySelector('.card.update');
  if (resumen) resumen.innerHTML = `<h2>Inicia sesión para ver tus logros</h2><p><a href="perfil.html">Iniciar sesión →</a></p>`;
  document.querySelectorAll('.badge p').forEach(p => { if (p.textContent.includes('{{')) p.textContent = 'Confirma tu primera entrega'; });
  document.querySelectorAll('.badge').forEach(b => { b.className = b.className.replace('{{firstBadgeClass}}', 'locked'); });
}

function mostrarSeguimiento(d){
  if (!sesion) {
    contenido.innerHTML = '<h1>La ayuda está en marcha.</h1>' + htmlLogin('Inicia sesión', 'Para ver el seguimiento de tus donaciones.');
    return;
  }
  if (!d) {
    contenido.innerHTML = '<h1>Aquí empieza tu recorrido.</h1><p>Haz una donación para ver su seguimiento.</p><a class="button" href="donar.html#donar-form-caja">Donar →</a>';
    return;
  }
  let boton;
  if (d.estado === 'recibida') { boton = document.createElement('a'); boton.href = 'logros.html'; boton.className = 'button block yellow'; boton.textContent = 'Ver mi medalla →'; }
  else { boton = document.createElement('button'); boton.id = 'simulate-receipt'; boton.dataset.donacion = d.id; boton.className = 'button block'; boton.textContent = 'Simular recepción de esta aportación'; }
  const pasos = contenido.querySelector('.timeline'); if (pasos) pasos.insertAdjacentElement('afterend', boton);
  if (d.foto) {
    const tarjeta = contenido.querySelector('.card');
    if (tarjeta) tarjeta.insertAdjacentHTML('beforeend', `<img class="donacion-foto" src="${textoSeguro(d.foto)}" alt="Foto de la donación">`);
  }
}

// ---------- Carrusel ----------
let slideActual = 0;
let slideTimer = null;
let slideOriginalHTML = null;
let slideAnimating = false;

function obtenerHTMLSlide(n){
  if(n === 0) return slideOriginalHTML;
  const t = document.querySelector('#slide-' + n);
  return t ? t.innerHTML : null;
}

function cambiarNoticia(n, opts){
  const carrusel = document.querySelector('#carousel-slide');
  if(!carrusel || slideAnimating) return;
  n = ((Number(n) % 3) + 3) % 3;
  if(n === slideActual && !opts?.force) return;
  if(slideOriginalHTML === null) slideOriginalHTML = carrusel.innerHTML;
  const html = obtenerHTMLSlide(n);
  if(!html) return;
  const currentHero = carrusel.querySelector('.hero');
  const marcar = () => document.querySelectorAll('[data-slide]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.slide) === n)));
  if(!currentHero){ carrusel.innerHTML = html; slideActual = n; marcar(); return; }
  slideAnimating = true;
  carrusel.classList.add('is-animating');
  currentHero.classList.add('slide-out-left');
  const onOutEnd = () => {
    carrusel.innerHTML = html;
    const nextHero = carrusel.querySelector('.hero');
    if(nextHero){
      nextHero.classList.add('slide-in-right');
      nextHero.addEventListener('animationend', () => {
        nextHero.classList.remove('slide-in-right');
        carrusel.classList.remove('is-animating');
        slideAnimating = false;
      }, { once: true });
    } else { carrusel.classList.remove('is-animating'); slideAnimating = false; }
  };
  currentHero.addEventListener('animationend', onOutEnd, { once: true });
  setTimeout(() => { if(slideAnimating){ carrusel.innerHTML = html; carrusel.classList.remove('is-animating'); slideAnimating = false; } }, 520);
  slideActual = n;
  marcar();
  if(opts?.user) reiniciarAutoplayCarrusel();
}
function reiniciarAutoplayCarrusel(){
  clearInterval(slideTimer);
  if(paginaActual() !== 'inicio' || !document.querySelector('#carousel-slide')) return;
  slideTimer = setInterval(() => cambiarNoticia((slideActual + 1) % 3), 3000);
}
function iniciarCarrusel(){
  const carrusel = document.querySelector('#carousel-slide');
  if(!carrusel) return;
  if(slideOriginalHTML === null) slideOriginalHTML = carrusel.innerHTML;
  slideActual = 0;
  reiniciarAutoplayCarrusel();
}

// ---------- Donar: filtros y cantidad ----------
function filtrarProductos(cat){
  document.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===cat)));
  document.querySelectorAll('[data-category]').forEach(t=>t.hidden=cat!=='Todo'&&t.dataset.category!==cat);
}
function cambiarCantidad(c){
  const o=document.querySelector('#quantity');if(!o)return;
  o.textContent=Math.max(1,Math.min(100,Number(o.textContent)+c));
}

// ---------- Mapa (Leaflet + teselas Esri World Street Map) ----------
const marcadores = {};
let mapa = null;
function mostrarPuntos(busqueda, seleccionado){
  const lista=document.querySelector('#point-list');if(!lista)return;
  const palabra=busqueda.toLowerCase().trim();let html='';
  for(const id in productos){
    const p=productos[id],pt=puntos[p.punto];if(!pt)continue;
    const txt=(p.nombre+' '+pt.nombre+' '+p.categoria+' '+pt.calle+' '+pt.cp+' '+pt.municipio).toLowerCase();
    let mostrar=txt.includes(palabra);if(seleccionado)mostrar=p.punto===seleccionado;
    if(mostrar)html+=`<article class="card point-card"><small>${textoSeguro(p.categoria)} · ${textoSeguro(pt.municipio)}</small><h3>${textoSeguro(pt.nombre)}</h3><p class="point-address">${textoSeguro(pt.calle)}<br>${textoSeguro(pt.cp)} ${textoSeguro(pt.municipio)} · Mallorca</p><p>Necesita: ${textoSeguro(p.nombre)} · faltan ${textoSeguro(p.faltanTexto)}</p><a class="button secondary block" href="campana.html?id=${encodeURIComponent(id)}">Consultar campaña →</a></article>`;
  }
  lista.innerHTML=html||'<p>No hay puntos con esa búsqueda.</p>';
  marcarPin(seleccionado);
}
function marcarPin(seleccionado){
  for(const [id,m] of Object.entries(marcadores)){const el=m.getElement();if(el)el.classList.toggle('is-active',id===seleccionado);}
}
function popupPunto(id){
  const pt=puntos[id];
  let lista='';
  for(const [pid,p] of Object.entries(productos)) if(p.punto===id) lista+=`<li><a href="campana.html?id=${encodeURIComponent(pid)}">${textoSeguro(p.nombre)} →</a></li>`;
  return `<div class="map-popup"><strong>${textoSeguro(pt.nombre)}</strong><span>${textoSeguro(pt.calle)}</span><span>${textoSeguro(pt.cp)} ${textoSeguro(pt.municipio)}</span><span>Mallorca · Illes Balears</span><p>Necesita:</p><ul>${lista}</ul></div>`;
}
function iniciarMapa(){
  const caja=document.querySelector('#mapa-real');
  if(!caja)return;
  if(typeof L==='undefined'){caja.innerHTML='<p class="map-error">No se ha podido cargar el mapa.</p>';return;}
  mapa=L.map(caja,{scrollWheelZoom:false});
  mapa.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',{
    maxZoom:19,
    attribution:'Teselas &copy; <a href="https://www.esri.com">Esri</a> · Fuentes: Esri, HERE, Garmin, &copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(mapa);
  const limites=[];
  for(const [id,pt] of Object.entries(puntos)){
    const icono=L.divIcon({className:'map-pin',html:'<span><b>'+pt.num+'</b></span>',iconSize:[40,40],iconAnchor:[20,46],popupAnchor:[0,-22]});
    const m=L.marker([pt.lat,pt.lng],{icon:icono,title:pt.nombre+' · '+pt.municipio,keyboard:true}).addTo(mapa);
    m.bindPopup(popupPunto(id));
    m.on('click',()=>{const s=document.querySelector('#point-search');if(s)s.value='';mostrarPuntos('',id);});
    marcadores[id]=m;limites.push([pt.lat,pt.lng]);
  }
  if(limites.length) mapa.fitBounds(limites,{padding:[50,50]});
}

// ---------- Eventos ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if(!b) return;
  if (b.dataset.slide !== undefined) cambiarNoticia(Number(b.dataset.slide), {user:true});
  else if (b.dataset.filter) filtrarProductos(b.dataset.filter);
  else if (b.dataset.qty) cambiarCantidad(Number(b.dataset.qty));
  else if (b.classList.contains('close-dialog')) ventana.close();
  else if (b.id === 'simulate-receipt') {
    b.disabled = true;
    try { await api('/donaciones/' + encodeURIComponent(b.dataset.donacion) + '/recibir', { method: 'POST' }); location.reload(); }
    catch (err) { b.disabled = false; mostrarAviso(err.message); }
  }
  else if (b.id === 'logout') {
    try { await api('/logout', { method: 'POST' }); } catch(err) {}
    guardarToken(null); location.href = 'perfil.html';
  }
});

document.addEventListener('submit', async e => {
  const form = e.target;

  // Inicio de sesión
  if (form.id === 'login-form') {
    e.preventDefault();
    const error = form.querySelector('#login-error');
    const datos = Object.fromEntries(new FormData(form));
    const boton = form.querySelector('[type="submit"]');
    boton.disabled = true; error.hidden = true;
    try {
      const r = await api('/login', { method: 'POST', body: datos });
      guardarToken(r.token);
      location.reload();
    } catch (err) {
      error.textContent = err.message; error.hidden = false; boton.disabled = false;
    }
    return;
  }

  // Formulario de la página Donar
  if (form.id === 'form-donar') {
    e.preventDefault();
    const error = form.querySelector('#donar-error');
    error.hidden = true;
    if (!form.reportValidity()) return;
    const boton = form.querySelector('[type="submit"]');
    boton.disabled = true; boton.textContent = 'Enviando…';
    try {
      const r = await api('/donaciones', { method: 'POST', body: new FormData(form) });
      if (r.aviso) try { sessionStorage.setItem('rona-aviso', r.aviso); } catch(x) {}
      location.href = 'seguimiento.html?donacion=' + encodeURIComponent(r.donacion.id);
    } catch (err) {
      error.textContent = err.message; error.hidden = false;
      boton.disabled = false; boton.textContent = 'Donar';
    }
    return;
  }

  // Formulario de "Preparar mi aportación" (desde una campaña)
  if (form.id === 'donation-form') {
    e.preventDefault();
    if (!form.reportValidity()) return;
    if (!sesion) { location.href = 'perfil.html'; return; }
    const fd = new FormData();
    fd.append('producto', form.dataset.product);
    fd.append('cantidad', document.querySelector('#quantity')?.textContent || '1');
    fd.append('horario', document.querySelector('#delivery')?.value || '');
    try {
      const r = await api('/donaciones', { method: 'POST', body: fd });
      location.href = 'seguimiento.html?donacion=' + encodeURIComponent(r.donacion.id);
    } catch (err) { mostrarAviso(err.message); }
  }
});

document.addEventListener('input', e => { if (e.target.id === 'point-search') mostrarPuntos(e.target.value, ''); });
document.addEventListener('change', async e => {
  if (e.target.id === 'reminder') {
    try { await api('/me', { method: 'PATCH', body: { recordatorio: e.target.checked } }); mostrarAviso('Preferencia guardada.'); }
    catch (err) { mostrarAviso(err.message); }
  }
});
window.addEventListener('scroll', () => {
  if (!barra) return;
  const pos = Math.max(0, window.scrollY);
  if (pos < 50) { barra.classList.remove('compact'); posicionAnterior = pos; }
  else if (pos > posicionAnterior + 16) { barra.classList.add('compact'); posicionAnterior = pos; }
  else if (pos < posicionAnterior - 16) { barra.classList.remove('compact'); posicionAnterior = pos; }
}, { passive: true });

// ---------- Arranque ----------
(async function iniciar(){
  try {
    await cargarDatos();
  } catch (err) {
    contenido.innerHTML = `<h1>Sin conexión con el servidor</h1>
      <p>No se han podido cargar los datos de la base de datos (${textoSeguro(err.message)}).</p>
      <p>Arranca el servidor con <code>npm start</code> y abre <a href="http://localhost:4000">http://localhost:4000</a>.</p>`;
    document.body.classList.remove('cargando');
    return;
  }
  const pagina = paginaActual();
  if (pagina === 'perfil') pintarPerfil();
  if (pagina === 'logros') pintarLogros();
  await rellenarCampos();
  actualizarNavegacion();
  if (pagina === 'inicio') pintarInicio();
  if (pagina === 'comunidad') pintarReto();
  if (pagina === 'donar') pintarDonar();
  if (pagina === 'mapa') { iniciarMapa(); mostrarPuntos('', 'centro'); }
  document.body.classList.remove('cargando');
  iniciarCarrusel();
  try { const a = sessionStorage.getItem('rona-aviso'); if (a) { sessionStorage.removeItem('rona-aviso'); mostrarAviso(a); } } catch(e) {}
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
})();
