# Padrón Sindical — Sindicato de Taxistas Lázaro Cárdenas del Río

Archivos:
- **index.html** + **logo.png** → van a GitHub Pages (los dos en la raíz del repositorio).
- **Code.gs** → va en Apps Script (Extensiones → Apps Script de tu hoja).

## Datos que se registran
Número de socio · Nombre · Fecha de nacimiento · CURP · Concesión · INE (frente y reverso, con clave de elector) · Foto del gafete (opcional).

**Dirección** (obligatoria, se despliega al tocarla): calle, núm. exterior, núm. interior (opcional), colonia, C.P., estado y municipio.
- El C.P. debe tener 5 dígitos y corresponder al estado elegido (al escribir el C.P. el estado se elige solo).
- La dirección no tiene que ser la de la INE. Si sí lo es, el botón **Copiar la dirección de la INE** la llena para revisarla.
- La página no puede comprobar que la colonia exista; solo valida el formato y que el C.P. coincida con el estado.

## Instalar / actualizar Apps Script
1. Pega el `Code.gs` nuevo completo y guarda (💾).
2. **Activa la lectura de INE:** en el menú izquierdo, junto a **Servicios**, toca **+** → busca **Drive API** → **Agregar**.
3. En la lista de funciones elige **`autorizar`** → **▶ Ejecutar** → acepta los permisos.
   Debe decir: *"Listo: permisos concedidos y lectura de INE activada."*
4. **Implementar → Administrar implementaciones → ✏️ → Versión: Nueva versión → Implementar.**
   (Así la URL no cambia.)

La hoja "Socios" reacomoda sus columnas sola; los datos existentes se conservan.

## Cómo funciona el escaneo de INE
1. En "Nuevo socio", toca **Frente** → se abre la cámara con un marco del tamaño de la credencial.
2. Mientras apuntas, el detector avisa en vivo si está **oscura, borrosa, con reflejo o muy lejos**. El marco se pone verde cuando se ve bien.
3. **Ajustar la foto:** después de tomarla (o subirla) se abre un editor para:
   - **Recortar:** arrastrar las esquinas o los lados para dejar solo la credencial; arrastrar el recuadro para moverlo.
   - **Girar** a la izquierda o a la derecha (90°) y **Voltear** (efecto espejo).
   - **Restablecer** el recorte original, **Repetir** la foto o **Aceptar**.
   Mientras se ajusta, el detector indica si el recorte se ve bien.
4. Al aceptar, Google lee el texto y la página revisa que se hayan leído los datos clave (nombre, CURP, fecha, domicilio, clave de elector) y que la fecha coincida con la CURP.
   - **Leída ✓** → llena los campos marcados con la etiqueta *INE*.
   - **Lectura parcial / No se leyó** → explica por qué y pide repetir.
   - Detecta si escaneaste el lado equivocado.
5. Repite con el **Reverso** (se usa la zona de código para confirmar nombre y fecha).
6. **¿Es la misma credencial?** Con los dos lados escaneados (en cualquier orden) se compara el frente con la zona de código del reverso: **nombre, fecha de nacimiento y sexo** (este último sale de la CURP). Si no coinciden, ambos lados se marcan "No coincide" y el socio queda "INE por revisar".
7. **Cuándo se aprueba:** basta con que se pueda leer la credencial — al menos 2 datos clave del frente (nombre, CURP, fecha o clave de elector) y el nombre o la fecha del reverso — y que frente y reverso coincidan.
8. Si no se pudo leer bien, el socio queda como **"INE por revisar"**. En su ficha hay un botón para marcarla como verificada después de revisarla a ojo.

Sin cámara (o si se niega el permiso) se puede **subir una foto** de la INE.

**Orientación:** si la foto viene vertical o de cabeza, la página la endereza sola (la acuesta y, si no se lee, prueba girándola al revés). En la cámara, el botón **↻ Vertical** cambia el marco para escanear la credencial parada.

## Privacidad
- Las imágenes de la INE se guardan en la carpeta **"Padrón Sindical - INE (privado)"** de tu Drive, **sin compartir**. La página solo las muestra con sesión iniciada.
- La foto del gafete se guarda pequeña dentro de la hoja (no es pública).
- Al eliminar un socio, sus imágenes se mandan a la papelera de Drive.
- Por tratarse de datos personales, conviene tener un aviso de privacidad para los socios.

## Usuarios
No hay contraseñas escritas en ningún archivo. Si la hoja todavía no tiene usuarios, al ejecutar `autorizar` se crea el propietario inicial (`gael`) con una **contraseña temporal aleatoria** que aparece en el *Registro de ejecución*; al entrar la primera vez, la app obliga a cambiarla. Después, todos los usuarios se administran desde la app.

## Probar sin conexión
Abre `index.html?demo` (usuario `demo`, contraseña `Demo2026prueba`). Los datos se guardan solo en ese navegador y la lectura de INE usa un ejemplo ficticio.

## Seguridad
- **Contraseñas:** mínimo 10 caracteres, con letras y números, sin el nombre de usuario ni palabras obvias. Se guardan cifradas (no se pueden leer, solo reemplazar).
- **Contraseña débil o temporal:** la app obliga a cambiarla antes de mostrar cualquier dato. La contraseña que pone un administrador a otra persona es temporal.
- **Bloqueo:** 5 intentos fallidos bloquean ese usuario 15 minutos.
- **Sesiones:** duran 6 horas. Cambiar la contraseña, el rol o el nombre de un usuario cierra sus sesiones abiertas.
- **Bitácora** (Administrar → Bitácora, pestaña oculta `Bitacora` en la hoja): accesos, intentos fallidos, bloqueos, altas, ediciones, bajas, quién vio una INE completa y cambios de usuarios.
- **Implementaciones:** deja activa solo una. En Apps Script → Implementar → Administrar implementaciones, **archiva** todas las anteriores: cada una sigue funcionando con su código viejo.
- La hoja, la carpeta de INE y el proyecto de Apps Script no deben compartirse con nadie.

## Usarla como app (sin tienda de apps)
La página es una **app instalable (PWA)**: se agrega a la pantalla de inicio y se abre a pantalla completa, con su ícono "Padrón Sindical", sin barra del navegador.
- **Android / Chrome / Edge:** botón **📲 Instalar app** (arriba en la página o debajo de "Entrar"), o menú ⋮ → *Instalar app*.
- **iPhone / iPad (Safari):** botón **📲 Instalar** → muestra los pasos: Compartir ⬆︎ → *Agregar a pantalla de inicio* → Agregar.
- **Computadora:** botón **💻 Instalar app**. En **Chrome** y **Edge** (Windows, Mac, Linux) se instala con un clic y queda con ícono en el escritorio/barra de tareas, en su propia ventana. En **Safari (Mac, macOS 14+)**: Archivo → *Agregar al Dock*. **Firefox** en computadora no permite instalar apps (usar Chrome o Edge).
- Las actualizaciones que subas a GitHub llegan solas a la app la siguiente vez que se abra con internet.
- Los datos de los socios siempre se consultan en línea (no se guardan en el teléfono).

Archivos de la app: `manifest.webmanifest`, `sw.js`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (deben estar junto a `index.html`).


## Capacidad (pensado para ~4,000 socios, ~40 usuarios y 100–300 registros al día)
- **Lista ligera:** al abrir la app solo se descarga lo que se ve en las tarjetas (~0.6 MB con 4,000 socios). Las fotos se piden conforme aparecen en pantalla y la ficha completa al abrirla.
- **Usuarios:** cada uno en su propia propiedad del script (ya no hay tope de ~36).
- **Fotos del gafete:** pestaña oculta `Fotos`. **INE:** cada lado se guarda con tope de ~400 KB.
- **Guardado:** la INE se sube a Drive antes del turno de guardado, así varias personas pueden guardar a la vez.
- **Lectura automática de INE:** Google limita los documentos que se crean al día en cuentas gratuitas; al llegar al tope la app lo avisa y la INE se guarda igual (los datos se capturan a mano).
- **Prueba de carga:** `PruebaCarga.gs` (aparte, no va en GitHub) mide tiempos reales en una COPIA de la hoja con 4,000 socios falsos.

## Roles y equipo
Cada rol puede todo lo del anterior, más algo. El servidor revisa el permiso en cada acción; la app solo esconde lo que no se puede usar.

| Rol | Puede |
| --- | --- |
| Capturista | Dar de alta socios. Ve y corrige solo lo que él capturó en las últimas 24 h. |
| Consulta | Además ve todo el padrón (sin INE). |
| Supervisor | Además edita cualquier socio y ve/verifica INE. |
| Administrador | Además elimina socios e invita/administra capturistas, consultas y supervisores. |
| Propietario | Además nombra y quita administradores, elimina usuarios y es el único que ve la bitácora. Solo hay uno. |

**Invitar (Administrar → Equipo):** elige el rol y toca *Crear invitación*. Sale un link de **un solo uso que vence en 24 horas**; mándalo por WhatsApp. La persona lo abre, elige su usuario y contraseña, y entra con ese rol. Las invitaciones pendientes se pueden cancelar.

**Administrar personas:** cambiar rol, restablecer contraseña (queda como temporal: la persona la cambia al entrar) y desactivar/reactivar. Cualquier cambio cierra las sesiones abiertas de esa persona. Nadie puede administrar a alguien de su mismo rol o mayor.

**Mi cuenta:** cualquier usuario toca su nombre (arriba a la derecha) para cambiar su contraseña.

**Bitácora (solo propietario):** los últimos 300 movimientos (quién hizo qué y cuándo).

**Emergencia (propietario sin acceso):** en el editor de Apps Script elige la función `rescatePropietario` y dale ▶ Ejecutar. En el *Registro de ejecución* aparece una contraseña temporal para `gael` (pedirá cambiarla al entrar). Solo se puede hacer desde el editor, no desde internet.


## INE: recorte automático y carga rápida
- Al tomar o subir la foto, la app **detecta las 4 esquinas** de la credencial, **quita el fondo** y la **endereza** (aunque esté en ángulo, parada o de lado). Los puntos se pueden mover a mano; abajo se ve "Así se guardará".
- Si quedó de cabeza, el botón **Girar 180°** junto a la vista previa la voltea.
- En la ficha del socio, las dos INE se muestran desde una **copia ligera** (una sola petición). La imagen en alta calidad solo se descarga al tocarla para ampliarla.
- Las copias ligeras se guardan en la pestaña oculta **INE_vista** de la hoja. Las INE registradas antes se aligeran solas la primera vez que se abren.
