// «Entrar en esta cuenta». Se publica en script.google.com como aplicación web.
// Propiedades del script (Configuración del proyecto › Propiedades del script), nunca en GitHub:
//   ADMIN_UIDS       UID de quienes pueden usarlo, separados por comas
//   CUENTA_SERVICIO  contenido completo del archivo .json de la cuenta de servicio
const API_KEY = 'AIzaSyCo2RrOkNI3qlL8jK28QzRK7NN2hMvzx-0'; // la clave web pública de la app
const PROYECTO = 'taller-albero-70f2e';
const DOCS = 'https://firestore.googleapis.com/v1/projects/' + PROYECTO + '/databases/(default)/documents/';

function doPost(e) {
  try { return responder({ ok: true, token: entrar(JSON.parse(e.postData.contents)) }); }
  catch (err) { return responder({ ok: false, error: String(err.message || err) }); }
}
function responder(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// Ejecutar una vez desde el editor para dar los permisos
function autorizar() { UrlFetchApp.fetch('https://www.google.com'); }

const b64 = (x) => (typeof x === 'string' ? Utilities.base64EncodeWebSafe(x, Utilities.Charset.UTF_8) : Utilities.base64EncodeWebSafe(x)).replace(/=+$/, '');
function firmar(datos, clave) {
  const cuerpo = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify(datos));
  return cuerpo + '.' + b64(Utilities.computeRsaSha256Signature(cuerpo, clave));
}
function pedir(url, opciones) {
  const r = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, opciones));
  if (r.getResponseCode() >= 300) throw new Error('Firebase respondió ' + r.getResponseCode());
  return JSON.parse(r.getContentText());
}

function entrar(p) {
  const props = PropertiesService.getScriptProperties();
  const admins = String(props.getProperty('ADMIN_UIDS') || '').split(',').map((x) => x.trim()).filter(String);
  const sa = JSON.parse(props.getProperty('CUENTA_SERVICIO'));
  const idToken = String(p.idToken || '');

  // Firebase comprueba que el token es auténtico; después se lee su contenido
  const cuenta = pedir('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY,
    { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: idToken }) }).users[0];
  const datos = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(idToken.split('.')[1] + '=='.slice((idToken.split('.')[1].length + 3) % 4))).getDataAsString());
  if (admins.indexOf(cuenta.localId) < 0 || datos.firebase.sign_in_provider !== 'password') throw new Error('No tienes permiso para entrar en otras cuentas.');
  const ahora = Math.floor(Date.now() / 1000);
  if (ahora - datos.auth_time > 300) throw new Error('Vuelve a escribir tu contraseña.');

  const id = String(p.id || ''), motivo = String(p.motivo || '').trim().slice(0, 200);
  if (!/^[A-Za-z0-9._-]+$/.test(id) || !motivo) throw new Error('Falta la cuenta o el motivo.');

  const acceso = pedir('https://oauth2.googleapis.com/token', { method: 'post', payload: {
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: firmar({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: ahora, exp: ahora + 600 }, sa.private_key) } }).access_token;
  const cab = { Authorization: 'Bearer ' + acceso };

  const u = pedir(DOCS + 'usuarios/' + id, { headers: cab }).fields || {};
  const texto = (k) => (u[k] && u[k].stringValue) || '';
  const uid = texto('authUid');
  if (!uid) throw new Error('Esa cuenta no tiene acceso con Firebase.');
  if (admins.indexOf(uid) >= 0) throw new Error('No se puede entrar en la cuenta de otro administrador.');
  if (u.activo && u.activo.booleanValue === false) throw new Error('Esa cuenta está deshabilitada.');

  const por = cuenta.email, nombre = texto('nombre') || texto('usuario');
  const fecha = Utilities.formatDate(new Date(), 'Europe/Madrid', 'd/M/yyyy, H:mm');
  const cadena = (v) => ({ stringValue: v });
  const enviar = (url, metodo, campos) => pedir(url, { method: metodo, headers: cab, contentType: 'application/json', payload: JSON.stringify({ fields: campos }) });
  // Primero se deja constancia; si falla, no se entra
  enviar(DOCS + 'historial', 'post', { tipo: cadena('Acceso de administrador'), texto: cadena(por + ' entró en la cuenta de ' + nombre + '. Motivo: ' + motivo), por: cadena(por), fecha: cadena(fecha), creado: { integerValue: String(Date.now()) } });
  enviar(DOCS + 'usuarios/' + id + '?updateMask.fieldPaths=avisoAcceso&currentDocument.exists=true', 'patch',
    { avisoAcceso: { mapValue: { fields: { por: cadena(por), fecha: cadena(fecha), motivo: cadena(motivo) } } } });

  return firmar({ iss: sa.client_email, sub: sa.client_email, aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: ahora, exp: ahora + 3600, uid: uid, claims: { suplantadoPor: cuenta.localId } }, sa.private_key);
}
