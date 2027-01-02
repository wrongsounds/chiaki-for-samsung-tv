/* Chiaki for Samsung TV - UI language (English, Spanish, French, German or Portuguese).
 * Default: the saved choice, otherwise the TV/browser language
 * (es, fr, de or pt if it starts with that code, English for everything else).
 * The UI strings in the source are Spanish; in EN mode the DOM text
 * (text nodes and attributes) is translated with a dictionary and rules.
 * Changing the language stores the preference and reloads the app. */
(function() {
  'use strict';

  var KEY = 'uiLang';
  var SUPPORTED = ['es', 'en', 'fr', 'de', 'pt', 'ru'];
  var guess = ((navigator.language || '').slice(0, 2) || 'en').toLowerCase();
  var lang = SUPPORTED.indexOf(guess) >= 0 ? guess : 'en';
  try {
    var saved = localStorage.getItem(KEY);
    if (SUPPORTED.indexOf(saved) >= 0) lang = saved;
  } catch (e) {}
  var EXTRA = (window.I18N_LANGS && window.I18N_LANGS[lang]) || null;
  if (lang !== 'es' && lang !== 'en' && !EXTRA) lang = 'en';
  document.documentElement.setAttribute('lang', lang);

  // español -> inglés (textos exactos)
  var ES2EN = {
    'Escanea el QR con el móvil.': 'Scan the QR with your phone.',
    'Datos del sistema en pantalla.': 'System data on screen.',
    'Escanea el QR con el móvil: se abre el formulario con tu versión y modelo ya puestos.': 'Scan the QR with your phone: the form opens with your version and model already filled in.',
    'Escanea el QR: se abre el formulario con tu versión y modelo ya puestos.': 'Scan the QR: the form opens with your version and model already filled in.',
    'Borrar': 'Delete',
    'Escanea para dar una estrella, contarnos tu tele o invitarme a un café': 'Scan to give a star, tell us your TV or buy me a coffee',
    'Consolas, sesión PSN y ajustes.': 'Consoles, PSN session and settings.',
    'Datos del sistema en pantalla. No se envía a ningún sitio.': 'System data on screen. Nothing is sent anywhere.',
    'Si algo falla': 'If something goes wrong',
    'Ver informe muestra en pantalla datos del sistema para diagnosticar el fallo; no se envía a ningún sitio. Después, escanea el QR con el móvil: se abre el formulario de GitHub con la versión y el modelo de tu tele ya rellenados.': 'Show report puts system data on screen to diagnose the problem; nothing is sent anywhere. Then scan the QR with your phone: the GitHub form opens with the app version and your TV model already filled in.',
    'Escanea el QR': 'Scan the QR',
    'Informar de un problema': 'Report a problem',
    'Escanea el QR con el móvil: se abre el formulario de GitHub con la versión y el modelo de tu tele ya rellenados. No se envía nada desde la tele.': 'Scan the QR with your phone: the GitHub form opens with the app version and your TV model already filled in. Nothing is sent from the TV.',
    'La vinculación ya no vale. Vuelve a añadir la consola con el código de 8 cifras.': 'The pairing is no longer valid. Add the console again with the 8-digit code.',
    'La consola no responde. Si está en reposo usa Despertar consola; si no, comprueba la red.': 'The console is not answering. If it is in Rest Mode use Wake console; otherwise check the network.',
    'La tele no llega a la consola. Comprueba que están en la misma red (mejor con cable).': 'The TV cannot reach the console. Check that they are on the same network (a cable is best).',
    'La versión de la consola no es compatible. Actualiza el software de la PlayStation.': 'This console version is not supported. Update the PlayStation system software.',
    'La tele no pudo mostrar el vídeo. Prueba Equilibrado o Rápido en Ajustes.': 'The TV could not show the video. Try Balanced or Fast in Settings.',
    'Te damos la bienvenida a Chiaki': 'Welcome to Chiaki',
    'Juega a tu PlayStation desde la tele.': 'Play your PlayStation from your TV.',
    'Empezar': 'Start',
    'Omitir': 'Skip',
    'Siguiente': 'Next',
    'Atrás': 'Back',
    'Terminar': 'Finish',
    'Terminar y añadir consola': 'Finish and add console',
    'Prepara tu consola': 'Get your console ready',
    'En la PS5, activa el uso a distancia: Ajustes › Sistema › Uso a distancia. En la PS4: Ajustes › Conexión de Remote Play.': 'On the PS5, turn on Remote Play: Settings › System › Remote Play. On the PS4: Settings › Remote Play Connection Settings.',
    'Deja la consola encendida o en reposo, en la misma red que la tele (mejor con cable).': 'Leave the console on or in Rest Mode, on the same network as the TV (a cable is best).',
    'Al terminar, pulsa Añadir consola y escribe el código de 8 cifras que sale en la PlayStation.': 'When you finish, press Add console and type the 8-digit code shown on the PlayStation.',
    'Consola encontrada en tu red.': 'Console found on your network.',
    'Elige la calidad de imagen': 'Choose the picture quality',
    'Puedes cambiarla después en Ajustes. Si tu red va justa, elige Rápido.': 'You can change it later in Settings. If your network is tight, pick Fast.',
    '720p, red justa o Wi-Fi flojo': '720p, for a tight network or weak Wi-Fi',
    '1080p a 60 fps, lo recomendado': '1080p at 60 fps, recommended',
    'Para red por cable': 'For a wired network',
    'Ajustes': 'Settings', 'Añadir consola': 'Add console', 'Añadir cuenta': 'Add account',
    '¿Te funciona?': 'Does it work for you?', 'Invítame a un café': 'Buy me a coffee',
    'Acerca de': 'About', 'Versión': 'Version', 'Licencia': 'License', 'Basado en': 'Based on', 'chiaki-ng, chiaki-tv': 'chiaki-ng, chiaki-tv', 'Hay una versión nueva:': 'A new version is available:', 'Actualízala con Apps2Samsung o desde GitHub.': 'Update it with Apps2Samsung or from GitHub.', 'Basado en chiaki-ng y chiaki-tv · Licencia AGPL-3.0': 'Based on chiaki-ng and chiaki-tv · AGPL-3.0 license',
    'Mando detectado en la tele': 'Controller detected on the TV', 'Red local': 'Local network',
    'Sesión PSN iniciada': 'PSN signed in', 'Sesión PSN': 'PSN session',
    'Sesión PSN activa': 'PSN session active',
    'código de la cuenta, no el nombre': 'account code, not the name',
    'p. ej. TV': 'e.g. TV',
    'pega la URL o el código de Sony': 'paste the Sony URL or code',
    'Account ID de PSN (base64)': 'PSN Account ID (base64)',
    'Amarillo o L1+R1+L3+R3 abren y cierran este panel · Cruceta para moverte · OK o ✕ para elegir':
      'Yellow or L1+R1+L3+R3 opens/closes this panel · D-pad to move · OK or ✕ to select',
    'Pulsa': 'Press', 'para abrir el menú': 'to open the menu',
    'Bitrate': 'Bitrate', 'Bitrate en casa': 'Bitrate at home', 'Bitrate por internet': 'Bitrate over internet',
    'Borrar todos los datos': 'Delete all data', 'Cancelar': 'Cancel', 'Cerrar': 'Close',
    'Cerrar sesión': 'Sign out', 'Conectando…': 'Connecting…', 'Conectar': 'Connect',
    'Códec': 'Codec', 'Código de vinculación': 'Pairing code', 'Datos de la conexión': 'Connection details',
    'Despertar consola': 'Wake console',
    'El código de 8 cifras sale en tu PlayStation, con la cuenta que quieras vincular: Ajustes › Sistema › Uso a distancia › Vincular dispositivo.':
      'The 8-digit code is shown on your PlayStation, with the account you want to link: Settings › System › Remote Play › Link Device.',
    'Enviar': 'Send', 'Enviar informe': 'Send report',
    'Escanea el QR con otro dispositivo. El teclado de SmartThings facilita copiar y pegar la URL de redirección.':
      'Scan the QR with another device. The SmartThings keyboard makes it easy to copy and paste the redirect URL.',
    'Presentados': 'Displayed', 'Descartados': 'Dropped', 'Fotogramas': 'Frames', 'Fotogramas por segundo': 'Frames per second', 'Guardar': 'Save',
    'Guardar sesión': 'Save session', 'IP de la consola': 'Console IP',
    'No hay sesiones guardadas': 'No saved sessions',
    'Nombre para mostrar (opcional)': 'Display name (optional)',
    'PIN de acceso de la consola': 'Console access PIN',
    'Es el PIN del usuario en la consola (Ajustes › Usuarios y cuentas), no el de tu cuenta PSN.':
      'This is the PIN of the user on the console (Settings › Users and Accounts), not your PSN account PIN.',
    'Resolución': 'Resolution', 'Salir': 'Exit', 'Tipo de consola': 'Console type',
    'Táctil DualSense': 'DualSense touchpad', 'URL de redirección de PSN': 'PSN redirect URL',
    'Ver QR de inicio de sesión': 'Show sign-in QR', 'Iniciar sesión desde el móvil': 'Sign in from your phone',
    'Ver enlace de Sony': 'Show Sony link', 'Sin sesión': 'Signed out', 'Sesión iniciada': 'Signed in',
    'Mantenimiento': 'Maintenance',
    'Mando': 'Controller', 'Usar el móvil como mando': 'Use your phone as a controller',
    'El móvil tiene que estar en la misma red Wi-Fi que la tele.': 'Your phone must be on the same Wi-Fi network as the TV.',
    'Esperando al móvil': 'Waiting for the phone', 'Móvil conectado': 'Phone connected',
    'Escribe en el móvil': 'Type on your phone',
    'Prueba de red': 'Network test', 'Probar': 'Test', 'Repetir': 'Again', 'Usar': 'Use it', 'Midiendo…': 'Measuring…',
    'Comprueba la conexión con tu consola y recomienda una calidad.': 'Checks the connection to your console and recommends a quality.',
    'Red buena: estable y sin pérdidas. Recomendado: Máxima calidad.': 'Good network: steady, no losses. Recommended: Max quality.',
    'Red normal: algún altibajo. Recomendado: Equilibrado.': 'Fair network: a few ups and downs. Recommended: Balanced.',
    'Red débil: se pierden datos o va a tirones. Recomendado: Rápido.': 'Weak network: data is lost or the picture stutters. Recommended: Fast.',
    'La consola no responde. Enciéndela o ponla en reposo y repite.': 'The console does not answer. Turn it on or put it in Rest Mode and try again.',
    'Hecho. Pulsa Guardar para aplicarlo.': 'Done. Press Save to apply it.',
    'Se pierde algún dato. Recomendado: Equilibrado.': 'Some data is lost. Recommended: Balanced.',
    'No se pierde nada. Para recomendarte calidad, enciende la consola y repite.': 'Nothing is lost. To suggest a quality, turn the console on and test again.',
    'Añade antes una consola.': 'Add a console first.',
    'Conexión débil: se pierden datos. Prueba con cable o acerca el router.': 'Weak connection: data is being lost. Try a cable or move the router closer.',
    'Conexión débil: la imagen va a tirones. Prueba con cable o acerca el router.': 'Weak connection: the picture stutters. Try a cable or move the router closer.',
    'Conexión débil: la imagen va a tirones. Baja a': 'Weak connection: the picture stutters. Switch to',
    'en Ajustes.': 'in Settings.', 'Abre el mando en el móvil para escribir': 'Open the phone controller to type',
    'Pon el móvil en horizontal y juega': 'Turn the phone sideways and play',
    'Listo': 'Done', 'Conectar mando Bluetooth': 'Connect a Bluetooth controller', 'Desconectar móvil': 'Disconnect phone',
    'Mando. Pulsa para conectar un mando o usar el móvil': 'Controller. Press to connect one or use your phone',
    'Informe técnico': 'Technical report', 'Ver informe': 'View report',
    'Muestra en pantalla datos del sistema para diagnosticar fallos. No se envía a ningún sitio.': 'Shows system data on screen to help diagnose problems. Nothing is sent anywhere.',
    'Informe generado. No se envía a ningún sitio.': 'Report generated. Nothing is sent anywhere.',
    '¿Sin móvil a mano? Pegar la dirección aquí ▾': 'No phone handy? Paste the address here ▾',
    '¿Sin móvil a mano? Pegar la dirección aquí ▴': 'No phone handy? Paste the address here ▴',
    'Cuenta:': 'Account:',
    'Esta cuenta se usa al vincular consolas y para jugar por internet.': 'This account is used when pairing consoles and for playing over the internet.',
    'Genera un informe técnico para ayudar a encontrar fallos.': 'Creates a technical report to help track down problems.',
    'Elimina consolas vinculadas, sesión PSN y ajustes.': 'Removes paired consoles, the PSN session and settings.',
    'Iniciar sesión PSN con el móvil': 'Sign in to PSN with your phone',
    'Cambiar': 'Change',
    'Opciones avanzadas': 'Advanced options', 'Ocultar opciones avanzadas': 'Hide advanced options',
    'Sirve para jugar desde fuera de casa y para rellenar tu cuenta al vincular una consola.': 'Lets you play away from home and fills in your account when you pair a console.',
    'Escanea el QR con el móvil': 'Scan the QR with your phone', 'Escribe este código': 'Type this code',
    'Inicia sesión en Sony y pega la dirección que te da': 'Sign in at Sony and paste the address it gives you', 'Ocultar enlace de Sony': 'Hide Sony link',
    'Recibida la dirección desde el móvil…': 'Address received from your phone…', 'Ver enlace': 'Show link', 'Ocultar enlace': 'Hide link',
    'Vincular': 'Pair', 'Vincular automáticamente': 'Pair automatically',
    'Vincular con la consola': 'Pair with console', 'Vídeo': 'Video', '◉ Botón PS': '◉ PS button',
    'Encendida': 'On', 'En reposo': 'Rest Mode', 'Sin conexión': 'Offline',
    'Vinculada': 'Paired', 'Sin vincular': 'Not paired', 'Despertar': 'Wake', 'Eliminar': 'Remove', 'Usuario sin nombre': 'Unnamed user', 'Conectado': 'Connected',
    'Recibiendo toque': 'Receiving touch', 'Guardado.': 'Saved.', 'Datos borrados.': 'Data deleted.',
    '¿Borrar?': 'Delete?', 'Cargando Chiaki': 'Loading Chiaki',
    'NAT: comprobando': 'NAT: checking', 'NAT: buena': 'NAT: good', 'NAT: moderada': 'NAT: moderate',
    'NAT: bloqueada': 'NAT: blocked', 'NAT: desconocida': 'NAT: unknown',
    'Ninguna todavía: puedes añadirla por IP abajo.': 'None yet: you can add one by IP below.',
    'Conectando por internet…': 'Connecting over the internet…',
    'Despertando la consola…': 'Waking the console…',
    'La consola no responde. Inténtalo otra vez.': 'The console is not responding. Try again.',
    'Esa cuenta ya está guardada. Escribe el Account ID de la otra cuenta.':
      'That account is already saved. Enter the Account ID of the other account.',
    'Account ID no válido': 'Invalid Account ID',
    'Rellena la IP de la consola, el Account ID de PSN y el código de 8 cifras.':
      'Fill in the console IP, the PSN Account ID and the 8-digit code.',
    'Vinculando…': 'Pairing…',
    'La vinculación automática necesita la consola en tu red y el Account ID.':
      'Automatic pairing needs the console on your network and the Account ID.',
    'Inicia sesión en PSN y vuelve a probar la vinculación automática.':
      'Sign in to PSN and try automatic pairing again.',
    'Vinculando automáticamente por PSN…': 'Pairing automatically via PSN…',
    'Buscando consolas en tu red…': 'Looking for consoles on your network…',
    'Buscando consolas en tu red… Ninguna todavía: puedes añadirla por IP abajo.': 'Looking for consoles on your network… None yet: you can add one by IP below.',
    'Vibración': 'Vibration',
    'La IP de la consola no es válida. Ejemplo: 192.168.1.20':
      'The console IP is not valid. Example: 192.168.1.20',
    'El Account ID no es válido. Son 11 o 12 caracteres con el código de la cuenta, no el nombre de usuario.':
      'The Account ID is not valid. It is 11 or 12 characters with the account code, not the username.',
    'El código de vinculación tiene 8 cifras.':
      'The pairing code has 8 digits.',
    'No se pudo conectar con la consola. Revisa la IP y que la consola y la tele estén en la misma red.':
      'Could not reach the console. Check the IP and that the console and the TV are on the same network.',
    'La consola no respondió a tiempo. Comprueba que esté encendida y vuelve a intentarlo.':
      'The console did not answer in time. Check that it is turned on and try again.',
    'La consola ha rechazado el código de vinculación. Genera uno nuevo e inténtalo otra vez.':
      'The console rejected the pairing code. Generate a new one and try again.',
    'El Account ID no es válido para vincular. Revisa que sea el de la cuenta de la consola.':
      'The Account ID is not valid for pairing. Check that it belongs to the account on the console.',
    'La consola ya está ocupada con otra sesión. Ciérrala o reinicia la consola.':
      'The console is busy with another session. Close it or restart the console.',
    'La versión de uso a distancia de la consola no es compatible. Actualiza el software de la consola.':
      'The Remote Play version of the console is not compatible. Update the console software.',
    'No se pudo vincular. Revisa el código y que el uso a distancia esté activado.':
      'Could not pair. Check the code and that Remote Play is enabled.',
    'Pulsa otra vez para borrar consolas, vinculaciones, sesión de PSN y ajustes.':
      'Press again to delete consoles, pairings, PSN session and settings.',
    'Quedaba abierta una sesión anterior. Ya se ha cerrado: vuelve a conectar.':
      'A previous session was still open. It has been closed: connect again.',
    'La consola ya tiene otra sesión de uso a distancia. Ciérrala o reinicia la PS5.':
      'The console already has another Remote Play session. Close it or restart the PS5.',
    'El uso a distancia de la consola ha fallado. Reinicia la PS5.':
      'Remote Play on the console failed. Restart the PS5.',
    'La consola ha cerrado la sesión. Si has entrado con el mando, usa una cuenta distinta a la de la tele.':
      'The console closed the session. If you signed in with the controller, use a different account from the TV.',
    'No se pudo conectar. Comprueba que la PS5 está encendida y con el uso a distancia activado.':
      'Could not connect. Check that the PS5 is on and Remote Play is enabled.',
    'Vuelve a conectar. Si se repite, cierra la app y reinicia la PS5.':
      'Connect again. If it keeps happening, close the app and restart the PS5.',
    'Conexión inestable. Prueba el preajuste Equilibrado en Ajustes.':
      'Unstable connection. Try the Balanced preset in Settings.',
    'PIN incorrecto: prueba otra vez': 'Wrong PIN: try again',
    // ps5-ui
    'Rápido': 'Fast', 'Equilibrado': 'Balanced', 'Máxima calidad': 'Max quality',
    'Calidad de vídeo': 'Video quality', 'Batería del mando baja': 'Controller battery low', 'El giro del mando no responde: apágalo y vuelve a encenderlo': 'Controller motion is not responding: turn it off and on again', 'Ajustes para': 'Settings for', 'Cada consola puede tener su propia calidad. Guarda para aplicar los cambios.': 'Each console can have its own quality. Save to apply the changes.', 'Todas': 'All', 'Usar los generales': 'Use the general ones', 'Preajuste': 'Preset',
    'Elige un punto de partida y afina los detalles si quieres.': 'Pick a starting point and fine-tune the details if you like.',
    'Más resolución da una imagen más nítida y necesita más ancho de banda.': 'Higher resolution gives a sharper picture and needs more bandwidth.',
    'La PS4 y la PS4 Slim llegan como máximo a 720p.': 'The PS4 and PS4 Slim reach 720p at most.',
    'Vibración del mando': 'Controller vibration', 'Intensidad de la vibración, en el juego y en los menús.': 'Vibration strength, in games and in menus.', 'Apagada': 'Off', 'Activada': 'On', 'Conectar al abrir': 'Connect on start', 'Avanzado': 'Advanced', 'Modo de vídeo compatible': 'Compatible video mode', 'En Automático se activa en teles de 2025 en adelante. Actívalo si la imagen sale negra o congelada.': 'On Auto it turns on for 2025 TVs and newer. Turn it on if the picture is black or frozen.', 'Normal': 'Normal', 'Panel táctil del mando': 'Controller touchpad', 'Con «Solo al pulsar», rozar el panel no hace nada. Requiere el complemento DualSense.': 'With “Click only”, touching the pad does nothing. Requires the DualSense add-on.', 'Solo al pulsar': 'Click only', 'Salir y poner en reposo': 'Exit and enter Rest Mode', 'Con una sola consola, se conecta al abrir la app. Cualquier tecla lo cancela.': 'With a single console, it connects when the app opens. Any key cancels.', 'Conectando sola… pulsa cualquier tecla para cancelar': 'Connecting… press any key to cancel', 'Suave': 'Soft', 'Fuerte': 'Strong',
    'Menú de partida': 'Game menu',
    'Volver a la partida': 'Back to the game',
    'Juego': 'Game',
    'Conexión': 'Connection',
    'Cruceta: moverte · ✕: elegir · ○: volver': 'Directional: move · ✕: select · ○: back',
    'Elegir': 'Select',
    'Volver': 'Back',
    'Botón': 'Button',
    'Estado de la sesión': 'Session status',
    'Se renueva sola': 'Renews by itself',
    'Jugar desde fuera de casa': 'Play away from home',
    'Rellenar tu cuenta al vincular': 'Fill in your account when pairing',
    'Consolas guardadas': 'Saved consoles',
    'Ninguna consola vinculada todavía': 'No console paired yet',
    'Se usa al vincular consolas y para jugar por internet.': 'It is used to pair consoles and to play over the internet.',
    'Cruceta: desplazar': 'D-pad: scroll',
    'Cambiar de opción': 'Switch option',
    'Reconectar': 'Reconnect', 'Salir de la partida': 'Leave game', 'Recuperando la partida…': 'Recovering your game…', 'Personalizado: has cambiado algún detalle.': 'Custom: you changed a detail.', 'Vibración: Apagada': 'Vibration: Off', 'Vibración: Suave': 'Vibration: Soft', 'Vibración: Normal': 'Vibration: Normal', 'Vibración: Fuerte': 'Vibration: Strong',
    'Fluidez': 'Smoothness', '60 fps se nota más en juegos de acción.': '60 fps is most noticeable in action games.',
    'Calidad en casa (Wi-Fi / cable)': 'Quality at home (Wi-Fi / cable)',
    'Calidad por internet': 'Quality over the internet',
    'Un valor más bajo evita cortes fuera de casa.': 'A lower value avoids drops away from home.',
    'Códec de vídeo': 'Video codec',
    'H.265 comprime mejor. HDR10 añade rango dinámico si tu tele es compatible.': 'H.265 compresses better. HDR10 adds dynamic range if your TV supports it.',
    'Mando detectado en la tele. Pulsa para conectar un mando': 'Controller detected on the TV. Press to connect a controller',
    'Para conectar el mando: Ajustes › General › Administrador de dispositivos externos › Lista de dispositivos Bluetooth. Pon el mando en modo vinculación (PS + Compartir).': 'To connect a controller: Settings › General › External Device Manager › Bluetooth Device List. Put the controller in pairing mode (PS + Share).',
    'En Auto, la consola elige la calidad.': 'On Auto, the console picks the quality.',
    'Automático': 'Auto',
    'Mando en uso': 'Controller in use',
    'Ningún mando conectado': 'No controller connected',
    'Sin mando': 'No controller',
    'Mando Bluetooth': 'Bluetooth controller',
    'Abre los ajustes de la tele para emparejar un mando DualSense, DualShock o Xbox.': 'Opens the TV settings to pair a DualSense, DualShock or Xbox controller.',
    'Con un QR, el móvil se convierte en un mando.': 'With a QR code, your phone becomes a controller.',
    'Abrir': 'Open',
    'Idioma': 'Language',
    'Cambiar mando': 'Change controller',
    'Móvil como mando': 'Phone as controller',
    'Probar el mando': 'Test the controller',
    'Comprueba que la tele reconoce los botones, los palos y los gatillos.': 'Checks that the TV recognizes the buttons, sticks and triggers.',
    'Pulsa un botón del mando para empezar.': 'Press a button on the controller to start.',
    'Mantén ○ para salir. Con el mando de la tele, pulsa Volver.': 'Hold ○ to leave. With the TV remote, press Back.',
    'Reconectar si se corta': 'Reconnect if it drops',
    'Si se corta la conexión, la app vuelve a conectar sola con menos calidad.': 'If the connection drops, the app reconnects by itself at a lower quality.',
    'Modo juego de la tele': 'TV Game Mode',
    'Reduce el retraso de la imagen. Se activa solo durante la partida y se apaga al salir. Necesita el puente del DualSense.': 'Reduces the picture delay. It turns on only during play and off when you leave. Needs the DualSense bridge.',
    'Zona muerta de los palos': 'Stick dead zone',
    'Ignora los movimientos pequeños de los palos. Úsala si el mando se mueve solo.': 'Ignores small stick movements. Use it if the controller moves by itself.',
    'Baja': 'Low',
    'Media': 'Medium',
    'Alta': 'High',
    'Disposición de los botones': 'Button layout',
    'Micrófono: Apagado': 'Microphone: Off',
    'Micrófono: Encendido': 'Microphone: On',
    'Micrófono: Silenciado': 'Microphone: Muted',
    'Cambia qué botón hace qué en la partida. No afecta a los menús ni al móvil como mando.': 'Changes which button does what in the game. Menus and the phone as a controller are not affected.',
    '✕ y ○ cambiados': '✕ and ○ swapped',
    'L1/R1 y L2/R2 cambiados': 'L1/R1 and L2/R2 swapped',
    'Sí': 'Yes',
    'No': 'No',
    'Estadísticas en pantalla': 'On-screen stats',
    'Muestra los fps y los Mbps en una esquina mientras juegas.': 'Shows the fps and Mbps in a corner while you play.',
    'Apagadas': 'Off',
    'Activadas': 'On',
    'Atajo del menú de la partida': 'In-game menu shortcut',
    'Cómo abrir el menú con el mando. El botón amarillo de la tele siempre funciona.': 'How to open the menu with the controller. The yellow button on the TV remote always works.',
    'Solo amarillo': 'Yellow only',
    'Calidad automática': 'Auto quality',
    'Baja la calidad de la siguiente sesión si la conexión falló y la recupera tras dos sesiones estables.': 'Lowers the quality of the next session if the connection failed, and restores it after two stable sessions.'
  };

  // textos con parte variable: [regex ES, reemplazo EN]
  var RULES = [
    [/^(\d+) consolas encontradas en tu red\.$/, '$1 consoles found on your network.'],
    [/^Batería del mando baja \((\d+)%\)$/, 'Controller battery low ($1%)'],
    [/^Batería del mando: (\d+)%$/, 'Controller battery: $1%'],
    [/^Vinculada con (.*)$/, 'Paired with $1'],
    [/^Vinculada automáticamente con (.*)$/, 'Paired automatically with $1'],
    [/^No se pudo vincular: (.*)$/, 'Could not pair: $1'],
    [/^Falló la vinculación automática: (.*)$/, 'Automatic pairing failed: $1'],
    [/^Sesión PSN: (.*)$/, 'PSN session: $1'],
    [/^Se cortó la conexión\. Reconectando con menos carga \((.*)\)…$/, 'Connection lost. Reconnecting with a lighter load ($1)…'],
    [/^Calidad automática: (.*) \(las últimas sesiones tuvieron mala conexión\)$/, 'Auto quality: $1 (recent sessions had a weak connection)'],
    [/^Desconectado\. (.*)$/, function(m, rest) { return 'Disconnected. ' + (Object.prototype.hasOwnProperty.call(ES2EN, rest) ? ES2EN[rest] : rest); }]
  ];

  // restos en inglés -> español (solo se aplican en modo ES)
  var EN2ES = {
    'No saved PSN logins': 'No hay sesiones PSN guardadas',
    'Saved PSN login': 'Sesión PSN guardada',
    'Remove this user': 'Quitar este usuario',
    'PSN login QR code': 'Código QR de inicio de sesión PSN',
    'Stream stats': 'Estadísticas de la conexión',
    'Send debug': 'Enviar informe',
    'paste PSN OAuth token': 'pega el token OAuth de PSN',
    'PSN token (for remote play over the internet · experimental)': 'Token de PSN (para jugar por internet · experimental)',
    'PSN login is not available in this build.': 'El inicio de sesión PSN no está disponible en esta versión.',
    'Saving PSN login…': 'Guardando sesión PSN…',
    'PSN login failed.': 'No se pudo iniciar sesión en PSN.',
    'PSN login cleared.': 'Sesión PSN borrada.',
    'Collecting debug report…': 'Recopilando informe…',
    'Debug report shared.': 'Informe enviado.',
    'Debug report shown below.': 'Informe mostrado abajo.',
    'Opening issue page; report also shown below.': 'Abriendo la página de incidencias; el informe también aparece abajo.',
    'Active (HEVC HDR10)': 'Activo (HEVC HDR10)',
    'On — HEVC HDR10': 'Sí — HEVC HDR10',
    'Requested': 'Solicitado',
    'Off': 'No',
    'Auto': 'Automático',
    'PlayStation 4 (≥ 8.0)': 'PlayStation 4 (≥ 8.0)'
  };

  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  var table = lang === 'es' ? EN2ES : ES2EN;
  var rules = lang === 'es' ? [] : RULES;
  if (EXTRA) {
    // French, German, Portuguese: own texts first, English for anything missing
    table = {};
    Object.keys(ES2EN).forEach(function(k) { table[k] = ES2EN[k]; });
    Object.keys(EXTRA.t).forEach(function(k) { table[k] = EXTRA.t[k]; });
    rules = RULES.map(function(r, i) {
      if (i === RULES.length - 1) {
        return [r[0], function(m, rest) { return EXTRA.disc + (Object.prototype.hasOwnProperty.call(table, rest) ? table[rest] : rest); }];
      }
      return [r[0], EXTRA.r[i]];
    });
  }
  var rules2 = [
    [/^Active PSN login: (.*)$/, 'Sesión PSN activa: $1'],
    [/^PSN login saved: (.*)$/, 'Sesión PSN guardada: $1']
  ];
  if (lang === 'es') rules = rules2;

  function tr(s) {
    if (!s) return s;
    var m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
    var core = m[2].replace(/\.\.\./g, '…').replace(/\s+/g, ' ');
    if (!core) return s;
    var out;
    if (Object.prototype.hasOwnProperty.call(table, core)) out = table[core];
    else {
      for (var i = 0; i < rules.length; i++) {
        if (rules[i][0].test(core)) { out = core.replace(rules[i][0], rules[i][1]); break; }
      }
    }
    if (out == null || out === core) {
      if (lang !== 'es' && /[áéíóúñ¿¡]/i.test(core)) {
        (window.__i18nMissing = window.__i18nMissing || {})[core] = 1;
      }
      return s;
    }
    return m[1] + out + m[3];
  }

  function doNode(n) {
    if (n.nodeType === 3) {
      var p = n.parentNode;
      if (p && (p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE' || p.nodeName === 'TEXTAREA')) return;
      var t = tr(n.nodeValue);
      if (t !== n.nodeValue) n.nodeValue = t;
      return;
    }
    if (n.nodeType !== 1 || n.nodeName === 'SCRIPT' || n.nodeName === 'STYLE') return;
    ATTRS.forEach(function(a) {
      if (n.hasAttribute(a) && !(a === 'placeholder' && /^[\d.]+$/.test(n.getAttribute(a)))) {
        var v = n.getAttribute(a), t = tr(v);
        if (t !== v) n.setAttribute(a, t);
      }
    });
    for (var c = n.firstChild; c; c = c.nextSibling) doNode(c);
  }

  var busy = false;
  function run(node) {
    if (busy) return;
    busy = true;
    try { doNode(node); } finally { busy = false; }
  }

  function start() {
    run(document.body);
    new MutationObserver(function(list) {
      if (busy) return;
      list.forEach(function(r) {
        if (r.type === 'childList') {
          Array.prototype.forEach.call(r.addedNodes, run);
        } else if (r.type === 'characterData') {
          run(r.target);
        } else if (r.type === 'attributes') {
          run(r.target);
        }
      });
    }).observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
  }

  var LANG_LIST = [['es', 'Español'], ['en', 'English']];
  ['fr', 'de', 'pt', 'ru'].forEach(function(c) {
    if (window.I18N_LANGS && window.I18N_LANGS[c]) LANG_LIST.push([c, window.I18N_LANGS[c].name]);
  });

  window.I18N = {
    lang: lang,
    langs: LANG_LIST,
    t: tr,
    set: function(l) {
      l = SUPPORTED.indexOf(l) >= 0 && (l === 'es' || l === 'en' || (window.I18N_LANGS && window.I18N_LANGS[l])) ? l : 'en';
      try { localStorage.setItem(KEY, l); } catch (e) {}
      if (window.schedulePersistentBackup) { try { window.schedulePersistentBackup(); } catch (e) {} }
      setTimeout(function() { location.reload(); }, 150);
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
