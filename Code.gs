/**
 * PADRÓN SINDICAL — Backend (Google Apps Script)
 * Sindicato de Taxistas Lázaro Cárdenas del Río
 *
 * Instalación (ver README):
 *  1. Pega este archivo en Extensiones > Apps Script.
 *  2. Servicios (+) > "Drive API" > Agregar   (para leer la INE automáticamente).
 *  3. Ejecuta la función `autorizar` una vez y acepta los permisos.
 *  4. Implementar > Administrar implementaciones > ✏️ > Nueva versión.
 */

const SHEET_NAME = 'Socios';
const HEADERS = [
  'id', 'numero', 'nombre', 'telefono', 'direccion',
  'calle', 'numExt', 'numInt', 'colonia', 'cp', 'municipio', 'estado',
  'nacimiento', 'concesion',
  'curp', 'claveElector', 'ineEstado', 'ineFrenteId', 'ineReversoId',
  'fotoThumb', 'fotoId', 'creado', 'actualizado', 'extras', 'creadoPor'
];
// Copias ligeras de la INE (para mostrarlas rápido) en una pestaña aparte, así la lista de socios no se hace pesada
const MINI_SHEET = 'INE_vista';

// Administrador INICIAL. Solo se usa si todavía no existe ningún usuario: `autorizar` lo crea con una
// contraseña temporal aleatoria (se ve en el registro de ejecución) que debe cambiarse al entrar.
// Aquí NO se escriben contraseñas.
const ADMIN_INICIAL = 'gael';
// El usuario se escribe sin importar mayúsculas (Tomas = tomas); la contraseña SÍ distingue mayúsculas.

// --- Seguridad ---
const MIN_CLAVE = 10;                 // largo mínimo de contraseña
const MAX_INTENTOS = 5;               // intentos fallidos antes de bloquear
const MIN_BLOQUEO = 15;               // minutos de bloqueo
const ITER_HASH = 1000;               // vueltas del cifrado de contraseñas
const BITACORA = 'Bitacora';          // pestaña oculta con el registro de cambios

// --- Roles (de menor a mayor). Cada rol puede todo lo del anterior, más algo ---
//  capturista: da de alta socios; ve y corrige solo lo que capturó en las últimas 24 h
//  consulta:   además ve todo el padrón (sin INE)
//  supervisor: además edita cualquier socio y ve/verifica INE
//  admin:      además borra socios e invita/administra capturistas, consultas y supervisores
//  propietario: además nombra y quita administradores y es el único que ve la bitácora (solo uno; se recupera con `rescatePropietario`)
const ROLES = ['capturista', 'consulta', 'supervisor', 'admin', 'propietario'];
const HORAS_CORRECCION = 24;          // tiempo para corregir lo que uno mismo capturó
const HORAS_INVITACION = 24;          // vigencia de una invitación

const SESSION_HOURS = 6;                                  // máximo 6 h (límite de Google)
const INE_FOLDER = 'Padrón Sindical - INE (privado)';  // carpeta privada en tu Drive

/* ================= Hoja ================= */

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  const cols = Math.max(sh.getLastColumn(), 1);
  const current = sh.getLastRow() ? sh.getRange(1, 1, 1, cols).getValues()[0].map(String).filter(String) : [];
  if (current.join() !== HEADERS.join()) migrate_(sh, current);
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('FOTOS_APARTE')) { moverFotos_(sh); props.setProperty('FOTOS_APARTE', '1'); }
  return sh;
}

// Reacomoda columnas de versiones anteriores sin perder datos
function migrate_(sh, old) {
  const data = sh.getLastRow() > 1 && old.length ? sh.getRange(2, 1, sh.getLastRow() - 1, old.length).getValues() : [];
  const rows = data.filter(r => r[0] !== '').map(r => HEADERS.map(h => {
    const i = old.indexOf(h);
    return i >= 0 ? String(r[i]) : '';
  }));
  sh.clear();
  if (sh.getMaxColumns() < HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), HEADERS.length - sh.getMaxColumns());
  sh.getRange(1, 1, sh.getMaxRows(), HEADERS.length).setNumberFormat('@');
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
    .setFontWeight('bold').setBackground('#e0457b').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  if (rows.length) sh.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
  migrarTelefono_(sh);
}

// Si antes existía un campo personalizado de teléfono, pasa sus datos a la columna fija y lo quita
function migrarTelefono_(sh) {
  const campos = campos_();
  const c = campos.find(x => /tel[eé]f/i.test(x.etiqueta));
  if (!c) return;
  readAll_(sh).forEach(x => {
    let ex = {};
    try { ex = JSON.parse(x.o.extras || '{}'); } catch (e) {}
    if (ex[c.id]) {
      if (!x.o.telefono) x.o.telefono = String(ex[c.id]).replace(/\D/g, '').slice(-10);
      delete ex[c.id];
      x.o.extras = JSON.stringify(ex);
      writeRow_(sh, x.row, x.o);
    }
  });
  PropertiesService.getScriptProperties().setProperty('CAMPOS', JSON.stringify(campos.filter(x => x.id !== c.id)));
}

function readAll_(sh) {
  const v = sh.getDataRange().getValues();
  v.shift();
  return v.map((r, i) => ({ row: i + 2, o: toObj_(r) })).filter(x => x.o.id);
}

function toObj_(r) {
  const o = {};
  HEADERS.forEach((h, i) => {
    const val = r[i];
    o[h] = val instanceof Date ? Utilities.formatDate(val, 'GMT', 'yyyy-MM-dd') : (val === undefined || val === null ? '' : String(val));
    if (o[h].charAt(0) === "'") o[h] = o[h].slice(1);   // apóstrofo de protección contra fórmulas
  });
  // Si Sheets convirtió el C.P. en número, recupera el cero inicial (02160, no 2160)
  if (/^\d{1,4}$/.test(o.cp)) o.cp = ('0000' + o.cp).slice(-5);
  return o;
}

// Escribe la fila como TEXTO para que Sheets no quite ceros (C.P., número de socio) ni cambie fechas
function writeRow_(sh, row, o) {
  const rg = sh.getRange(row, 1, 1, HEADERS.length);
  rg.setNumberFormat('@');
  rg.setValues([HEADERS.map(h => seguro_(o[h]))]);
}
// Un texto que empieza con "=" Sheets lo trataría como fórmula: se guarda con apóstrofo para que quede como texto
function seguro_(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /^[=+@]/.test(s) || /^-[^\d]/.test(s) ? "'" + s : s;
}

// Lo que se envía a la página (sin los IDs de los archivos privados)
function publicObj_(o) {
  const p = Object.assign({}, o);
  p.ineFrente = !!o.ineFrenteId;
  p.ineReverso = !!o.ineReversoId;
  delete p.ineFrenteId;
  delete p.ineReversoId;
  return p;
}

/* ================= Utilidades ================= */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function clean_(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}
function norm_(v) {
  return clean_(v).toUpperCase().replace(/[\s-]/g, '');
}
function blobFrom_(dataUrl, name) {
  const v = String(dataUrl || '');
  if (!IMG_RE.test(v)) throw new Error('Formato de imagen no válido.');
  if (v.length > 2000000) throw new Error('La imagen es demasiado pesada.');
  const m = /^data:(image\/\w+);base64,(.+)$/.exec(v);
  return Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], (name || 'imagen') + '.jpg');
}

/* ================= Sesión ================= */

// --- Usuarios guardados (contraseñas cifradas con sal) ---
function hex_(bytes) { return bytes.map(x => ('0' + (x & 255).toString(16)).slice(-2)).join(''); }
// Versión anterior (una sola vuelta de SHA-256). Solo se usa para validar contraseñas viejas y migrarlas.
function hash_(pass, salt) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + pass, Utilities.Charset.UTF_8));
}
// Versión 2: HMAC-SHA256 repetido ITER_HASH veces (mucho más lento de adivinar por fuerza bruta)
function hash2_(pass, salt) {
  let h = Utilities.computeHmacSha256Signature(String(pass), salt, Utilities.Charset.UTF_8);
  for (let i = 1; i < ITER_HASH; i++) h = Utilities.computeHmacSha256Signature(h, Utilities.newBlob(salt).getBytes());
  return hex_(h);
}
function claveOk_(rec, pass) {
  const h = rec.v === 2 ? hash2_(pass, rec.salt) : hash_(pass, rec.salt);
  return iguales_(h, rec.hash);
}
function iguales_(a, b) {   // comparación de tiempo constante
  a = String(a); b = String(b);
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
function ponerClave_(rec, pass) { rec.salt = Utilities.getUuid(); rec.v = 2; rec.hash = hash2_(pass, rec.salt); }

const CLAVES_COMUNES = ['1234567890', '0123456789', 'contraseña', 'contrasena', 'password', 'qwertyuiop', 'sindicato', 'taxistas', 'registro', 'socios', 'admin'];
// Regla de contraseñas: mínimo MIN_CLAVE caracteres, con letras y números, que no contenga el usuario ni palabras obvias
function politica_(user, pass) {
  const p = String(pass || ''), low = p.toLowerCase();
  if (p.length < MIN_CLAVE) return 'La contraseña debe tener al menos ' + MIN_CLAVE + ' caracteres.';
  if (!/[a-zA-ZñÑ]/.test(p) || !/\d/.test(p)) return 'La contraseña debe combinar letras y números.';
  if (user && low.indexOf(String(user).toLowerCase()) >= 0) return 'La contraseña no puede contener el nombre de usuario.';
  if (CLAVES_COMUNES.some(c => low.indexOf(c) >= 0 && low.length - c.length < 4)) return 'Esa contraseña es demasiado fácil de adivinar.';
  if (/^(.)\1+$/.test(p)) return 'Esa contraseña es demasiado fácil de adivinar.';
  return '';
}

// Cada usuario se guarda en su propia propiedad (USR_nombre): Google limita cada valor a 9 KB,
// así que guardarlos todos juntos topaba en ~36 usuarios.
const PREF_USR = 'USR_';
function users_() {
  const props = PropertiesService.getScriptProperties();
  const todas = props.getProperties();
  const all = {};
  Object.keys(todas).forEach(k => { if (k.indexOf(PREF_USR) === 0) { try { all[k.slice(PREF_USR.length)] = JSON.parse(todas[k]); } catch (e) {} } });
  if (todas.USUARIOS) {   // formato anterior (todos en una sola propiedad): se migra una vez
    let viejo = {};
    try { viejo = JSON.parse(todas.USUARIOS) || {}; } catch (e) {}
    Object.keys(viejo).forEach(k => { if (!all[k]) all[k] = viejo[k]; });
    saveUsers_(all);
    props.deleteProperty('USUARIOS');
  }
  if (!Object.keys(all).length) return {};
  // Ajuste de roles: roles desconocidos pasan a capturista y siempre debe existir un propietario
  let cambio = false;
  Object.keys(all).forEach(k => { if (ROLES.indexOf(all[k].rol) < 0) { all[k].rol = 'capturista'; cambio = true; } });
  if (!Object.keys(all).some(k => all[k].rol === 'propietario')) {
    const nuevo = all[ADMIN_INICIAL] ? ADMIN_INICIAL : Object.keys(all).filter(k => all[k].rol === 'admin').sort()[0];
    if (nuevo) { all[nuevo].rol = 'propietario'; all[nuevo].ver = (all[nuevo].ver || 0) + 1; cambio = true; log_('sistema', 'Usuario', nuevo + ': nombrado propietario'); }
  }
  if (cambio) saveUsers_(all);
  return all;
}

function nivel_(rol) { return ROLES.indexOf(rol) + 1; }   // 0 = sin rol
function puede_(who, rolMinimo) {
  if (nivel_(who.rol) < nivel_(rolMinimo)) throw new Error('No tienes permiso para hacer esto.');
}
// ¿Lo capturó esta persona hace menos de HORAS_CORRECCION?
function suyoReciente_(who, o) {
  const t = new Date(o.creado).getTime();
  return !!o.creadoPor && o.creadoPor === who.user && t > 0 && Date.now() - t < HORAS_CORRECCION * 3600 * 1000;
}
// Supervisor en adelante, o quien lo capturó (dentro de las 24 h)
function puedeSocio_(who, o) {
  if (nivel_(who.rol) >= nivel_('supervisor') || suyoReciente_(who, o)) return;
  throw new Error('No tienes permiso para hacer esto.');
}
function saveUsers_(u) {
  const props = PropertiesService.getScriptProperties();
  const nuevos = {};
  Object.keys(u).forEach(k => { nuevos[PREF_USR + k] = JSON.stringify(u[k]); });
  props.setProperties(nuevos);   // agrega o reemplaza solo usuarios (las demás propiedades quedan igual)
  Object.keys(props.getProperties()).forEach(k => { if (k.indexOf(PREF_USR) === 0 && !nuevos[k]) props.deleteProperty(k); });
}
// Crea el administrador inicial si no hay usuarios. Devuelve la contraseña temporal (solo esa vez).
function crearAdminInicial_() {
  const all = users_();
  if (Object.keys(all).length) return '';
  const temp = 'Tmp' + Utilities.getUuid().replace(/-/g, '').slice(0, 9) + '7';
  const rec = { rol: 'propietario', creado: new Date().toISOString(), forzar: true, ver: 0 };
  ponerClave_(rec, temp);
  all[ADMIN_INICIAL] = rec;
  saveUsers_(all);
  return temp;
}

// --- Bloqueo por intentos fallidos ---
// Intentos fallidos y bloqueos:
//  - usuarios que SÍ existen: una entrada de caché por usuario (son pocos, decenas)
//  - nombres que NO existen: todos juntos en UNA sola entrada con tope de 300
// Así, mandar miles de intentos con usuarios inventados no llena el caché de Google (máx. 1,000 entradas),
// no saca a nadie de su sesión y no borra el conteo de un usuario real.
function fallosMapa_() {
  let m = {};
  try { m = JSON.parse(CacheService.getScriptCache().get('fallos') || '{}') || {}; } catch (e) {}
  const ahora = Date.now();
  Object.keys(m).forEach(k => { if (m[k].t < ahora) delete m[k]; });
  return m;
}
function guardarMapa_(m) {
  const ks = Object.keys(m).sort((a, b) => m[b].t - m[a].t).slice(0, 300);
  const out = {}; ks.forEach(k => out[k] = m[k]);
  CacheService.getScriptCache().put('fallos', JSON.stringify(out), MIN_BLOQUEO * 60);
}
function registroFallo_(u, existe) {
  if (existe) { try { return JSON.parse(CacheService.getScriptCache().get('f_' + u) || 'null'); } catch (e) { return null; } }
  return fallosMapa_()[u] || null;
}
function bloqueado_(u) {
  const r = registroFallo_(u, true) || registroFallo_(u, false);
  return !!(r && r.b && r.t > Date.now());
}
function fallo_(u, existe) {
  const r = registroFallo_(u, existe) || { n: 0 };
  r.n++; r.t = Date.now() + MIN_BLOQUEO * 60 * 1000;
  if (r.n >= MAX_INTENTOS && !r.b) { r.b = 1; log_(u, 'Bloqueo', MAX_INTENTOS + ' intentos fallidos; bloqueado ' + MIN_BLOQUEO + ' min'); }
  if (existe) CacheService.getScriptCache().put('f_' + u, JSON.stringify(r), MIN_BLOQUEO * 60);
  else { const m = fallosMapa_(); m[u] = r; guardarMapa_(m); }
}
function limpiarFallos_(u) {
  CacheService.getScriptCache().remove('f_' + u);
  const m = fallosMapa_(); if (m[u]) { delete m[u]; guardarMapa_(m); }
}

function login_(user, pass) {
  const u = clean_(user).toLowerCase().slice(0, 40);
  if (!u) throw new Error('Usuario o contraseña incorrectos.');
  if (bloqueado_(u)) throw new Error('Demasiados intentos fallidos. Espera ' + MIN_BLOQUEO + ' minutos e intenta de nuevo.');
  const all = users_();
  const rec = all[u];
  if (!rec || !claveOk_(rec, String(pass))) {
    Utilities.sleep(800);
    fallo_(u, !!rec);
    log_(u, 'Acceso fallido', rec ? '' : 'usuario inexistente');
    throw new Error('Usuario o contraseña incorrectos.');
  }
  limpiarFallos_(u);
  if (rec.activo === false) {
    log_(u, 'Acceso fallido', 'acceso desactivado');
    throw new Error('Tu acceso está desactivado. Habla con un administrador.');
  }
  let cambio = false;
  if (rec.v !== 2) { ponerClave_(rec, String(pass)); cambio = true; }            // migra el cifrado viejo
  if (!rec.forzar && politica_(u, pass)) { rec.forzar = true; cambio = true; }    // contraseña débil: debe cambiarla
  if (cambio) saveUsers_(all);
  log_(u, 'Acceso', rec.forzar ? 'debe cambiar contraseña' : '');
  return { token: sesion_(u, rec), user: u, rol: rec.rol, debeCambiar: !!rec.forzar };
}
function sesion_(u, rec) {
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('s_' + token, u + '|' + (rec.ver || 0), SESSION_HOURS * 3600);
  return token;
}

// libre = acción permitida aunque deba cambiar su contraseña
function auth_(token, libre) {
  const v = token ? CacheService.getScriptCache().get('s_' + String(token).slice(0, 100)) : null;
  const p = v ? v.split('|') : [];
  const rec = p[0] ? users_()[p[0]] : null;
  // usuario eliminado/renombrado, contraseña o rol cambiados: la sesión deja de valer
  if (!rec || rec.activo === false || String(rec.ver || 0) !== (p[1] || '0')) {
    const e = new Error('Tu sesión terminó. Vuelve a entrar.');
    e.auth = true;
    throw e;
  }
  if (rec.forzar && !libre) {
    const e = new Error('Por seguridad, primero cambia tu contraseña.');
    e.cambio = true;
    throw e;
  }
  return { user: p[0], rol: rec.rol };
}


// --- Bitácora: quién hizo qué y cuándo (pestaña oculta) ---
function bitacoraSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(BITACORA);
  if (!sh) {
    sh = ss.insertSheet(BITACORA);
    sh.getRange(1, 1, 1, 4).setValues([['fecha', 'usuario', 'accion', 'detalle']]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  return sh;
}
function log_(user, accion, detalle) {
  try {
    bitacoraSheet_().appendRow([new Date().toISOString(), seguro_(user), seguro_(accion), seguro_(String(detalle || '').slice(0, 300))]);
  } catch (e) {}
}
function leerBitacora_(n) {
  const sh = bitacoraSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const desde = Math.max(2, last - n + 1);
  return sh.getRange(desde, 1, last - desde + 1, 4).getValues().reverse()
    .map(r => ({ fecha: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), usuario: String(r[1]), accion: String(r[2]), detalle: String(r[3]) }));
}

// --- Campos personalizados del registro ---
function campos_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('CAMPOS') || '[]'); }
  catch (e) { return []; }
}
// --- Equipo: usuarios, roles e invitaciones ---
const NOMBRE_ROL = { capturista: 'Capturista', consulta: 'Consulta', supervisor: 'Supervisor', admin: 'Administrador', propietario: 'Propietario' };
function listaUsuarios_() {
  const all = users_();
  return Object.keys(all).sort().map(k => ({ user: k, rol: all[k].rol, activo: all[k].activo !== false, creado: all[k].creado || '', invitadoPor: all[k].invitadoPor || '' }));
}
// Roles que esta persona puede asignar o invitar
function rolesAsignables_(who) {
  if (who.rol === 'propietario') return ['capturista', 'consulta', 'supervisor', 'admin'];
  if (who.rol === 'admin') return ['capturista', 'consulta', 'supervisor'];
  return [];
}
// Solo se administra a alguien de rol menor (el propietario administra a todos menos a sí mismo)
function objetivo_(who, user) {
  puede_(who, 'admin');
  const all = users_();
  const u = clean_(user).toLowerCase();
  const rec = all[u];
  if (!rec) throw new Error('Ese usuario ya no existe.');
  if (u === who.user) throw new Error('No puedes cambiar tu propio acceso desde aquí.');
  if (nivel_(rec.rol) >= nivel_(who.rol)) throw new Error('No tienes permiso para administrar a ' + u + '.');
  return { all: all, u: u, rec: rec };
}
function cambiarRol_(who, user, rol) {
  const t = objetivo_(who, user);
  if (rolesAsignables_(who).indexOf(rol) < 0) throw new Error('No puedes asignar ese rol.');
  const antes = t.rec.rol;
  if (antes === rol) return;
  t.rec.rol = rol;
  t.rec.ver = (t.rec.ver || 0) + 1;   // cierra sus sesiones
  saveUsers_(t.all);
  log_(who.user, 'Usuario', t.u + ': rol ' + NOMBRE_ROL[antes] + ' → ' + NOMBRE_ROL[rol]);
}
function activar_(who, user, activo) {
  const t = objetivo_(who, user);
  t.rec.activo = !!activo;
  if (!activo) t.rec.ver = (t.rec.ver || 0) + 1;
  saveUsers_(t.all);
  log_(who.user, 'Usuario', t.u + (activo ? ': reactivado' : ': desactivado'));
}
// La contraseña que pone otra persona es temporal: se pide cambiarla al entrar
function restablecerClave_(who, user, pass) {
  const t = objetivo_(who, user);
  const m = politica_(t.u, pass);
  if (m) throw new Error(m);
  ponerClave_(t.rec, String(pass));
  t.rec.forzar = true;
  t.rec.ver = (t.rec.ver || 0) + 1;
  saveUsers_(t.all);
  limpiarFallos_(t.u);
  log_(who.user, 'Usuario', t.u + ': contraseña restablecida');
}
function eliminarUsuario_(who, user) {
  puede_(who, 'propietario');
  const t = objetivo_(who, user);
  delete t.all[t.u];
  saveUsers_(t.all);
  log_(who.user, 'Usuario', t.u + ': eliminado');
}

// --- Invitaciones: link de un solo uso que vence en HORAS_INVITACION ---
function invitaciones_() {
  const props = PropertiesService.getScriptProperties();
  let inv = {};
  try { inv = JSON.parse(props.getProperty('INVITACIONES') || '{}'); } catch (e) {}
  const ahora = Date.now();
  let cambio = false;
  Object.keys(inv).forEach(k => { if (new Date(inv[k].vence).getTime() <= ahora) { delete inv[k]; cambio = true; } });
  if (cambio) saveInv_(inv);
  return inv;
}
function saveInv_(inv) { PropertiesService.getScriptProperties().setProperty('INVITACIONES', JSON.stringify(inv)); }
function invitar_(who, rol, nombre, mensaje) {
  puede_(who, 'admin');
  nombre = clean_(nombre).replace(/[<>"`]/g, '').replace(/\s+/g, ' ').slice(0, 40);
  mensaje = clean_(mensaje).replace(/[<>`]/g, '').slice(0, 240);
  if (rolesAsignables_(who).indexOf(rol) < 0) throw new Error('No puedes invitar con ese rol.');
  const inv = invitaciones_();
  if (Object.keys(inv).length >= 30) throw new Error('Hay demasiadas invitaciones pendientes. Cancela alguna primero.');
  const codigo = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  const vence = new Date(Date.now() + HORAS_INVITACION * 3600 * 1000).toISOString();
  inv[codigo] = { rol: rol, creadoPor: who.user, creado: new Date().toISOString(), vence: vence, nombre: nombre, mensaje: mensaje };
  saveInv_(inv);
  log_(who.user, 'Invitación', 'creada como ' + NOMBRE_ROL[rol] + (nombre ? ' para ' + nombre : ''));
  return { codigo: codigo, rol: rol, vence: vence, nombre: nombre, mensaje: mensaje };
}
function listaInvitaciones_(who) {
  puede_(who, 'admin');
  const inv = invitaciones_(), roles = rolesAsignables_(who);
  return Object.keys(inv).filter(k => roles.indexOf(inv[k].rol) >= 0)
    .map(k => ({ codigo: k, rol: inv[k].rol, creadoPor: inv[k].creadoPor, vence: inv[k].vence, nombre: inv[k].nombre || '' }))
    .sort((a, b) => a.vence < b.vence ? 1 : -1);
}
function cancelarInvitacion_(who, codigo) {
  puede_(who, 'admin');
  const inv = invitaciones_(), c = clean_(codigo);
  if (!inv[c]) throw new Error('Esa invitación ya no existe.');
  if (rolesAsignables_(who).indexOf(inv[c].rol) < 0) throw new Error('No tienes permiso para cancelar esa invitación.');
  const rol = inv[c].rol, para = inv[c].nombre || '';
  delete inv[c];
  saveInv_(inv);
  log_(who.user, 'Invitación', 'cancelada (' + NOMBRE_ROL[rol] + (para ? ', ' + para : '') + ')');
}
function verInvitacion_(codigo) {
  const c = clean_(codigo);
  const inv = /^[a-f0-9]{64}$/.test(c) ? invitaciones_()[c] : null;
  if (!inv) throw new Error('Esta invitación no es válida, ya se usó o ya venció. Pide una nueva.');
  return inv;
}
function registrar_(codigo, user, pass) {
  const inv = verInvitacion_(codigo);
  const u = clean_(user).toLowerCase();
  if (!/^[a-z0-9._-]{3,20}$/.test(u)) throw new Error('El usuario debe tener de 3 a 20 letras o números, sin espacios ni acentos.');
  const all = users_();
  if (all[u]) throw new Error('Ese usuario ya existe. Elige otro.');
  const m = politica_(u, pass);
  if (m) throw new Error(m);
  const rec = { rol: inv.rol, creado: new Date().toISOString(), ver: 0, activo: true, invitadoPor: inv.creadoPor };
  ponerClave_(rec, String(pass));
  all[u] = rec;
  saveUsers_(all);
  const lista = invitaciones_();
  delete lista[clean_(codigo)];   // un solo uso
  saveInv_(lista);
  log_(u, 'Registro', 'por invitación de ' + inv.creadoPor + ' como ' + NOMBRE_ROL[inv.rol]);
  return { token: sesion_(u, rec), user: u, rol: rec.rol, debeCambiar: false };
}

// Devuelve una sesión nueva: las demás sesiones abiertas de ese usuario se cierran
function cambiarClave_(who, actual, nueva) {
  const all = users_();
  const rec = all[who.user];
  if (!claveOk_(rec, String(actual))) { Utilities.sleep(800); fallo_(who.user, true); throw new Error('La contraseña actual no es correcta.'); }
  const m = politica_(who.user, nueva);
  if (m) throw new Error(m);
  if (claveOk_(rec, String(nueva))) throw new Error('La nueva contraseña debe ser distinta de la actual.');
  ponerClave_(rec, String(nueva));
  rec.forzar = false;
  rec.ver = (rec.ver || 0) + 1;
  saveUsers_(all);
  log_(who.user, 'Contraseña', 'cambió su contraseña');
  return sesion_(who.user, rec);
}

/* ================= Archivos privados (Drive) ================= */

function folder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('INE_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(INE_FOLDER);
  props.setProperty('INE_FOLDER_ID', f.getId());
  return f;
}

// Se guarda SIN compartir: solo tu cuenta puede verlo
function savePrivate_(dataUrl, name) {
  return folder_().createFile(blobFrom_(dataUrl, name)).getId();
}

// --- Fotos del gafete en su propia pestaña (id | foto): la lista de socios queda ligera ---
const FOTO_SHEET = 'Fotos';
function fotoSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(FOTO_SHEET);
  if (!sh) {
    sh = ss.insertSheet(FOTO_SHEET);
    sh.getRange(1, 1, 1, 2).setValues([['id', 'foto']]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  return sh;
}
function fotoIds_() {   // ids que tienen foto (solo lee la columna A)
  const sh = fotoSheet_(), n = sh.getLastRow();
  const set = {};
  if (n > 1) sh.getRange(2, 1, n - 1, 1).getValues().forEach(r => { if (r[0]) set[String(r[0])] = 1; });
  return set;
}
function fotosDe_(ids) {
  const sh = fotoSheet_(), n = sh.getLastRow(), out = {}, quiero = {};
  ids.forEach(i => quiero[String(i)] = 1);
  if (n > 1) sh.getRange(2, 1, n - 1, 2).getValues().forEach(r => { if (quiero[String(r[0])] && r[1]) out[String(r[0])] = String(r[1]); });
  return out;
}
function fotoSet_(id, val) {
  const sh = fotoSheet_();
  let r = miniFila_(sh, id);
  if (!val) { if (r) sh.deleteRow(r); return; }
  if (!r) { r = sh.getLastRow() + 1; sh.getRange(r, 1).setNumberFormat('@').setValue(String(id)); }
  sh.getRange(r, 2).setValue(val);
}
// Pasa las fotos que estaban en la hoja principal a la pestaña Fotos (una sola vez)
function moverFotos_(sh) {
  const col = HEADERS.indexOf('fotoThumb') + 1, n = sh.getLastRow();
  if (n < 2) return 0;
  const ids = sh.getRange(2, 1, n - 1, 1).getValues(), fotos = sh.getRange(2, col, n - 1, 1).getValues();
  let movidas = 0;
  fotos.forEach((f, i) => { if (f[0] && ids[i][0]) { fotoSet_(String(ids[i][0]), String(f[0])); movidas++; } });
  if (movidas) sh.getRange(2, col, n - 1, 1).clearContent();
  return movidas;
}
// Busca el renglón de un socio por id sin leer toda la hoja
function filaDe_(sh, id) {
  if (!id) return 0;
  const f = sh.getRange('A:A').createTextFinder(String(id)).matchEntireCell(true).findNext();
  return f && f.getRow() > 1 ? f.getRow() : 0;
}
function socio_(id, sh) {
  sh = sh || getSheet_();
  const r = filaDe_(sh, id);
  if (!r) throw new Error('Socio no encontrado.');
  return { row: r, o: toObj_(sh.getRange(r, 1, 1, HEADERS.length).getValues()[0]) };
}

// --- Pestaña de copias ligeras: id | frente | reverso ---
function miniSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(MINI_SHEET);
  if (!sh) {
    sh = ss.insertSheet(MINI_SHEET);
    sh.getRange(1, 1, 1, 3).setValues([['id', 'frente', 'reverso']]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  return sh;
}
function miniFila_(sh, id) {
  const f = sh.getRange('A:A').createTextFinder(String(id)).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}
function miniGet_(id) {
  const sh = miniSheet_(), r = miniFila_(sh, id);
  if (!r) return { frente: '', reverso: '' };
  const v = sh.getRange(r, 2, 1, 2).getValues()[0];
  return { frente: String(v[0] || ''), reverso: String(v[1] || '') };
}
function miniSet_(id, lado, val) {
  const sh = miniSheet_();
  let r = miniFila_(sh, id);
  if (!r) { r = sh.getLastRow() + 1; sh.getRange(r, 1).setNumberFormat('@').setValue(String(id)); }
  sh.getRange(r, lado === 'reverso' ? 3 : 2).setValue(val || '');
}
function miniDel_(id) {
  const sh = miniSheet_(), r = miniFila_(sh, id);
  if (r) sh.deleteRow(r);
}

// Acepta solo imágenes pequeñas que caben en una celda
// Solo se aceptan imágenes en base64 puro: nada de texto extra que pudiera ejecutarse en la página
const IMG_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/]+=*$/;
function estadoIne_(v) { v = clean_(v); return v === 'ok' || v === 'revisar' ? v : ''; }
function mini_(dataUrl) {
  const v = String(dataUrl || '');
  return IMG_RE.test(v) && v.length <= 48000 ? v : '';
}

function trash_(id) {
  if (!id) return;
  try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {}
}

/* ================= Lectura de INE (OCR de Google Drive) ================= */

function ocr_(dataUrl) {
  if (typeof Drive === 'undefined') {
    const e = new Error('La lectura automática no está activada: agrega el servicio "Drive API" en Apps Script.');
    e.ocrOff = true;
    throw e;
  }
  const blob = blobFrom_(dataUrl, 'ine_ocr');
  let id;
  try {
    if (typeof Drive.Files.insert === 'function') {           // Drive API v2
      id = Drive.Files.insert({ title: 'ine_ocr_tmp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocr: true, ocrLanguage: 'es' }).id;
    } else {                                                   // Drive API v3
      id = Drive.Files.create({ name: 'ine_ocr_tmp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocrLanguage: 'es' }).id;
    }
  } catch (err) {
    // Google limita cuántos documentos se crean al día: al llegar al tope se avisa claro (la INE se guarda igual)
    if (/limit|quota|cuota|l[ií]mite|rate|exceed|too many|demasiad/i.test(String(err.message || err))) {
      const e = new Error('Se alcanzó el límite diario de lectura automática de INE de Google. La INE se guarda igual; captura los datos a mano. Mañana vuelve a funcionar.');
      e.ocrLimite = true;
      throw e;
    }
    throw err;
  }
  try {
    return DocumentApp.openById(id).getBody().getText();
  } finally {
    trash_(id);
  }
}

/* ================= Validación ================= */

const DIR_CAMPOS = { calle: 'la calle', numExt: 'el número exterior', colonia: 'la colonia', cp: 'el código postal', municipio: 'el municipio', estado: 'el estado' };

// Deja solo los 10 dígitos (quita espacios, guiones y el +52)
function telefono_(v) {
  let t = clean_(v).replace(/\D/g, '');
  if (t.length === 12 && t.indexOf('52') === 0) t = t.slice(2);
  if (t.length === 13 && t.indexOf('521') === 0) t = t.slice(3);
  return t;
}

function direccion_(o) {
  return o.calle + ' ' + o.numExt + (o.numInt ? ' Int. ' + o.numInt : '') +
    ', Col. ' + o.colonia + ', C.P. ' + o.cp + ', ' + o.municipio + ', ' + o.estado;
}

function validate_(sh, o, who) {
  const verNumero = nivel_(who.rol) >= nivel_('consulta');   // el capturista no ve el padrón
  if (!o.nombre) throw new Error('El nombre es obligatorio.');
  if (!o.numero) throw new Error('El número de socio es obligatorio.');
  if (!/^\d{10}$/.test(o.telefono)) throw new Error('El teléfono debe tener 10 dígitos.');
  Object.keys(DIR_CAMPOS).forEach(k => { if (!o[k]) throw new Error('Falta ' + DIR_CAMPOS[k] + ' en la dirección.'); });
  if (!/^\d{5}$/.test(o.cp)) throw new Error('El código postal debe tener 5 dígitos.');
  if (o.nacimiento && !/^\d{4}-\d{2}-\d{2}$/.test(o.nacimiento)) throw new Error('Fecha de nacimiento no válida.');
  const n = sh.getLastRow();
  if (n < 2) return;
  const cId = 1, cNum = HEADERS.indexOf('numero') + 1, cCurp = HEADERS.indexOf('curp') + 1;
  const ids = sh.getRange(2, cId, n - 1, 1).getValues(), nums = sh.getRange(2, cNum, n - 1, 1).getValues(), curps = sh.getRange(2, cCurp, n - 1, 1).getValues();
  const quita = v => { v = String(v); return v.charAt(0) === "'" ? v.slice(1) : v; };
  for (let i = 0; i < ids.length; i++) {
    if (!ids[i][0] || String(ids[i][0]) === o.id) continue;
    if (norm_(quita(nums[i][0])) === norm_(o.numero)) throw new Error('Ya existe un socio con el número ' + o.numero + '.');
    if (o.curp && norm_(quita(curps[i][0])) === norm_(o.curp)) throw new Error('La CURP ' + o.curp + ' ya está registrada' + (verNumero ? ' (socio N.º ' + quita(nums[i][0]) + ').' : '.'));
  }
}

/* ================= Endpoints ================= */

// Ya no se aceptan consultas por GET (llevarían el token en la dirección)
function doGet(e) {
  return json_({ ok: false, error: 'Acción no válida.' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents || '{}');
    // ----- Acciones sin sesión -----
    if (body.action === 'login') return json_({ ok: true, ...login_(body.user, body.pass) });
    if (body.action === 'verInvitacion') { const inv = verInvitacion_(body.codigo); return json_({ ok: true, rol: inv.rol, vence: inv.vence, nombre: inv.nombre || '', mensaje: inv.mensaje || '', invitadoPor: inv.creadoPor || '' }); }
    if (body.action === 'registrar') return conBloqueo_(() => json_({ ok: true, ...registrar_(body.codigo, body.user, body.pass) }));

    body.who = auth_(body.token, body.action === 'cambiarClave');
    if (body.action === 'create' || body.action === 'update') return guardarSocio_(body);
    const who = body.who;

    // ----- Consultas (no modifican la hoja) -----
    // Lista LIGERA: solo lo que se ve en las tarjetas y lo que usan los filtros y la búsqueda.
    // La ficha completa y las fotos se piden aparte, solo cuando se necesitan.
    if (body.action === 'listar') {
      let lista = readAll_(getSheet_()).map(x => x.o);
      if (nivel_(who.rol) < nivel_('consulta')) lista = lista.filter(o => suyoReciente_(who, o));   // capturista: solo lo suyo reciente
      const conFoto = fotoIds_();
      return json_({ ok: true, cols: COLS_LISTA, filas: lista.map(o => fila_(o, conFoto)), user: who.user, rol: who.rol, horasCorreccion: HORAS_CORRECCION });
    }
    if (body.action === 'socio') {
      const x = socio_(body.id);
      if (nivel_(who.rol) < nivel_('consulta')) puedeSocio_(who, x.o);
      const p = publicObj_(x.o);
      p.fotoThumb = fotosDe_([x.o.id])[x.o.id] || '';
      return json_({ ok: true, socio: p });
    }
    if (body.action === 'fotos') {
      const ids = (Array.isArray(body.ids) ? body.ids : []).slice(0, 60).map(String);
      let permitidos = ids;
      if (nivel_(who.rol) < nivel_('consulta')) {
        const mios = {};
        readAll_(getSheet_()).forEach(x => { if (suyoReciente_(who, x.o)) mios[x.o.id] = 1; });
        permitidos = ids.filter(i => mios[i]);
      }
      return json_({ ok: true, fotos: fotosDe_(permitidos) });
    }
    if (body.action === 'leerIne') {
      return json_({ ok: true, texto: ocr_(body.imagen) });
    }
    if (body.action === 'ineMini') {
      const x = socio_(body.id);
      puedeSocio_(who, x.o);
      const m = miniGet_(x.o.id), faltan = [];
      if (x.o.ineFrenteId && !m.frente) faltan.push('frente');
      if (x.o.ineReversoId && !m.reverso) faltan.push('reverso');
      return json_({ ok: true, frente: x.o.ineFrenteId ? m.frente : '', reverso: x.o.ineReversoId ? m.reverso : '', faltan: faltan });
    }
    if (body.action === 'archivo') {
      const x = socio_(body.id);
      puedeSocio_(who, x.o);
      const fid = body.lado === 'reverso' ? x.o.ineReversoId : x.o.ineFrenteId;
      if (!fid) throw new Error('No hay imagen guardada.');
      const blob = DriveApp.getFileById(fid).getBlob();
      log_(who.user, 'Ver INE', 'socio ' + x.o.numero + ' (' + (body.lado === 'reverso' ? 'reverso' : 'frente') + ')');
      return json_({ ok: true, imagen: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) });
    }
    if (body.action === 'bitacora') { puede_(who, 'propietario'); return json_({ ok: true, registros: leerBitacora_(300) }); }
    if (body.action === 'equipo') {
      puede_(who, 'admin');
      return json_({ ok: true, usuarios: listaUsuarios_(), invitaciones: listaInvitaciones_(who), asignables: rolesAsignables_(who), horasInvitacion: HORAS_INVITACION });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err), auth: !!err.auth, cambio: !!err.cambio, ocrOff: !!err.ocrOff, ocrLimite: !!err.ocrLimite });
  }

  // ----- Cambios (con bloqueo para que dos personas no choquen) -----
  return conBloqueo_(() => {
    const who = body.who;
    const sh = getSheet_();
    const d = body.data || {};
    const now = new Date().toISOString();
    const equipo = () => json_({ ok: true, usuarios: listaUsuarios_(), invitaciones: listaInvitaciones_(who), asignables: rolesAsignables_(who), horasInvitacion: HORAS_INVITACION });

    switch (body.action) {
      // ----- Equipo -----
      case 'invitar': { const r = invitar_(who, body.rol, body.nombre, body.mensaje); return json_({ ok: true, ...r }); }
      case 'cancelarInvitacion': { cancelarInvitacion_(who, body.codigo); return equipo(); }
      case 'cambiarRol': { cambiarRol_(who, body.user, body.rol); return equipo(); }
      case 'activar': { activar_(who, body.user, body.activo); return equipo(); }
      case 'restablecerClave': { restablecerClave_(who, body.user, body.pass); return equipo(); }
      case 'eliminarUsuario': { eliminarUsuario_(who, body.user); return equipo(); }
      case 'cambiarClave': return json_({ ok: true, token: cambiarClave_(who, body.actual, body.nueva) });

      // ----- Socios -----
      // Guarda la copia ligera de una INE antigua (la genera el teléfono la primera vez que se abre)
      case 'guardarMini': {
        const x = socio_(body.id, sh);
        puedeSocio_(who, x.o);
        const lado = body.lado === 'reverso' ? 'reverso' : 'frente';
        if (!miniGet_(x.o.id)[lado]) miniSet_(x.o.id, lado, mini_(body.mini));
        return json_({ ok: true });
      }
      case 'estadoIne': {
        puede_(who, 'supervisor');
        const x = socio_(body.id, sh);
        x.o.ineEstado = estadoIne_(body.estado);
        x.o.actualizado = now;
        writeRow_(sh, x.row, x.o);
        log_(who.user, 'INE', 'socio ' + x.o.numero + ': ' + (x.o.ineEstado || 'sin estado'));
        return json_({ ok: true });
      }
      case 'delete': {
        puede_(who, 'admin');
        const x = socio_(body.id, sh);
        trash_(x.o.ineFrenteId); trash_(x.o.ineReversoId); trash_(x.o.fotoId);
        miniDel_(x.o.id);
        fotoSet_(x.o.id, '');
        sh.deleteRow(x.row);
        log_(who.user, 'Baja de socio', 'N.º ' + x.o.numero + ' · ' + x.o.nombre);
        return json_({ ok: true });
      }
      default:
        throw new Error('Acción no válida.');
    }
  });
}

// Alta o edición. Las imágenes de la INE se suben a Drive ANTES de tomar el candado (es lo lento);
// con el candado solo se revisan duplicados y se escribe el renglón. Si algo falla, las imágenes nuevas se borran.
function guardarSocio_(body) {
  const who = body.who, d = body.data || {}, now = new Date().toISOString();
  const sh = getSheet_();
  let prev;
  if (body.action === 'update') {
    const x = socio_(body.id, sh);
    puedeSocio_(who, x.o);
    prev = x.o;
  } else {
    prev = { id: Utilities.getUuid(), creado: now, creadoPor: who.user };
  }
  const o = Object.assign({}, prev, {
    numero: clean_(d.numero),
    nombre: clean_(d.nombre),
    telefono: telefono_(d.telefono),
    calle: clean_(d.calle),
    numExt: clean_(d.numExt).toUpperCase(),
    numInt: clean_(d.numInt).toUpperCase(),
    colonia: clean_(d.colonia),
    cp: clean_(d.cp),
    municipio: clean_(d.municipio),
    estado: clean_(d.estado),
    nacimiento: clean_(d.nacimiento),
    concesion: clean_(d.concesion).toUpperCase(),
    curp: clean_(d.curp).toUpperCase(),
    claveElector: clean_(d.claveElector).toUpperCase(),
    actualizado: now
  });
  if (d.ineEstado !== undefined) o.ineEstado = estadoIne_(d.ineEstado);
  o.extras = prev.extras || '';   // campos personalizados ya no se usan; lo guardado se conserva
  o.fotoThumb = '';               // la foto vive en la pestaña Fotos
  if (d.fotoThumb && (!IMG_RE.test(String(d.fotoThumb)) || String(d.fotoThumb).length > 48000)) throw new Error('Formato de foto no válido.');
  validate_(sh, o, who);          // revisión rápida antes de subir nada
  o.direccion = direccion_(o);

  const nuevos = [];
  let listo = false;
  try {
    if (d.ineFrente) { o.ineFrenteId = savePrivate_(d.ineFrente, o.numero + '_INE_frente'); nuevos.push(o.ineFrenteId); }
    if (d.ineReverso) { o.ineReversoId = savePrivate_(d.ineReverso, o.numero + '_INE_reverso'); nuevos.push(o.ineReversoId); }
    return conBloqueo_(() => {
      let row = null;
      if (body.action === 'update') { row = filaDe_(sh, o.id); if (!row) throw new Error('Socio no encontrado.'); }
      validate_(sh, o, who);      // otra vez con el candado: nadie pudo registrar el mismo número mientras tanto
      writeRow_(sh, row || sh.getLastRow() + 1, o);
      if (d.ineFrente) miniSet_(o.id, 'frente', mini_(d.ineFrenteMini));
      if (d.ineReverso) miniSet_(o.id, 'reverso', mini_(d.ineReversoMini));
      if (d.fotoThumb) { fotoSet_(o.id, String(d.fotoThumb)); trash_(prev.fotoId); }
      else if (d.quitarFoto) { fotoSet_(o.id, ''); trash_(prev.fotoId); }
      listo = true;
      if (d.ineFrente) trash_(prev.ineFrenteId);
      if (d.ineReverso) trash_(prev.ineReversoId);
      log_(who.user, body.action === 'create' ? 'Alta de socio' : 'Edición de socio', 'N.º ' + o.numero + ' · ' + o.nombre + (body.action === 'update' ? cambios_(prev, o, d.fotoThumb || d.quitarFoto) : ''));
      return json_({ ok: true, id: o.id, actualizado: o.actualizado });
    });
  } finally {
    if (!listo) nuevos.forEach(trash_);
  }
}

// Lista ligera: columnas fijas y renglones como arreglos (menos bytes que objetos)
const COLS_LISTA = ['id', 'numero', 'nombre', 'concesion', 'curp', 'telefono', 'colonia', 'ineEstado', 'creado', 'creadoPor', 'actualizado', 'ine', 'foto', 'falta'];
function fila_(o, conFoto) {
  const ine = (o.ineFrenteId ? 1 : 0) + (o.ineReversoId ? 2 : 0);
  return [o.id, o.numero, o.nombre, o.concesion, o.curp, o.telefono, o.colonia, o.ineEstado, o.creado, o.creadoPor, o.actualizado, ine, conFoto[o.id] ? 1 : (o.fotoId ? 2 : 0), faltan_(o).join('|')];
}
// Mismos criterios que "Datos incompletos" en la app
function faltan_(o) {
  const f = [];
  if (String(o.telefono || '').replace(/\D/g, '').length !== 10) f.push('teléfono');
  if (!o.nacimiento) f.push('fecha de nacimiento');
  if (!o.curp) f.push('CURP');
  if (!o.concesion) f.push('concesión');
  if (Object.keys(DIR_CAMPOS).some(k => !o[k]) || !/^\d{5}$/.test(String(o.cp || ''))) f.push('dirección');
  return f;
}

// Ejecuta con el candado del script y convierte errores en respuesta
function conBloqueo_(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    return fn();
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err), auth: !!err.auth, cambio: !!err.cambio });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

// Lista de campos que cambiaron en una edición (sin copiar los valores: la bitácora no guarda datos personales de más)
function cambios_(a, b, foto) {
  const nombres = { numero: 'número', nombre: 'nombre', telefono: 'teléfono', direccion: 'dirección', nacimiento: 'nacimiento', concesion: 'concesión', curp: 'CURP', claveElector: 'clave de elector', ineFrenteId: 'INE frente', ineReversoId: 'INE reverso', fotoThumb: 'foto', extras: 'campos extra', ineEstado: 'estado INE' };
  const c = Object.keys(nombres).filter(k => String(a[k] || '') !== String(b[k] || '')).map(k => nombres[k]);
  if (foto && c.indexOf('foto') < 0) c.push('foto');
  return c.length ? ' · cambió: ' + c.join(', ') : ' · sin cambios';
}

/**
 * EMERGENCIA: si el propietario pierde su contraseña o su acceso.
 * Solo se puede ejecutar desde este editor (▶ Ejecutar), que solo abre la cuenta de Google dueña del sistema.
 * Le da a ADMIN_INICIAL el rol de propietario, lo reactiva, le pone una contraseña temporal
 * (aparece en el Registro de ejecución) y cierra todas sus sesiones.
 */
function rescatePropietario() {
  const all = users_();
  Object.keys(all).forEach(k => { if (k !== ADMIN_INICIAL && all[k].rol === 'propietario') all[k].rol = 'admin'; });
  const rec = all[ADMIN_INICIAL] || { creado: new Date().toISOString(), ver: 0 };
  const temp = 'Tmp' + Utilities.getUuid().replace(/-/g, '').slice(0, 9) + '7';
  rec.rol = 'propietario';
  rec.activo = true;
  ponerClave_(rec, temp);
  rec.forzar = true;
  rec.ver = (rec.ver || 0) + 1;
  all[ADMIN_INICIAL] = rec;
  saveUsers_(all);
  limpiarFallos_(ADMIN_INICIAL);
  log_('sistema', 'Rescate', ADMIN_INICIAL + ': acceso de propietario restablecido desde el editor');
  Logger.log('Listo. Usuario "' + ADMIN_INICIAL + '", contraseña temporal: ' + temp + '  (pedirá cambiarla al entrar)');
}

/** Ejecuta esto UNA vez desde el editor (▶ Ejecutar) para conceder permisos. */
function autorizar() {
  getSheet_();
  migrarTelefono_(getSheet_());
  miniSheet_();
  bitacoraSheet_();
  const temp = crearAdminInicial_();
  if (temp) Logger.log('Administrador inicial: usuario "' + ADMIN_INICIAL + '", contraseña temporal: ' + temp + '  (pedirá cambiarla al entrar)');
  folder_();
  if (typeof Drive === 'undefined') {
    Logger.log('⚠ Falta agregar el servicio "Drive API" (Servicios +). Sin él no se leerá la INE automáticamente.');
  } else {
    DocumentApp.getActiveDocument;  // registra el permiso de Documentos (para el OCR)
    Logger.log('Listo: permisos concedidos y lectura de INE activada.');
  }
}
