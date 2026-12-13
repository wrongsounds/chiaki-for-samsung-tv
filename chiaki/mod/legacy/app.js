// Chiaki for Samsung TV, modo antiguo (2016-2019). Interfaz propia sobre el motor de chiaki-tv (AGPL-3.0).
// ES5 para Chrome 47. Habla con el módulo con mensajes JSON: {cmd:...} sale, {ev:...} llega.
// Yerel modulle JSON metin mesajlariyla konusur: {cmd:...} gider, {ev:...} gelir.
(function () {
  'use strict';
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 10009, RED: 403, GREEN: 404, YELLOW: 405,
              BLUE: 406, INFO: 457, EXIT: 10182 };
  var IME_DONE = 65376, IME_CANCEL = 65385;   // keys of the TV on-screen keyboard
  var STREAM_KEYS = {};
  STREAM_KEYS[KEY.LEFT] = 'left'; STREAM_KEYS[KEY.UP] = 'up'; STREAM_KEYS[KEY.RIGHT] = 'right';
  STREAM_KEYS[KEY.DOWN] = 'down'; STREAM_KEYS[KEY.OK] = 'ok'; STREAM_KEYS[KEY.RED] = 'red';
  STREAM_KEYS[KEY.GREEN] = 'green'; STREAM_KEYS[KEY.YELLOW] = 'yellow'; STREAM_KEYS[KEY.BLUE] = 'blue';
  var RESOLUTIONS = [540, 720, 1080], FPS = [30, 60];
  var CONFIG_KEY = 'chiakitv.config';
  var isTizen = typeof window.tizen !== 'undefined';

  function $(id) { return document.getElementById(id); }
  function show(el, on) { el.className = el.className.replace(/\s*hidden/g, '') + (on ? '' : ' hidden'); }

  var S = null;             // modulden gelen son durum
  var nacl = null;
  var gotReady = false;
  var streaming = false;
  var focusIndex = 0, focusables = [], userMoved = false;
  var consolesKey = '';
  var held = {};            // akista basili tutulan tuslar
  var backTimer = null, exitOpen = false, fatalOpen = false;
  var down = {};            // su an fiziksel olarak basili tuslar (tekrar olaylarini ayirmak icin)
  var exitNeedsBackUp = false;  // cikis sorusu uzun basisla acildi: Geri birakilana kadar Geri'yi yok say
  var lastIp = '';
  var pinValue = '', pinFocus = 0, pinKeys = [], pinShown = false;
  var pairing = false, pairDuid = '';   // typing the console's pairing code
  var cardDuid = '';                    // last console card that had the focus
  var hudTimer = null;
  var menuOpen = false, menuFocus = 0, tipTimer = null, lastStats = null, ignoreUntilUp = {};
  var panel = null, panelSaved = 0, qrUrl = '', tab = 'video', draft = null, wipeArmed = false, wiping = false;
  var HOME_IDS = ['pad-chip', 'btn-add', 'btn-settings'];
  var GLOBAL_KEY = 'chiakitv.global', PROFILES_KEY = 'chiakitv.profiles';
  var applied = null;       // quality sent to the module for the current connection
  var retry = null, RETRIES = 3, RETRY_WAIT = 3000, lastPhase = '';
  var RATES = [0, 5000, 8000, 10000, 15000, 20000];
  var PRESETS = [{ id: 'fast', resolution: 540, fps: 60, bitrate: 5000 }, { id: 'bal', resolution: 720, fps: 60, bitrate: 10000 },
                 { id: 'max', resolution: 1080, fps: 30, bitrate: 20000 }];
  var MENU_IDS = ['m-resume', 'm-disconnect', 'm-sleep'];

  // ---- dil -------------------------------------------------------------------
  // Tek dil ayari modulde durur (durumdaki 'lang'). Buradaki kayit yalnizca acilista yanlis dil gorunmesin diye.
  var LANGS = ['es', 'en'], LANG_NAMES = { es: 'Español', en: 'English' };
  var LANG_KEY = 'uiLang';   // misma clave que la interfaz principal
  var I18N = {
    en: {
      add_console: 'Add console', tab_general: 'General', tab_video: 'Video', tab_maint: 'Maintenance', tab_about: 'About', video_quality: 'VIDEO QUALITY',
      opt_for: 'Settings for', for_desc: 'Each console can have its own quality. Press Save.', for_all: 'All',
      reconnecting: 'Connection lost. Reconnecting ({0} of {1})',
      opt_preset: 'Preset', preset_desc: 'Pick a starting point and fine-tune the details if you like.', preset_fast: 'Fast', preset_bal: 'Balanced', preset_max: 'Best quality',
      opt_auto: 'Connect on start', auto_desc: 'With a single console, it connects when the app opens. Any key cancels.', auto_soon: 'Connecting to {0}… press any key to cancel',
      advanced: 'ADVANCED', opt_exact: 'Try 1080p on PS4 (experimental)', exact_desc: 'Does not drop to 720p and 10 Mbit/s by itself. If it will not connect, turn it off.',
      opt_rate: 'Bitrate', rate_desc: 'In Mbit/s. Lower it if the picture stutters.', opt_lat: 'Low latency', lat_desc: 'Less delay while playing.',
      on: 'On', off: 'Off', save: 'Save', done: 'Done', report_title: 'Technical report',
      report_desc: 'Shows system data on screen to diagnose problems. Nothing is sent anywhere.', report_btn: 'Show report',
      wipe: 'Delete all data', wipe_again: 'Press again to delete', wipe_desc: 'Removes the PSN session and the settings.',
      pad_title: 'Controller', pad_phone: 'Use your phone as a controller', pad_wifi: 'The phone must be on the same Wi-Fi as the TV.',
      pad_wait: 'Waiting for the phone', pad_on: 'Phone connected', pad_step3: 'Hold the phone sideways and play', pad_bt: 'Connect Bluetooth controller',
      bt_help: 'To connect the controller: Settings > General > External Device Manager > Bluetooth Device List. Put the controller in pairing mode (PS + Share).',
      add_title: 'Your consoles come from your PSN account', add_desc: 'Sign in and they show up by themselves. Then press Pair with code and type the 8 digits the console shows.',
      wake: 'Wake', wake_console: 'Wake console', pres_ready: 'Ready', pres_standby: 'Rest Mode', pres_waking: 'Waking', pres_offline: 'Offline', remove: 'Remove', remove_confirm: 'Remove?',
      ps4_pair: 'Pair a PS4', ps4_manual: 'Pair a PS4 without PSN', acct_title: 'Account ID', acct_sub: 'The Account ID of your PS4 account (12 characters, ends in =). It is not the user name.', acct_bad: 'That Account ID is not valid.', acct_next: 'Continue', ps4_desc: 'A PS4 works on your home network only. On the PS4: Settings > Remote Play Connection Settings > Add Device.',
      direct_title: 'Direct connection at home', direct_desc: 'Pair once to connect much faster. On the PS5: Settings > System > Remote Play > Link Device.',
      direct_on: 'Paired', direct_off: 'Not paired', direct_pair: 'Pair with code', direct_unpair: 'Remove pairing', rp_direct: 'Direct connection at home',
      code_title: 'Pairing code', code_sub: 'Type the 8 digits shown on the PS5.', code_sub_ps4: 'Type the 8 digits shown on the PS4.', code_hint: 'You can also use the remote\'s number keys.',
      add_login: 'Sign in to PSN with your phone', add_refresh: 'Refresh list',
      fps_desc: 'These TVs run 1080p at 30 fps.',
      res_desc: 'Higher resolution looks sharper but needs a better network.',
      res_ps4: 'Standard or Slim PS4: pick 720p. 1080p looks no better and drops to 30 fps.',
      logout: 'Sign out',
      logout_desc: 'Sign out to use another one.',
      logout_title: 'Switch account',
      step_sony: 'Sign in at Sony and paste the address it gives you',
      step_code: 'Enter this code',
      step_scan: 'Scan the QR with your phone',
      psn_why: 'With your account the TV finds your PS5.',
      brand_sub: 'PS5 Remote Play',
      pad_none: 'No controller',
      pad_name: 'Controller: {0}',
      ip_wait: 'getting address',
      ip_none: 'no network',
      url_wait: 'waiting for network',
      setup_head: 'SET UP FROM YOUR PHONE',
      setup_open: 'Open on your phone or computer',
      setup_code: 'and enter this code',
      psn_state: 'Session status',
      psn_find: 'Your TV finds your consoles',
      psn_consoles: 'Consoles on your account',
      psn_none: 'No consoles found yet',
      psn_on: 'Signed in',
      psn_off: 'Signed out',
      consoles_head: 'CONSOLES',
      settings_head: 'SETTINGS',
      opt_res: 'Resolution',
      opt_fps: 'Smoothness',
      opt_lang: 'Language',
      opt_refresh: 'Refresh',
      act_account: 'PSN session',
      act_settings: 'Settings',
      foot_connect: 'Connect',
      close: 'Close',
      rp_on: 'Remote Play on',
      rp_off: 'Remote Play off (turn it on in console settings)',
      connect_go: 'Connect',
      empty_login: 'Press + to sign in to PSN and find your PS5. Then pair it with the 8-digit code from the console.',
      support_title: 'Does it work for you?', support_coffee: 'Buy me a coffee',
 star_desc: 'Scan to give a star, tell us your TV or buy me a coffee',
      empty_none: 'No PS5 found. Check that it is on or in Rest Mode, then refresh.',
      foot_select: 'Select',
      foot_move: 'Navigate',
      foot_change: 'Change',
      key_back: 'Back',
      exit: 'Exit',
      hud_live: 'LIVE',
      hud_pad_on: 'controller connected',
      hud_pad_none: 'no controller',
      hud_exit: 'Hold Back to exit',
      tip_pre: 'Press',
      tip_post: 'to open the stream menu',
      opt_net: 'Network test',
      net_help: 'Optional. Checks the connection to your console and suggests a quality.',
      net_run: 'Measuring…',
      net_max: 'Good network: steady, nothing lost. Recommended: Max quality.',
      net_bal: 'Fair network: some ups and downs. Recommended: Balanced.',
      net_fast: 'Weak network: data is lost or it stutters. Recommended: Fast.',
      net_none: 'The console does not answer. Turn it on or put it in Rest Mode.',
      net_unpaired: 'Pair a console first.',
      net_done: 'Done. Press Save to apply it.',
      net_restLost: 'Some data is lost. Recommended: Balanced.',
      net_restok: 'Nothing is lost. To suggest a quality, turn the console on and test again.',
      net_go: 'Test', net_stop: 'Cancel', net_use: 'Use it', net_again: 'Again',
      warn_lost: 'Weak connection: data is being lost. Try a cable or move the router closer.',
      warn_slow: 'Weak connection: the picture stutters. Try a cable or move the router closer.',
      warn_lower: 'Weak connection: the picture stutters. Switch to',
      warn_post: 'in Settings.',
      type_phone: 'Type on your phone',
      type_open: 'Open the phone controller to type',
      menu_connected: 'Connected to {0}',
      menu_low: 'low latency',
      st_decoded: 'decoded fps',
      st_fps: 'on screen fps',
      st_decode: 'decoder delay',
      st_screen: 'network to screen',
      st_rtt: 'round trip',
      st_lost: 'lost frames',
      m_resume: 'Back to game',
      m_disconnect: 'Disconnect',
      m_sleep: 'Disconnect and sleep',
      ms: '{0} ms',
      connecting: 'Connecting',
      wl_title: 'Welcome to Chiaki',
      wl_lead: 'Play your PlayStation from your TV.',
      wl_start: 'Start',
      wl_skip: 'Skip',
      wl_next: 'Next',
      wl_back: 'Back',
      wl_prep: 'Get your console ready',
      wl_s1: 'On the PS5, turn on Remote Play: Settings › System › Remote Play. On the PS4: Settings › Remote Play Connection Settings.',
      wl_s2: 'Leave the console on or in Rest Mode, on the same network as the TV (a cable is best).',
      wl_s3: 'When you finish, press Add console and type the 8-digit code shown on the PlayStation.',
      wl_quality: 'Choose the picture quality',
      wl_quality_desc: 'You can change it later in Settings. If your network is tight, pick Fast.',
      wl_fast_d: '540p, for a tight network or weak Wi-Fi',
      wl_bal_d: '720p at 60 fps, recommended',
      wl_max_d: '1080p at 30 fps, best with a cable',
      wl_finish: 'Finish',
      wl_finish_add: 'Finish and add console',
      issue_title: 'Report a problem',
      issue_desc: 'Scan the QR with your phone: the GitHub form opens with the app version and your TV model already filled in. Nothing is sent from the TV.',
      help_title: 'If something goes wrong', help_desc: 'Show report puts system data on screen to diagnose the problem; nothing is sent anywhere. Then scan the QR with your phone: the GitHub form opens with the app version and your TV model already filled in.', issue_scan: 'Scan the QR',
      issue_scan4: 'Scan the QR with your phone.', report_short2: 'System data on screen.',
      report_short: 'System data on screen. Nothing is sent anywhere.', wipe_short: 'Consoles, PSN session and settings.', wipe_btn: 'Delete', issue_scan2: 'Scan the QR: the form opens with your version and model already filled in.',
      update_title: 'A new version is available:', update_hint: 'Update it with Apps2Samsung or from GitHub.',
      cancel: 'Cancel', about_version: 'Version', about_license: 'License', about_based: 'Based on', about_credits: 'Based on chiaki-ng and chiaki-tv · AGPL-3.0 license',
      pin_title: 'Console login PIN',
      pin_sub: 'Enter the login PIN of the user on the console.',
      pin_wrong: 'Incorrect PIN. Enter it again.',
      pin_hint: 'You can also use the remote\'s number keys or the phone page.',
      pin_del: 'Delete',
      pin_ok: 'OK',
      exit_title: 'Disconnect?',
      exit_sub: 'The console stays on and the game keeps running.',
      disconnect: 'Disconnect',
      exit_stay: 'Back to game',
      fatal_title: 'The app core did not start',
      fatal_load: 'The module could not be loaded: {0}',
      fatal_unknown: 'unknown error',
      fatal_crash: 'The module closed unexpectedly (exit code {0})',
      fatal_step: ' — last step: {0}',
      fatal_timeout: 'The module did not start within 30 seconds.',
      retry: 'Retry'
    },
    es: {
      add_console: 'Añadir consola', tab_general: 'General', tab_video: 'Vídeo', tab_maint: 'Mantenimiento', tab_about: 'Acerca de', video_quality: 'CALIDAD DE VÍDEO',
      opt_preset: 'Preajuste', preset_desc: 'Elige un punto de partida y afina los detalles si quieres.', preset_fast: 'Rápido', preset_bal: 'Equilibrado', preset_max: 'Máxima calidad',
      opt_auto: 'Conectar al abrir', auto_desc: 'Con una sola consola, se conecta al abrir la app. Cualquier tecla lo cancela.', auto_soon: 'Conectando con {0}… pulsa cualquier tecla para cancelar',
      advanced: 'AVANZADO', opt_exact: 'Intentar 1080p en PS4 (experimental)', exact_desc: 'No baja sola a 720p y 10 Mbit/s. Si no conecta, apágala.',
      opt_rate: 'Bitrate', rate_desc: 'En Mbit/s. Si va a tirones, bájalo.', opt_lat: 'Baja latencia', lat_desc: 'Menos retraso al jugar.',
      on: 'Activada', off: 'Apagada', save: 'Guardar', done: 'Listo', report_title: 'Informe técnico',
      report_desc: 'Muestra en pantalla datos del sistema para diagnosticar fallos. No se envía a ningún sitio.', report_btn: 'Ver informe',
      wipe: 'Borrar todos los datos', wipe_again: 'Pulsa otra vez para borrar', wipe_desc: 'Elimina la sesión PSN y los ajustes.',
      pad_title: 'Mando', pad_phone: 'Usar el móvil como mando', pad_wifi: 'El móvil tiene que estar en la misma red Wi-Fi que la tele.',
      pad_wait: 'Esperando al móvil', pad_on: 'Móvil conectado', pad_step3: 'Pon el móvil en horizontal y juega', pad_bt: 'Conectar mando Bluetooth',
      bt_help: 'Para conectar el mando: Ajustes › General › Administrador de dispositivos externos › Lista de dispositivos Bluetooth. Pon el mando en modo vinculación (PS + Compartir).',
      add_title: 'Tus consolas salen de tu cuenta PSN', add_desc: 'Inicia sesión y aparecerán solas. Después pulsa Vincular con código y escribe las 8 cifras que muestra la consola.',
      wake: 'Despertar', wake_console: 'Despertar consola', pres_ready: 'Encendida', pres_standby: 'En reposo', pres_waking: 'Despertando', pres_offline: 'Sin conexión', remove: 'Eliminar', remove_confirm: '¿Borrar?',
      ps4_pair: 'Vincular PS4', ps4_manual: 'Vincular PS4 sin PSN', acct_title: 'Identificador de la cuenta', acct_sub: 'El Account ID de la cuenta de tu PS4 (12 caracteres, acaba en =). No es el nombre de usuario.', acct_bad: 'Ese identificador no es válido.', acct_next: 'Continuar', ps4_desc: 'La PS4 funciona solo en la red de casa. En la PS4: Ajustes > Ajustes de conexión de uso a distancia > Añadir dispositivo.',
      direct_title: 'Conexión directa en casa', direct_desc: 'Vincula una vez y conectará mucho antes. En la PS5: Ajustes > Sistema > Uso a distancia > Vincular dispositivo.',
      direct_on: 'Vinculada', direct_off: 'Sin vincular', direct_pair: 'Vincular con código', direct_unpair: 'Quitar vinculación', rp_direct: 'Conexión directa en casa',
      code_title: 'Código de vinculación', code_sub: 'Escribe las 8 cifras que muestra la PS5.', code_sub_ps4: 'Escribe las 8 cifras que muestra la PS4.', code_hint: 'También puedes usar los números del mando.',
      add_login: 'Iniciar sesión PSN con el móvil', add_refresh: 'Actualizar lista',
      fps_desc: 'En 1080p estas teles van a 30 fps.',
      res_desc: 'Más resolución se ve más nítido, pero pide mejor red.',
      res_ps4: 'PS4 normal o Slim: elige 720p. Con 1080p no mejora y baja a 30 fps.',
      logout: 'Cerrar sesión',
      logout_desc: 'Cierra la sesión para entrar con otra.',
      logout_title: 'Cambiar de cuenta',
      step_sony: 'Inicia sesión en Sony y pega la dirección que te da',
      step_code: 'Escribe este código',
      step_scan: 'Escanea el QR con el móvil',
      psn_why: 'Con tu cuenta, la tele encuentra tu PS5.',
      brand_sub: 'PS5 Remote Play',
      pad_none: 'Sin mando',
      pad_name: 'Mando: {0}',
      ip_wait: 'obteniendo dirección',
      ip_none: 'sin red',
      url_wait: 'esperando la red',
      setup_head: 'CONFIGURA DESDE EL MÓVIL',
      setup_open: 'Abre en el móvil o en el ordenador',
      setup_code: 'e introduce este código',
      psn_state: 'Estado de la sesión',
      psn_find: 'La tele encuentra tus consolas',
      psn_consoles: 'Consolas de tu cuenta',
      psn_none: 'Aún no se ha encontrado ninguna consola',
      psn_on: 'Sesión iniciada',
      psn_off: 'Sin sesión',
      consoles_head: 'CONSOLAS',
      settings_head: 'AJUSTES',
      opt_res: 'Resolución',
      opt_fps: 'Fluidez',
      opt_lang: 'Idioma',
      opt_refresh: 'Actualizar',
      act_account: 'Sesión PSN',
      act_settings: 'Ajustes',
      foot_connect: 'Conectar',
      close: 'Cerrar',
      rp_on: 'Uso a distancia activado',
      rp_off: 'Uso a distancia desactivado (actívalo en los ajustes de la consola)',
      connect_go: 'Conectar',
      empty_login: 'Pulsa + para iniciar sesión en PSN y encontrar tu PS5. Después vincúlala con el código de 8 cifras de la consola.',
      support_title: '¿Te funciona?', support_coffee: 'Invítame a un café',
 star_desc: 'Escanea para dar una estrella, contarnos tu tele o invitarme a un café',
      empty_none: 'No se encuentra tu PS5. Comprueba que está encendida o en reposo y actualiza.',
      foot_select: 'Elegir',
      foot_move: 'Moverse',
      foot_change: 'Cambiar',
      key_back: 'Atrás',
      exit: 'Salir',
      hud_live: 'EN VIVO',
      hud_pad_on: 'mando conectado',
      hud_pad_none: 'sin mando',
      hud_exit: 'Mantén Atrás para salir',
      tip_pre: 'Pulsa',
      tip_post: 'para abrir el menú de la partida',
      opt_net: 'Prueba de red',
      net_help: 'Opcional. Comprueba la conexión con tu consola y te recomienda una calidad.',
      net_run: 'Midiendo…',
      net_max: 'Red buena: estable y sin pérdidas. Recomendado: Máxima calidad.',
      net_bal: 'Red normal: algún altibajo. Recomendado: Equilibrado.',
      net_fast: 'Red débil: se pierden datos o va a tirones. Recomendado: Rápido.',
      net_none: 'La consola no responde. Enciéndela o ponla en reposo.',
      net_unpaired: 'Vincula antes una consola.',
      net_done: 'Hecho. Pulsa Guardar para aplicarlo.',
      net_restLost: 'Se pierde algún dato. Recomendado: Equilibrado.',
      net_restok: 'No se pierde nada. Para recomendarte calidad, enciende la consola y repite.',
      net_go: 'Probar', net_stop: 'Cancelar', net_use: 'Usar', net_again: 'Repetir',
      warn_lost: 'Conexión débil: se pierden datos. Prueba con cable o acerca el router.',
      warn_slow: 'Conexión débil: la imagen va a tirones. Prueba con cable o acerca el router.',
      warn_lower: 'Conexión débil: la imagen va a tirones. Baja a',
      warn_post: 'en Ajustes.',
      type_phone: 'Escribe en el móvil',
      type_open: 'Abre el mando en el móvil para escribir',
      menu_connected: 'Conectado a {0}',
      menu_low: 'baja latencia',
      st_decoded: 'fps decodificados',
      st_fps: 'fps en pantalla',
      st_decode: 'retardo del decodificador',
      st_screen: 'de la red a la pantalla',
      st_rtt: 'ida y vuelta',
      st_lost: 'fotogramas perdidos',
      m_resume: 'Volver al juego',
      m_disconnect: 'Desconectar',
      m_sleep: 'Desconectar y reposo',
      ms: '{0} ms',
      connecting: 'Conectando',
      wl_title: 'Te damos la bienvenida a Chiaki',
      wl_lead: 'Juega a tu PlayStation desde la tele.',
      wl_start: 'Empezar',
      wl_skip: 'Omitir',
      wl_next: 'Siguiente',
      wl_back: 'Atrás',
      wl_prep: 'Prepara tu consola',
      wl_s1: 'En la PS5, activa el uso a distancia: Ajustes › Sistema › Uso a distancia. En la PS4: Ajustes › Conexión de Remote Play.',
      wl_s2: 'Deja la consola encendida o en reposo, en la misma red que la tele (mejor con cable).',
      wl_s3: 'Al terminar, pulsa Añadir consola y escribe el código de 8 cifras que sale en la PlayStation.',
      wl_quality: 'Elige la calidad de imagen',
      wl_quality_desc: 'Puedes cambiarla después en Ajustes. Si tu red va justa, elige Rápido.',
      wl_fast_d: '540p, para red justa o Wi-Fi flojo',
      wl_bal_d: '720p a 60 fps, lo recomendado',
      wl_max_d: '1080p a 30 fps, mejor con cable',
      wl_finish: 'Terminar',
      wl_finish_add: 'Terminar y añadir consola',
      issue_title: 'Informar de un problema',
      issue_desc: 'Escanea el QR con el móvil: se abre el formulario de GitHub con la versión y el modelo de tu tele ya rellenados. No se envía nada desde la tele.',
      help_title: 'Si algo falla', help_desc: 'Ver informe muestra en pantalla datos del sistema para diagnosticar el fallo; no se envía a ningún sitio. Después, escanea el QR con el móvil: se abre el formulario de GitHub con la versión y el modelo de tu tele ya rellenados.', issue_scan: 'Escanea el QR',
      issue_scan4: 'Escanea el QR con el móvil.', report_short2: 'Datos del sistema en pantalla.',
      report_short: 'Datos del sistema en pantalla. No se envía a ningún sitio.', wipe_short: 'Consolas, sesión PSN y ajustes.', wipe_btn: 'Borrar', issue_scan2: 'Escanea el QR: se abre el formulario con tu versión y modelo ya puestos.',
      update_title: 'Hay una versión nueva:', update_hint: 'Actualízala con Apps2Samsung o desde GitHub.',
      cancel: 'Cancelar', about_version: 'Versión', about_license: 'Licencia', about_based: 'Basado en', about_credits: 'Basado en chiaki-ng y chiaki-tv · Licencia AGPL-3.0',
      opt_for: 'Ajustes para', for_desc: 'Cada consola puede tener su calidad. Pulsa Guardar.', for_all: 'Todas',
      reconnecting: 'Se cortó la conexión. Reconectando ({0} de {1})',
      pin_title: 'PIN de inicio de sesión de la consola',
      pin_sub: 'Introduce el PIN del usuario en la consola.',
      pin_wrong: 'PIN incorrecto. Vuelve a introducirlo.',
      pin_hint: 'También puedes usar los números del mando o la página del móvil.',
      pin_del: 'Borrar',
      pin_ok: 'Aceptar',
      exit_title: '¿Desconectar?',
      exit_sub: 'La consola sigue encendida y la partida continúa.',
      disconnect: 'Desconectar',
      exit_stay: 'Volver al juego',
      fatal_title: 'El núcleo de la aplicación no arrancó',
      fatal_load: 'No se pudo cargar el módulo: {0}',
      fatal_unknown: 'error desconocido',
      fatal_crash: 'El módulo se cerró de forma inesperada (código {0})',
      fatal_step: ' — último paso: {0}',
      fatal_timeout: 'El módulo no arrancó en 30 segundos.',
      retry: 'Reintentar'
    }
  };
  // Extra languages (French, German, Portuguese) come from langs.js; missing texts fall back to English.
  var EXTRA_E = {};
  if (window.LEGACY_LANGS) {
    ['fr', 'de', 'pt', 'ru'].forEach(function (c) {
      var X = window.LEGACY_LANGS[c];
      if (X) { I18N[c] = X.i; EXTRA_E[c] = X.e; LANGS.push(c); LANG_NAMES[c] = X.name; }
    });
  }
  var lang = (function () {
    var g = ((navigator.language || '').slice(0, 2) || 'en').toLowerCase();
    return LANGS.indexOf(g) >= 0 ? g : 'en';
  })();

  // t('anahtar', deger0, deger1...): metindeki {0}, {1} yerlerine degerler konur.
  // Messages written by the engine (always in English) shown in Spanish.
  var ENGINE_ES = [
    ['Looking for the console on your network', 'Buscando la consola en tu red'],
    ['Pairing with the console', 'Vinculando con la consola'],
    ['No PS5 found on this network. Turn it on and try again.', 'No se encuentra la PS5 en esta red. Enciéndela y prueba otra vez.'],
    ['Pairing failed. Check the code on the console and try again.', 'No se ha podido vincular. Revisa el código en la consola y prueba otra vez.'],
    ['No PS4 found on this network. Turn it on and try again.', 'No se encuentra la PS4 en esta red. Enciéndela y prueba otra vez.'],
    ['PS4 not found on this network. Turn it on and try again.', 'No se encuentra la PS4 en esta red. Enciéndela y prueba otra vez.'],
    ['This PS4 is too old. Update its system software first.', 'Esta PS4 está sin actualizar. Actualiza su software primero.'],
    ['Pairing could not start.', 'No se ha podido empezar la vinculación.'],
    ['The pairing is damaged. Pair the console again.', 'La vinculación está dañada. Vuelve a vincular la consola.'],
    ['Sign in to PSN first.', 'Primero inicia sesión en PSN.'],
    ['Waking the console', 'Despertando la consola'],
    ['The console refused the connection. Is it on, with Remote Play enabled?', 'La consola ha rechazado la conexión. ¿Está encendida y con Uso a distancia activado?'],
    ['Remote Play is in use on another device.', 'Uso a distancia ya se está usando en otro dispositivo.'],
    ['The Remote Play service on the console crashed; the console may need a restart.', 'Uso a distancia ha fallado en la consola; puede que haya que reiniciarla.'],
    ['Could not open the control connection to the console.', 'No se ha podido abrir la conexión con la consola.'],
    ['The console closed the connection.', 'La consola ha cerrado la conexión.'],
    ['The console turned off or entered Rest Mode.', 'La consola se ha apagado o está en reposo.'],
    ['Signing in to PSN', 'Iniciando sesión en PSN'],
    ['Not signed in to PSN.', 'No has iniciado sesión en PSN.'],
    ['Looking for consoles', 'Buscando consolas'],
    ['Could not get the console list: ', 'No se ha podido obtener la lista de consolas: '],
    ['Preparing connection offer', 'Preparando la propuesta de conexión'],
    ['Preparing connection', 'Preparando la conexión'],
    ['Checking PSN session', 'Comprobando la sesión PSN'],
    ['Preparing network', 'Preparando la red'],
    ['Creating PSN session', 'Creando la sesión PSN'],
    ['Reaching the console', 'Llegando a la consola'],
    ['Opening control connection', 'Abriendo la conexión'],
    ['Connecting to the console', 'Conectando con la consola'],
    ['Opening data connection', 'Abriendo la conexión de datos'],
    ['Closing connection', 'Cerrando la conexión'],
    ['Could not connect to the console. Make sure it is on or in Rest Mode and try again; details are in the log on the setup page.', 'No se ha podido conectar. Comprueba que la consola está encendida o en reposo y prueba otra vez.'],
    ['Could not start the session: ', 'No se ha podido iniciar la sesión: '],
    ['Connection ended: ', 'Conexión terminada: '],
    ['The console\'s software version does not match this client.', 'La versión del software de la consola no es compatible con este cliente.'],
    ['Registering with the console over PSN failed. Is the console linked to this account, with Remote Play enabled?', 'No se ha podido registrar con la consola por PSN. ¿Está vinculada a esta cuenta y con Uso a distancia activado?'],
    ['Invalid console ID.', 'ID de consola no válido.'],
    ['PSN account ID is missing. Sign in again from your phone.', 'Falta el ID de la cuenta PSN. Vuelve a iniciar sesión desde el móvil.'],
    ['Could not create the connection session.', 'No se ha podido crear la sesión de conexión.'],
    ['This TV cannot decode the 1080p stream. Resolution was set to 720p; connect again.', 'Esta tele no puede decodificar el vídeo a 1080p. Se ha puesto 720p; vuelve a conectar.'],
    ['Could not start the network layer.', 'No se ha podido iniciar la capa de red.'],
    ['Network error: ', 'Error de red: '],
    ['PSN sign-in failed (HTTP ', 'No se ha podido iniciar sesión en PSN (HTTP '],
    ['The redirect address has no sign-in code. Paste the address of the page that opens after signing in with Sony.', 'La dirección de redirección no tiene el código de inicio de sesión. Pega la dirección de la página que se abre después de iniciar sesión con Sony.'],
    ['Could not get the PSN account ID (HTTP ', 'No se ha podido obtener el ID de la cuenta PSN (HTTP '],
    ['PSN returned an unexpected response (HTTP ', 'PSN ha dado una respuesta inesperada (HTTP '],
    ['Could not create the graphics context.', 'No se ha podido crear el contexto gráfico.'],
    ['Could not create the video decoder.', 'No se ha podido crear el decodificador de vídeo.'],
    ['Could not open the TV\'s H.264 decoder (error ', 'No se ha podido abrir el decodificador H.264 de la tele (error '],
    ['The TV\'s video decoder could not decode this stream (reset error ', 'El decodificador de vídeo de la tele no ha podido decodificar este vídeo (error de reinicio '],
    ['The TV\'s video decoder could not decode this stream (error ', 'El decodificador de vídeo de la tele no ha podido decodificar este vídeo (error '],
    [' failed: ', ' ha fallado: ']
  ];
  function engineText(s) {
    var i;
    s = s || '';
    var table = lang === 'es' ? ENGINE_ES : EXTRA_E[lang];
    if (!table) { return s; }
    for (i = 0; i < table.length; i++) { s = s.split(table[i][0]).join(table[i][1]); }
    return s;
  }

  function t(key) {
    var s = I18N[lang][key], i;
    if (s === undefined) { s = I18N.en[key]; }
    if (s === undefined) { return key; }
    for (i = 1; i < arguments.length; i++) { s = s.split('{' + (i - 1) + '}').join(String(arguments[i])); }
    return s;
  }
  function setT(el, key) { el.setAttribute('data-i18n', key); el.textContent = t(key); }

  // data-i18n tasiyan butun ogelerin metnini gecerli dile cevirir.
  function applyI18n() {
    var list = document.querySelectorAll('[data-i18n]'), i;
    document.documentElement.setAttribute('lang', lang);
    for (i = 0; i < list.length; i++) { list[i].textContent = t(list[i].getAttribute('data-i18n')); }
    drawSettings();
  }
  // Bilinmeyen ya da eksik deger Ingilizce sayilir.
  function setLang(v) {
    v = LANGS.indexOf(v) >= 0 ? v : 'en';
    if (v === lang) { return; }
    lang = v;
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) {}
    applyI18n();
  }

  // Segmented controls, like the main app.
  function drawSeg(id, list, value, label) {
    var box = $(id), i, el;
    while (box.firstChild) { box.removeChild(box.firstChild); }
    for (i = 0; i < list.length; i++) {
      el = document.createElement('span');
      el.className = list[i] === value ? 'on' : '';
      el.textContent = label(list[i]);
      box.appendChild(el);
    }
  }
  function presetOf(s) {
    var i, p;
    for (i = 0; i < PRESETS.length; i++) {
      p = PRESETS[i];
      if (p.resolution === s.resolution && p.fps === s.fps && p.bitrate === s.bitrate) { return p.id; }
    }
    return '';
  }
  // ---- ajustes por consola ---------------------------------------------------
  // The module keeps one quality setting, so the UI keeps the general one and the per-console ones
  // and sends the right one just before connecting.
  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)) || null; } catch (e) { return null; }
  }
  function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function quality(s) {
    return { resolution: s.resolution || 720, fps: s.fps || 60, bitrate: s.bitrate || 0, lowLatency: s.lowLatency !== false, exact: s.exact === true };
  }
  function qualityFor(target) {
    var own = (load(PROFILES_KEY) || {})[target];
    return quality(own || load(GLOBAL_KEY) || (S && S.settings) || {});
  }
  function saveQuality(target, s) {
    var all;
    if (target === 'all') { store(GLOBAL_KEY, quality(s)); return; }
    all = load(PROFILES_KEY) || {};
    all[target] = quality(s);
    store(PROFILES_KEY, all);
  }
  function sendQuality(s) {
    post({ cmd: 'settings', resolution: s.resolution, fps: s.fps, bitrate: s.bitrate, lowLatency: s.lowLatency, exact: s.exact === true, lang: 'en' });
    if (S) { S.settings = quality(s); }
  }
  function connectTo(duid) {
    var own = !!(load(PROFILES_KEY) || {})[duid];
    if (!load(GLOBAL_KEY)) { store(GLOBAL_KEY, quality(S.settings || {})); }
    applied = { target: own ? duid : 'all', duid: duid, s: qualityFor(duid) };
    sendQuality(applied.s);
    post({ cmd: 'connect', duid: duid });
  }
  // The module drops to 720p when the TV cannot decode 1080p: remember it where it came from.
  function keepDowngrade() {
    // Only at the moment a connection ends: later the module may hold another console's settings.
    if (!applied || S.phase !== 'idle' || lastPhase === 'idle' || lastPhase === '') { return; }
    if (S.error && applied.s.resolution === 1080 && S.settings && S.settings.resolution === 720) {
      applied.s.resolution = 720;
      saveQuality(applied.target, applied.s);
    }
    applied = null;
  }

  // ---- connect on start ------------------------------------------------------
  // Once per launch, only with a single console, and any key or gamepad button stops it.
  var AUTO_KEY = 'chiakitv.autoconnect', autoDone = false, autoTimer = null, autoPads = null;
  function autoEnabled() { return load(AUTO_KEY) === true; }
  function cancelAuto() {
    var waiting = !!autoTimer;
    autoDone = true;
    clearTimeout(autoTimer); autoTimer = null;
    clearInterval(autoPads); autoPads = null;
    show($('autotip'), false);
    return waiting;
  }
  function autoConnect() {
    var c;
    if (autoDone || !autoEnabled() || S.phase !== 'idle' || !S.consoles || !S.consoles.length) { return; }
    autoDone = true;
    c = S.consoles[0];
    if (S.consoles.length !== 1 || !c.remoteplay || panel || S.needPin || pairing) { return; }
    $('autotip').textContent = t('auto_soon', c.name || 'PS5');
    show($('autotip'), true);
    autoPads = setInterval(function () {   // a gamepad does not always arrive as key presses
      var pads = navigator.getGamepads ? navigator.getGamepads() : [], i, b;
      for (i = 0; i < pads.length; i++) {
        for (b = 0; pads[i] && b < pads[i].buttons.length; b++) {
          if (pads[i].buttons[b].pressed) { cancelAuto(); return; }
        }
      }
    }, 100);
    autoTimer = setTimeout(function () {
      cancelAuto();
      if (!panel && S.phase === 'idle') { connectTo(c.duid); }
    }, 4000);
  }

  // ---- reconexion ------------------------------------------------------------
  function cancelRetry() {
    if (retry) { clearTimeout(retry.timer); retry = null; }
  }
  function nextRetry(duid, attempt) {
    cancelRetry();
    if (attempt > RETRIES) { return; }
    retry = { duid: duid, attempt: attempt, waiting: true };
    retry.timer = setTimeout(function () {
      retry.waiting = false;
      connectTo(retry.duid);
    }, RETRY_WAIT);
  }
  function trackRetry() {
    var before = lastPhase;
    lastPhase = S.phase;
    if (S.phase === 'streaming') { cancelRetry(); return; }
    if (S.phase !== 'idle' || before === 'idle' || (retry && retry.waiting)) { return; }
    if (retry) {                     // an attempt ended without a picture
      if (S.error) { nextRetry(retry.duid, retry.attempt + 1); } else { cancelRetry(); }
    } else if (S.dropped && !document.hidden) {
      nextRetry(S.lastDuid, 1);
    }
  }
  function drawBusy() {
    var waiting = !!(retry && retry.waiting);
    $('busy-text').textContent = retry ? t('reconnecting', retry.attempt, RETRIES) : engineText(S.message);
    show($('busy'), waiting || (S.phase === 'connecting' && !S.needPin));
    if (retry) { show($('banner'), false); }
  }

  function drawFor(s) {
    var list = ['all'], names = { all: t('for_all') }, consoles = (S && S.consoles) || [], i;
    for (i = 0; i < consoles.length; i++) { list.push(consoles[i].duid); names[consoles[i].duid] = consoles[i].name || 'PS5'; }
    show($('opt-for'), consoles.length > 0);
    drawSeg('seg-for', list, s.target || 'all', function (v) { return names[v]; });
    return list;
  }

  // ---- optional network test -------------------------------------------------
  var net = { step: 'idle', advice: '', pick: 0, percent: 0 };
  function drawNet() {
    var text = { idle: 'net_help', run: 'net_run', done: 'net_' + net.advice, none: 'net_none', unpaired: 'net_unpaired', applied: 'net_done', restok: 'net_restok' }[net.step];
    if (net.step === 'done' && net.rest) { text = 'net_restLost'; }
    var buttons = net.step === 'run' ? ['net_stop'] : (net.step === 'done' ? ['net_use', 'net_again'] : ['net_go']);
    var colour = net.step === 'done' ? { max: 'good', bal: 'fair', fast: 'weak' }[net.advice]
      : ({ none: 'weak', unpaired: 'weak', applied: 'good', restok: 'good' }[net.step] || '');
    $('net-text').textContent = t(text) + (net.step === 'run' && net.percent ? ' ' + net.percent + ' %' : '');
    $('net-dot').className = 'net-dot ' + (colour || 'hidden');
    drawSeg('seg-net', buttons, buttons[net.step === 'done' ? net.pick : 0], t);
  }
  function netReset() {
    if (net.step === 'run') { post({ cmd: 'nettest', duid: '' }); }
    net = { step: 'idle', advice: '', pick: 0, percent: 0 };
  }
  function netPress() {
    var duid, i;
    if (net.step === 'run') { netReset(); }
    else if (net.step === 'done' && net.pick === 0) {
      for (i = 0; i < PRESETS.length; i++) {
        if (PRESETS[i].id === net.advice) { draft.resolution = PRESETS[i].resolution; draft.fps = PRESETS[i].fps; draft.bitrate = PRESETS[i].bitrate; }
      }
      net.step = 'applied';
    } else {
      duid = draft.target !== 'all' ? draft.target : ((S && (isPaired(S.lastDuid) ? S.lastDuid : (S.paired || [])[0])) || '');
      net = { step: duid ? 'run' : 'unpaired', advice: '', pick: 0, percent: 0 };
      if (duid) { post({ cmd: 'nettest', duid: duid }); }
    }
    drawSettings();
  }
  function netEvent(m) {
    var lost;
    if (net.step !== 'run') { return; }
    if (!m.done) { net.percent = m.percent; }
    else if (!m.replies) { net.step = m.paired ? 'none' : 'unpaired'; }
    else {
      lost = 1 - m.replies / m.sent;
      // In Rest Mode the console answers at an uneven pace, so only losses count.
      if (m.standby && lost === 0) { net.step = 'restok'; }
      else {
        net.step = 'done';
        net.rest = m.standby && lost <= 0.04;
        net.advice = m.standby ? (net.rest ? 'bal' : 'fast')
          : (lost === 0 && m.spread <= 15 ? 'max' : (lost <= 0.04 && m.spread <= 40 ? 'bal' : 'fast'));
      }
    }
    if (panel === 'settings') { drawNet(); }
  }

  // ---- "weak connection" notice ----------------------------------------------
  var health = { since: 0, bad: 0, losing: 0, warned: false, timer: 0 };
  function hideWarn() { clearTimeout(health.timer); $('netwarn').className = ''; }
  function watchHealth(m) {
    var s = (S && S.settings) || {}, losing = m.lost >= 3, lower, key;
    if (!streaming || health.warned || Date.now() - health.since < 8000) { return; }
    health.bad = losing || m.fps < (s.fps || 60) * 0.8 ? health.bad + 1 : Math.max(0, health.bad - 1);
    health.losing = health.bad ? health.losing + (losing ? 1 : 0) : 0;
    if (health.bad < 6 || menuOpen) { return; }
    health.warned = true;
    lower = s.resolution === 1080 ? 'preset_bal' : (s.resolution === 720 ? 'preset_fast' : '');
    key = health.losing >= 3 ? 'warn_lost' : (lower ? 'warn_lower' : 'warn_slow');
    $('netwarn-text').textContent = t(key);
    $('netwarn-preset').textContent = key === 'warn_lower' ? t(lower) : '';
    $('netwarn-post').textContent = key === 'warn_lower' ? t('warn_post') : '';
    $('tip').className = '';
    $('netwarn').className = 'show';
    health.timer = setTimeout(hideWarn, 9000);
  }

  // Shown when the quality being edited can reach a PS4.
  function hasPs4(target) {
    var consoles = (S && S.consoles) || [], i;
    for (i = 0; i < consoles.length; i++) {
      if (consoles[i].ps4 && (!target || target === 'all' || target === consoles[i].duid)) { return true; }
    }
    return false;
  }
  function drawPs4Note(target, exact) {
    var found = hasPs4(target);
    show($('res-ps4'), found && !exact);   // the note would contradict the experimental option
    show($('opt-exact'), found);
  }
  function drawSettings() {
    var s = draft || currentSettings();
    drawNet();
    drawFor(s);
    drawPs4Note(s.target || 'all', s.exact === true);
    drawSeg('seg-lang', LANGS, s.lang, function (v) { return LANG_NAMES[v]; });
    drawSeg('seg-preset', ['fast', 'bal', 'max'], presetOf(s), function (v) { return t('preset_' + v); });
    drawSeg('seg-res', RESOLUTIONS, s.resolution, function (v) { return v + 'p'; });
    drawSeg('seg-fps', FPS, s.fps, function (v) { return v + ' fps'; });
    drawSeg('seg-rate', RATES, s.bitrate, function (v) { return v ? String(v / 1000) : 'Auto'; });
    drawSeg('seg-lat', [true, false], s.lowLatency, function (v) { return t(v ? 'on' : 'off'); });
    drawSeg('seg-exact', [false, true], s.exact === true, function (v) { return t(v ? 'on' : 'off'); });
    drawSeg('seg-auto', [false, true], s.auto === undefined ? autoEnabled() : s.auto, function (v) { return t(v ? 'on' : 'off'); });
  }
  function currentSettings() {
    var s = (S && S.settings) || {};
    return { resolution: s.resolution || 720, fps: s.fps || 60, bitrate: s.bitrate || 0, lowLatency: s.lowLatency !== false, exact: s.exact === true, lang: lang };
  }

  // ---- yerlesim --------------------------------------------------------------
  function fit() {
    var k = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    var st = $('stage').style;
    st.webkitTransform = st.transform = 'scale(' + k + ')';
    st.left = Math.round((window.innerWidth - 1920 * k) / 2) + 'px';
    st.top = Math.round((window.innerHeight - 1080 * k) / 2) + 'px';
  }
  window.addEventListener('resize', fit);

  // ---- modul -----------------------------------------------------------------
  function post(obj) {
    try { if (nacl && nacl.postMessage) { nacl.postMessage(JSON.stringify(obj)); } } catch (e) {}
  }

  var tail = [], crash = {};

  function fatal(text) {
    fatalOpen = true;
    $('fatal-text').textContent = text;
    show($('fatal'), true);
  }

  function getIp(cb) {
    var done = false;
    function fin(v) { if (!done) { done = true; cb(v || ''); } }
    if (!isTizen) { fin(''); return; }
    try {
      tizen.systeminfo.getPropertyValue('NETWORK', function (n) {
        var p = n.networkType === 'WIFI' ? 'WIFI_NETWORK' : 'ETHERNET_NETWORK';
        tizen.systeminfo.getPropertyValue(p, function (e) { fin(e.ipAddress); }, function () { fin(''); });
      }, function () { fin(''); });
    } catch (e) { fin(''); }
    setTimeout(function () { fin(''); }, 4000);
  }

  // Ag uygulama acildiktan sonra gelebilir: adres alinana kadar araliklarla yeniden sor.
  function watchIp() {
    getIp(function (ip) {
      if (ip && ip !== lastIp) { lastIp = ip; post({ cmd: 'ip', ip: ip }); }
      setTimeout(watchIp, ip ? 30000 : 3000);
    });
  }

  function sendInit() {
    getIp(function (ip) {
      var config = '';
      try { config = localStorage.getItem(CONFIG_KEY) || ''; } catch (e) {}
      lastIp = ip;
      post({ cmd: 'init', ip: ip, config: config });
      setTimeout(watchIp, 3000);
    });
  }

  function onModuleMessage(ev) {
    var m;
    if (typeof ev.data !== 'string') { return; }
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    handleEvent(m);
  }

  var typeTimer = 0;
  function typeTip(open, phone) {
    clearTimeout(typeTimer);
    $('typetip').className = open ? 'show' : '';
    if (!open) { return; }
    $('tip').className = '';
    $('typetip-text').textContent = t(phone ? 'type_phone' : 'type_open');
    typeTimer = setTimeout(function () { $('typetip').className = ''; }, 6000);
  }

  function handleEvent(m) {
    if (m.ev === 'ready') {
      gotReady = true;
      sendInit();
    } else if (m.ev === 'state') {
      S = m.state;
      keepDowngrade();
      trackRetry();
      render();
      autoConnect();
    } else if (m.ev === 'persist') {
      if (wiping) { return; }
      try { localStorage.setItem(CONFIG_KEY, JSON.stringify(m.config)); } catch (e) {}
    } else if (m.ev === 'stats') {
      $('hud-fps').textContent = m.fps + ' fps';
      lastStats = m;
      if (menuOpen) { drawMenu(); }
      watchHealth(m);
    } else if (m.ev === 'nettest') {
      netEvent(m);
    } else if (m.ev === 'keyboard') {   // the console wants text: it is typed on the phone
      typeTip(m.open, m.phone);
    } else if (m.ev === 'menu') {       // L1 + R1 + L3 + R3 ya da kol sayfasindaki Menu dugmesi
      if (streaming && !exitOpen && !(S && S.needPin)) { setMenu(!menuOpen); }
    } else if (m.ev === 'nav') {        // menu acikken kol tuslari
      if (menuOpen) { menuKey(m.key); }
    } else if (m.ev === 'log') {
      // Modul cokerse kendi gunlugu de gider: son satirlari burada tut.
      tail.push(m.line);
      if (tail.length > 200) { tail.shift(); }
      window.__log = tail;
    } else if (m.ev === 'crash' || m.ev === 'crashstack' || m.ev === 'crashraw') {
      crash[m.ev] = m;
      window.__crash = crash;
      try { localStorage.setItem('chiaki-crash', JSON.stringify({ at: new Date().toISOString(), crash: crash, log: tail.slice(-40) })); } catch (e) {}
    }
  }

  function loadModule() {
    var host = $('nacl-host');
    // Olaylar embed'den kabarciklanmaz; kapsayicida yakalama asamasinda dinlenir.
    host.addEventListener('message', onModuleMessage, true);
    host.addEventListener('error', function () {
      fatal(t('fatal_load', nacl && nacl.lastError ? nacl.lastError : t('fatal_unknown')));
    }, true);
    host.addEventListener('crash', function () {
      fatal(t('fatal_crash', nacl ? nacl.exitStatus : '?') +
        (crash.crash ? ' pc=' + crash.crash.pc + ' lr=' + crash.crash.lr : '') +
        (tail.length ? t('fatal_step', tail[tail.length - 1]) : '') + '.');
    }, true);
    nacl = document.createElement('embed');
    nacl.setAttribute('type', 'application/x-nacl');
    nacl.setAttribute('src', 'chiaki.nmf');
    nacl.setAttribute('width', '1280');
    nacl.setAttribute('height', '720');
    host.appendChild(nacl);
    setTimeout(function () {
      if (!gotReady && !fatalOpen) { fatal(t('fatal_timeout')); }
    }, 30000);
  }

  // ---- cizim -----------------------------------------------------------------
  function setFocus(i) {
    var n;
    if (!focusables.length) { return; }
    focusIndex = Math.max(0, Math.min(focusables.length - 1, i));
    for (n = 0; n < focusables.length; n++) {
      focusables[n].className = focusables[n].className.replace(/\s*focus/g, '') + (n === focusIndex ? ' focus' : '');
    }
    cardDuid = focusables[focusIndex].getAttribute('data-card') || cardDuid;
    markCard();
    scrollConsoles();
    scrollVideo(focusables[focusIndex]);
  }
  function scrollVideo(el) {
    var page = $('page-video');
    if (!el || el.parentNode !== page) { return; }
    if (el.id === 'opt-lang') { page.scrollTop = 0; return; }
    if (el.offsetTop < page.scrollTop) { page.scrollTop = el.offsetTop; }
    else if (el.offsetTop + el.offsetHeight + 6 > page.scrollTop + page.clientHeight) {
      page.scrollTop = el.offsetTop + el.offsetHeight + 6 - page.clientHeight;
    }
  }

  // With more than one console the list slides so the focused card stays visible.
  function scrollConsoles() {
    var box = $('consoles'), el = focusables[focusIndex];
    if (el && el.getAttribute('data-card')) { el = el.parentNode; }
    if (!el || el.parentNode !== box) { return; }
    if (el.offsetTop < box.scrollTop) { box.scrollTop = el.offsetTop - 16; }
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 16;
    }
  }

  function isPaired(duid) { return !!S && (S.paired || []).indexOf(duid) >= 0; }

  // The console the "Add console" page is about: the selected one, else the last one used or the first.
  function targetConsole() {
    var list = (S && S.consoles) || [], i;
    for (i = 0; i < list.length; i++) { if (list[i].duid === cardDuid) { return list[i]; } }
    for (i = 0; i < list.length; i++) { if (list[i].duid === S.lastDuid) { return list[i]; } }
    return list[0] || null;
  }

  // PSN page, signed in: what the account gives and which consoles it has.
  function drawPsnInfo() {
    var box = $('psn-info'), list = $('psn-list'), cs = (S && S.consoles) || [], i, li, a, b;
    show(box, !!S.loggedIn);
    if (!S.loggedIn) { return; }
    list.innerHTML = '';
    for (i = 0; i < cs.length; i++) {
      li = document.createElement('li');
      a = document.createElement('span');
      a.textContent = (cs[i].name || (cs[i].ps4 ? 'PS4' : 'PS5')) + ' \u00b7 ' + (cs[i].ps4 ? 'PS4' : 'PS5');
      b = document.createElement('span');
      b.className = isPaired(cs[i].duid) ? 'ok' : '';
      b.textContent = t(isPaired(cs[i].duid) ? 'direct_on' : 'direct_off');
      li.appendChild(a); li.appendChild(b); list.appendChild(li);
    }
    show($('psn-none'), !cs.length);
    $('psn-chk-find').className = cs.length ? 'ok' : 'off';
    $('psn-chk-find').firstChild.textContent = cs.length ? '\u2713' : '\u2013';
  }

  function drawAdd() {
    var c = S.loggedIn ? targetConsole() : null, paired = !!c && isPaired(c.duid);
    setT($('add-title'), c ? 'direct_title' : 'add_title');
    setT($('add-desc'), c ? (c.ps4 ? 'ps4_desc' : 'direct_desc') : 'add_desc');
    show($('btn-add-ps4'), !!S.loggedIn);
    show($('btn-add-manual'), !S.loggedIn);
    $('add-state').textContent = c ? (c.name || 'PS5') + ' · ' + t(paired ? 'direct_on' : 'direct_off') : t(S.loggedIn ? 'psn_on' : 'psn_off');
    $('btn-add-go').textContent = t(S.loggedIn ? 'add_refresh' : 'add_login');
    setClass($('btn-add-go'), 'primary', !c);
    show($('btn-add-pair'), !!c);
    setT($('btn-add-pair'), paired ? 'direct_unpair' : 'direct_pair');
    setClass($('btn-add-pair'), 'primary', !paired);
    $('add-msg').textContent = S.phase === 'busy' ? engineText(S.message) + '…' : engineText(S.error);
    show($('add-msg'), S.phase === 'busy' || !!S.error);
  }

  // Pairing a PS4 without a PSN session: the Account ID is typed with the TV keyboard, then the console code.
  var acctOpen = false, acctValue = '', manualBefore = null;
  function openAccount() {
    acctOpen = true;
    show($('acct-error'), false);
    show($('acct'), true);
    $('acct-input').value = acctValue;
    $('acct-input').focus();
  }
  function closeAccount() {
    acctValue = $('acct-input').value;
    acctOpen = false;
    $('acct-input').blur();
    show($('acct'), false);
  }
  function submitAccount() {
    var id = $('acct-input').value.replace(/\s+/g, '');
    if (id.length === 11) { id += '='; }
    if (!/^[A-Za-z0-9+\/]{11}=$/.test(id)) {
      show($('acct-error'), true);
      $('acct-input').blur(); $('acct-input').focus();   // brings the TV keyboard back
      return;
    }
    closeAccount();
    post({ cmd: 'account', id: id });
    manualBefore = (S.paired || []).length;
    openCode('ps4');
  }
  function accountKey(e) {
    var k = e.keyCode;
    if (k === KEY.OK || k === IME_DONE) { e.preventDefault(); submitAccount(); }
    else if (k === KEY.BACK || k === IME_CANCEL) { e.preventDefault(); closeAccount(); }
  }

  function openCode(duid) {
    pairing = true; pairDuid = duid; pinValue = ''; pinFocus = 0;
    drawPin();
    render();
  }

  // Text and its state class live in separate spans so the language can change on its own.
  function presence(state) {
    var el = document.createElement('span'), dot = document.createElement('span'), label = document.createElement('span');
    el.className = 'pres ' + state;
    dot.className = 'dot';
    setT(label, 'pres_' + state);
    el.appendChild(dot); el.appendChild(label);
    return el;
  }
  function consoleById(duid) {
    var list = (S && S.consoles) || [], i;
    for (i = 0; i < list.length; i++) { if (list[i].duid === duid) { return list[i]; } }
    return null;
  }
  // Lights up the card that holds the selected button.
  function markCard() {
    var box = $('consoles'), el = focusables[focusIndex], i, card;
    for (i = 0; i < box.children.length; i++) {
      card = box.children[i];
      card.className = card.className.replace(/\s*sel\b/g, '') + (el && el.parentNode === card ? ' sel' : '');
    }
  }
  function canWake(c) { return !!c && isPaired(c.duid) && !!c.state && c.state !== 'ready'; }
  function wakeSelected(duid) {
    if (canWake(consoleById(duid)) && S.phase === 'idle') { post({ cmd: 'wake', duid: duid }); probeSoon(2000); }
  }
  // Removing a pairing takes two presses.
  var removeArmed = null;
  function removeConsole(el) {
    var duid = el.getAttribute('data-card');
    if (S.phase !== 'idle') { return; }
    if (removeArmed && removeArmed.duid === duid && Date.now() - removeArmed.at < 5000) {
      removeArmed = null;
      post({ cmd: 'unpair', duid: duid });
      return;
    }
    removeArmed = { duid: duid, at: Date.now() };
    setT(el, 'remove_confirm');
    el.className += ' armed';
    setTimeout(function () {
      setT(el, 'remove');
      el.className = el.className.replace(/\s*armed/g, '');
    }, 5000);
  }
  function cardButton(kind, duid, label) {
    var el = document.createElement('div');
    el.className = 'item cbtn ' + kind;
    el.setAttribute('data-card', duid);
    el.setAttribute('data-act', kind);
    setT(el, label);
    return el;
  }
  // Asks the module now and then whether the paired consoles are on; more often while one wakes up.
  var probeTimer = null;
  function probeSoon(ms) {
    clearTimeout(probeTimer);
    probeTimer = setTimeout(function () {
      var list = (S && S.consoles) || [], waking = false, i;
      if (!document.hidden && S && S.phase === 'idle' && !panel && !pairing) { post({ cmd: 'probe' }); }
      for (i = 0; i < list.length; i++) { if (list[i].state === 'waking') { waking = true; } }
      probeSoon(!S ? 1000 : (waking ? 3000 : 10000));  // soon after start-up, as soon as there is a state
    }, ms);
  }

  function buildConsoles() {
    var box = $('consoles'), list = S.consoles || [], i, j, c, el, badge, text, name, sub, sep, tag, go, paired, line;
    var key = JSON.stringify([list, S.paired, S.user]), prev = focusables[focusIndex], prevCard, prevAct, n;
    if (key === consolesKey) { return; }
    consolesKey = key;
    removeArmed = null;
    prevCard = prev ? prev.getAttribute('data-card') : null;
    prevAct = prev ? prev.getAttribute('data-act') : null;
    while (box.firstChild) { box.removeChild(box.firstChild); }
    for (i = 0; i < list.length; i++) {
      c = list[i];
      paired = isPaired(c.duid);
      el = document.createElement('div');
      el.className = 'console' + (c.ps4 ? ' ps4' : '') + (c.remoteplay ? '' : ' disabled');
      badge = document.createElement('div'); badge.className = 'cimg';
      text = document.createElement('div'); text.className = 'ctext';
      name = document.createElement('div'); name.className = 'console-name'; name.textContent = c.name || 'PS5';
      sub = document.createElement('div'); sub.className = 'console-sub';
      tag = document.createElement('span');
      setT(tag, paired ? 'direct_on' : (c.remoteplay ? 'rp_on' : 'rp_off'));
      if (paired && c.state) {
        sep = document.createElement('span'); sep.className = 'sep'; sep.textContent = '\u00b7';
        sub.appendChild(presence(c.state)); sub.appendChild(sep);
      }
      sub.appendChild(tag);
      // Name, address, PSN user and status: the same lines as on newer TVs.
      text.appendChild(name);
      if (c.host) { line = document.createElement('div'); line.className = 'console-addr'; line.textContent = c.host; text.appendChild(line); }
      if (S.user) { line = document.createElement('div'); line.className = 'console-user'; line.textContent = S.user; text.appendChild(line); }
      text.appendChild(sub);
      el.appendChild(badge); el.appendChild(text);
      // Same order as on newer TVs: Connect, Wake, Remove.
      go = cardButton('go', c.duid, 'connect_go');
      go.setAttribute('data-duid', c.duid);
      go.setAttribute('data-ok', c.remoteplay ? '1' : '0');
      el.appendChild(go);
      if (canWake(c)) { el.appendChild(cardButton('wake', c.duid, 'wake')); }
      if (paired) { el.appendChild(cardButton('del', c.duid, 'remove')); }
      box.appendChild(el);
    }
    // odaklanabilir liste: konsol dugmeleri + ayar kutulari
    focusables = [];
    for (i = 0; i < box.children.length; i++) {
      el = box.children[i].querySelectorAll('.cbtn');
      for (j = 0; j < el.length; j++) { focusables.push(el[j]); }
    }
    focusables = focusables.concat(HOME_IDS.map($));
    // Liste degisince odak ayni ogede kalsin: once ayni konsol, sonra ayni ayar kutusu, yoksa ilk oge.
    focusIndex = 0;
    if (!userMoved && list.length) {
      // Kullanici henuz gezinmedi: son baglanilan konsol (yoksa ilk konsol) hazir secili gelsin.
      for (n = 0; n < focusables.length; n++) {
        if (focusables[n].getAttribute('data-duid') === S.lastDuid) { focusIndex = n; break; }
      }
    } else {
      // Same button of the same console; if it is gone, that console's Connect button.
      for (n = 0; n < focusables.length; n++) {
        if (prev && prev.id && focusables[n] === prev) { focusIndex = n; break; }
        if (prevCard && focusables[n].getAttribute('data-card') === prevCard) {
          if (focusables[n].getAttribute('data-act') === 'go') { focusIndex = n; }
          if (focusables[n].getAttribute('data-act') === prevAct) { focusIndex = n; break; }
        }
      }
    }
    setFocus(focusIndex);
  }

  function hud(ms) {
    $('hud').className = 'show';
    clearTimeout(hudTimer);
    if (ms) { hudTimer = setTimeout(function () { $('hud').className = ''; }, ms); }
  }

  function screenSaver(on) {
    try {
      var a = window.webapis.appcommon;
      a.setScreenSaver(on ? a.AppCommonScreenSaverState.SCREEN_SAVER_ON : a.AppCommonScreenSaverState.SCREEN_SAVER_OFF);
    } catch (e) {}
  }

  function releaseHeld() {
    var k;
    for (k in held) { if (held.hasOwnProperty(k) && held[k]) { post({ cmd: 'key', key: k, down: false }); } }
    held = {};
    clearTimeout(backTimer);
  }

  // Uygulama arka plana gecerse (Ana ekran, kaynak degisimi) tus birakma olaylari gelmez:
  // basili kalan tus olmasin ve yayin bosuna surmesin.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { return; }
    releaseHeld();
    down = {};
    cancelRetry();
    if (streaming || (S && S.phase === 'connecting')) { post({ cmd: 'stop' }); }
  });

  function setStreaming(on) {
    if (on === streaming) { return; }
    streaming = on;
    show($('ui'), !on);
    releaseHeld();
    exitOpen = false;
    show($('exit'), false);
    screenSaver(!on);
    if (on) { hud(7000); } else { clearTimeout(hudTimer); $('hud').className = ''; }
    // Baglaninca kisayolu ogret (chiaki-ng'deki gibi); yayin bitince menu ve bildirim kapanir.
    clearTimeout(tipTimer);
    hideWarn();
    health.since = Date.now(); health.bad = 0; health.losing = 0; health.warned = false;
    lastStats = null;
    if (on) {
      $('tip').className = 'show';
      tipTimer = setTimeout(function () { $('tip').className = ''; }, 9000);
    } else {
      $('tip').className = '';
      setMenu(false);
    }
  }

  // ---- yayin menusu ------------------------------------------------------------
  function consoleName() {
    var i, list = (S && S.consoles) || [];
    for (i = 0; i < list.length; i++) { if (list[i].duid === S.lastDuid) { return list[i].name || 'PS5'; } }
    return 'PS5';
  }

  function drawMenu() {
    var m = lastStats || {}, s = (S && S.settings) || {}, i, sub;
    var num = function (v, digits) { return typeof v === 'number' ? v.toFixed(digits || 0) : '–'; };
    var ms = function (v) { return typeof v === 'number' && v > 0 ? t('ms', v) : '–'; };
    $('menu-title').textContent = t('menu_connected', consoleName());
    sub = (m.h ? m.h + 'p' : (s.resolution || 720) + 'p') + ' · ' + (s.resolution === 1080 ? 30 : (s.fps || 60)) + ' fps · H.264';
    if (s.lowLatency !== false) { sub += ' · ' + t('menu_low'); }
    $('menu-sub').textContent = sub;
    $('st-mbps').textContent = num(m.mbps, 1);
    $('st-decoded').textContent = num(m.decoded);
    $('st-fps').textContent = num(m.fps);
    $('st-decode').textContent = ms(m.decodeMs);
    $('st-screen').textContent = ms(m.screenMs);
    $('st-rtt').textContent = ms(m.rtt);
    $('st-lost').textContent = num(m.lost);
    for (i = 0; i < MENU_IDS.length; i++) { $(MENU_IDS[i]).className = 'mbtn' + (i === menuFocus ? ' focus' : ''); }
  }

  function setMenu(open) {
    if (!streaming) { open = false; }
    if (open === menuOpen) { return; }
    menuOpen = open;
    menuFocus = 0;
    if (open) {
      releaseHeld();
      hideWarn();
      clearTimeout(tipTimer);
      $('tip').className = '';
      drawMenu();
    }
    show($('menu'), open);
    post({ cmd: 'menu', open: open });   // kol girdisi menuye ya da konsola yonlensin
  }

  function menuKey(key) {
    if (key === 'left' || key === 'up') { menuFocus = (menuFocus + MENU_IDS.length - 1) % MENU_IDS.length; drawMenu(); }
    else if (key === 'right' || key === 'down') { menuFocus = (menuFocus + 1) % MENU_IDS.length; drawMenu(); }
    else if (key === 'back') { setMenu(false); }
    else if (key === 'ok') {
      if (menuFocus === 1) { post({ cmd: 'stop' }); }
      else if (menuFocus === 2) { post({ cmd: 'sleep' }); }
      setMenu(false);
    }
  }

  function setClass(el, name, on) {
    el.className = el.className.replace(new RegExp('\\s*\\b' + name + '\\b', 'g'), '') + (on ? ' ' + name : '');
  }
  function qr(data) { return window.ChiakiQR.dataUrl(data); }

  function render() {
    var i, busy, pad, url, empty = '';
    S.settings = S.settings || { resolution: 720, fps: 60, bitrate: 0 };
    S.consoles = S.consoles || [];
    busy = S.phase === 'busy';
    pad = S.gamepad || '';
    url = S.ip ? ('http://' + S.ip + ':' + S.port) : '';
    $('setup-url').textContent = url;
    $('pad-url').textContent = url;
    var psnDigits = document.querySelectorAll('.d-psn'), padDigits = document.querySelectorAll('.d-pad');
    for (i = 0; i < 4; i++) { psnDigits[i].textContent = padDigits[i].textContent = (S.code || '––––').charAt(i); }
    setClass($('net-chip'), 'on', !!S.ip);
    setClass($('pad-chip'), 'on', !!pad);
    show($('badge-user'), !!S.loggedIn);
    $('psn-text').textContent = busy ? (engineText(S.message) + '…') : t(S.loggedIn ? 'psn_on' : 'psn_off');
    drawAdd();
    $('pad-state').textContent = t(/m[oó]vil|phone|touch|t[aá]ctil|keyboard|teclado/i.test(pad) ? 'pad_on' : 'pad_wait');
    $('hud-pad').textContent = t(pad ? 'hud_pad_on' : 'hud_pad_none');
    if (panel !== 'settings') { drawSettings(); }
    show($('login-out'), !S.loggedIn);
    show($('login-in'), !!S.loggedIn);
    drawPsnInfo();
    if (url !== qrUrl) {
      qrUrl = url;
      show($('setup-qr'), !!url);
      show($('pad-qr'), !!url);
      if (url) { $('setup-qr').src = qr(url); $('pad-qr').src = qr(url + '/#pad'); }
    }
    if ((panel === 'settings' && tab === 'psn') || panel === 'add') { refocus(); }

    if (manualBefore !== null && panel === 'add' && (S.paired || []).length > manualBefore) { manualBefore = null; closePanel(); }
    if (!panel) { buildConsoles(); }
    if (!S.loggedIn && !S.consoles.length) {
      empty = t('empty_login');
    } else if (S.loggedIn && !S.consoles.length) {
      empty = busy ? (engineText(S.message) + '…')
                   : t('empty_none');
    }
    $('empty').textContent = empty;
    show($('empty'), !!empty);

    $('banner').textContent = engineText(S.error);
    show($('banner'), !!S.error);

    setStreaming(S.phase === 'streaming');
    drawBusy();
    if (S.needPin && !pinShown) { pinValue = ''; pinFocus = 0; drawPin(); }
    pinShown = !!S.needPin;
    if (pinShown) { pairing = false; }
    setT($('pin-title'), pairing ? 'code_title' : 'pin_title');
    setT($('pin-sub'), pairing ? (pairDuid.indexOf('ps4') === 0 ? 'code_sub_ps4' : 'code_sub') : (S.pinIncorrect ? 'pin_wrong' : 'pin_sub'));
    setT($('pin-hint'), pairing ? 'code_hint' : 'pin_hint');
    show($('pin'), pinShown || pairing);
  }

  // ---- PIN tuslari -----------------------------------------------------------
  function drawPin() {
    var i, dots = '';
    for (i = 0; i < pinValue.length; i++) { dots += '•'; }
    $('pin-value').textContent = pairing ? pinValue : dots;   // the PS5 code is not a secret: show it
    for (i = 0; i < pinKeys.length; i++) {
      pinKeys[i].className = 'item' + (i === pinFocus ? ' focus' : '');
    }
  }
  function buildKeypad() {
    // 'del' ve 'ok' tuslarinin yazisi dile gore degisir; tusun kimligi data-k'de durur.
    var labels = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'], i, el;
    for (i = 0; i < labels.length; i++) {
      el = document.createElement('div');
      el.className = 'item';
      el.setAttribute('data-k', labels[i]);
      if (labels[i].length > 1) { setT(el, 'pin_' + labels[i]); } else { el.textContent = labels[i]; }
      $('keypad').appendChild(el);
      pinKeys.push(el);
    }
  }
  function pinPress(label) {
    if (label === 'del') { pinValue = pinValue.slice(0, -1); }
    else if (label === 'ok') {
      if (pairing) {
        if (pinValue.length === 8) { post({ cmd: 'pair', duid: pairDuid, pin: pinValue }); pairing = false; pinValue = ''; render(); }
      } else if (pinValue.length >= 4) { post({ cmd: 'pin', pin: pinValue }); pinValue = ''; }
    }
    else if (pinValue.length < 8) { pinValue += label; }
    drawPin();
  }
  function pinKey(k) {
    if (k >= 48 && k <= 57) { pinPress(String(k - 48)); }
    else if (k >= 96 && k <= 105) { pinPress(String(k - 96)); }
    else if (k === KEY.LEFT) { pinFocus = (pinFocus % 3 === 0) ? pinFocus : pinFocus - 1; drawPin(); }
    else if (k === KEY.RIGHT) { pinFocus = (pinFocus % 3 === 2) ? pinFocus : pinFocus + 1; drawPin(); }
    else if (k === KEY.UP) { pinFocus = pinFocus >= 3 ? pinFocus - 3 : pinFocus; drawPin(); }
    else if (k === KEY.DOWN) { pinFocus = pinFocus <= 8 ? pinFocus + 3 : pinFocus; drawPin(); }
    else if (k === KEY.OK) { pinPress(pinKeys[pinFocus].getAttribute('data-k')); }
    else if (k === KEY.BACK) {
      if (pinValue) { pinPress('del'); } else if (pairing) { pairing = false; render(); } else { post({ cmd: 'stop' }); }
    }
  }

  // ---- kumanda ---------------------------------------------------------------
  function exitApp() {
    try { tizen.application.getCurrentApplication().exit(); } catch (e) {}
  }

  function cycle(list, value, dir) {
    var i = list.indexOf(value);
    if (i < 0) { i = 0; }
    return list[(i + dir + list.length) % list.length];
  }

  // Changes stay in a draft until "Save", as in the main app.
  function changeSetting(el, dir) {
    var s = draft, i, p;
    if (el.id === 'opt-res') { s.resolution = cycle(RESOLUTIONS, s.resolution, dir); }
    else if (el.id === 'opt-fps') { s.fps = cycle(FPS, s.fps, dir); }
    else if (el.id === 'opt-rate') { s.bitrate = cycle(RATES, s.bitrate, dir); }
    else if (el.id === 'opt-lat') { s.lowLatency = !s.lowLatency; }
    else if (el.id === 'opt-exact') { s.exact = !s.exact; }
    else if (el.id === 'opt-auto') { s.auto = !s.auto; }
    else if (el.id === 'opt-lang') { s.lang = cycle(LANGS, s.lang, dir); }
    else if (el.id === 'opt-for') {
      s.target = cycle(drawFor(s), s.target, dir);
      p = qualityFor(s.target);
      s.resolution = p.resolution; s.fps = p.fps; s.bitrate = p.bitrate; s.lowLatency = p.lowLatency; s.exact = p.exact;
    }
    else if (el.id === 'opt-net') { if (net.step === 'done') { net.pick = 1 - net.pick; } }
    else if (el.id === 'opt-preset') {
      i = ['fast', 'bal', 'max'].indexOf(presetOf(s));
      p = PRESETS[i < 0 ? 1 : (i + dir + PRESETS.length) % PRESETS.length];
      s.resolution = p.resolution; s.fps = p.fps; s.bitrate = p.bitrate;
    }
    drawSettings();
  }

  function saveSettings() {
    var s = draft;
    saveQuality(s.target, s);
    store(AUTO_KEY, !!s.auto);
    sendQuality(s.target === 'all' ? s : qualityFor('all'));
    setLang(s.lang);
    closePanel();
    render();
  }

  // ---- pantallas (ajustes, mando, añadir consola) ----------------------------
  var PAGE_IDS = { settings: 'settings', pad: 'padp', add: 'add' };

  function byIds(ids) { return ids.map($); }
  function panelItems() {
    var ids;
    if (panel === 'pad') { return byIds(['btn-pad-back', 'btn-pad-bt']); }
    if (panel === 'add') { return byIds((S && S.loggedIn && targetConsole() ? ['btn-add-pair'] : []).concat(S && S.loggedIn ? ['btn-add-ps4'] : [], ['btn-add-go'], S && !S.loggedIn ? ['btn-add-manual'] : [], ['btn-add-cancel'])); }
    ids = ['tab-general', 'tab-video', 'tab-psn', 'tab-maint', 'tab-about'];
    if (tab === 'general') { ids = ids.concat(['opt-lang', 'opt-auto', 'btn-save']); }
    else if (tab === 'video') { ids = ids.concat(S && S.consoles && S.consoles.length ? ['opt-for'] : [], ['opt-net', 'opt-preset', 'opt-res', 'opt-fps', 'opt-rate', 'opt-lat'], hasPs4(draft && draft.target) ? ['opt-exact'] : [], ['btn-save']); }
    else if (tab === 'psn') { if (S && S.loggedIn) { ids.push('btn-logout'); } }
    else if (tab === 'maint') { ids = ids.concat($('report').className.indexOf('hidden') < 0 ? ['btn-report'] : ['btn-report', 'btn-wipe']); }
    else if (tab === 'about') { ids = ids.concat(['row-support']); }
    return byIds(tab === 'video' || tab === 'general' ? ids.concat(['btn-cancel']) : ids);
  }
  function refocus() {
    var el = focusables[focusIndex], i;
    focusables = panelItems();
    i = focusables.indexOf(el);
    setFocus(i >= 0 ? i : 0);
  }
  // ---- bienvenida (solo el primer arranque) ----------------------------------
  var welcomeOpen = false, wlStep = 1, wlQuality = 'bal', wlItems = [], wlIdx = 0;
  var WELCOME_KEY = 'chiakitv.welcome';
  function wlFocus(i) {
    var n;
    wlIdx = Math.max(0, Math.min(wlItems.length - 1, i));
    for (n = 0; n < wlItems.length; n++) { setClass(wlItems[n], 'focus', n === wlIdx); }
  }
  function wlShowStep(n) {
    var i, dots = document.querySelectorAll('.wl-dots i'), prim;
    wlStep = n;
    for (i = 1; i <= 3; i++) { show($('wl-' + i), i === n); }
    for (i = 0; i < dots.length; i++) { setClass(dots[i], 'on', i === n - 1); }
    wlItems = Array.prototype.slice.call($('wl-' + n).querySelectorAll('.item'));
    prim = 0;
    for (i = 0; i < wlItems.length; i++) { if (wlItems[i].className.indexOf('primary') >= 0) { prim = i; break; } }
    wlFocus(prim);
  }
  function wlMarkLang() {
    var els = document.querySelectorAll('#wl-1 [data-lang]'), i;
    for (i = 0; i < els.length; i++) { setClass(els[i], 'on', els[i].getAttribute('data-lang') === lang); }
  }
  function openWelcome() {
    welcomeOpen = true;
    show($('welcome'), true);
    wlMarkLang();
    wlShowStep(1);
  }
  function closeWelcome(addConsole) {
    var p = PRESETS[wlQuality === 'fast' ? 0 : (wlQuality === 'max' ? 2 : 1)];
    welcomeOpen = false;
    store(GLOBAL_KEY, quality(p));
    store(WELCOME_KEY, 1);
    show($('welcome'), false);
    if (addConsole) { openPanel('add'); }
  }
  function wlPress(el) {
    var l = el.getAttribute('data-lang'), q = el.getAttribute('data-q'), a = el.getAttribute('data-wl'), els, i;
    if (l) { setLang(l); wlMarkLang(); return; }
    if (q) {
      wlQuality = q;
      els = document.querySelectorAll('#wl-3 [data-q]');
      for (i = 0; i < els.length; i++) { setClass(els[i], 'on', els[i] === el); }
      return;
    }
    if (a === 'next') { wlShowStep(wlStep + 1); }
    else if (a === 'back') { wlShowStep(wlStep - 1); }
    else if (a === 'skip') { wlQuality = 'bal'; closeWelcome(false); }
    else if (a === 'finish') { closeWelcome(false); }
    else if (a === 'finish-add') { closeWelcome(true); }
  }
  function welcomeKey(k) {
    if (k === KEY.LEFT || k === KEY.UP) { wlFocus(wlIdx - 1); }
    else if (k === KEY.RIGHT || k === KEY.DOWN) { wlFocus(wlIdx + 1); }
    else if (k === KEY.OK) { if (wlItems[wlIdx]) { wlPress(wlItems[wlIdx]); } }
    else if (k === KEY.BACK) { if (wlStep > 1) { wlShowStep(wlStep - 1); } }
  }
  function isFirstRun() {
    try {
      return !load(WELCOME_KEY) && !load(GLOBAL_KEY) && !load(PROFILES_KEY) &&
        !localStorage.getItem(LANG_KEY) && !localStorage.getItem(CONFIG_KEY);
    } catch (e) { return false; }
  }
  function renderIssueQr() {
    var img = $('issue-qr'), model = '', ver, url;
    if (!img || img.getAttribute('data-done')) { return; }
    try { model = window.webapis.productinfo.getRealModel() || window.webapis.productinfo.getModel() || ''; } catch (e) {}
    ver = (document.querySelector('.ver') || {}).textContent || '';
    url = 'https://github.com/wrongsounds/chiaki-for-samsung-tv/issues/new?template=bug-report.yml' +
      '&version=' + encodeURIComponent(ver.replace(/^v/, '')) + (model ? '&model=' + encodeURIComponent(model) : '');
    try { img.src = window.ChiakiQR.dataUrl(url, 400); img.setAttribute('data-done', '1'); } catch (e) {}
  }
  function renderStarQr() {
    var img = $('star-qr');
    if (!img || img.getAttribute('data-done')) { return; }
    try { img.src = window.ChiakiQR.dataUrl('https://wrongsounds.pages.dev/chiaki/gracias/', 400); img.setAttribute('data-done', '1'); } catch (e) {}
  }
  var updateChecked = false;
  function versionParts(v) {
    var m = /(\d+)\.(\d+)\.(\d+)/.exec(v || '');
    return m ? [+m[1], +m[2], +m[3]] : null;
  }
  function checkForUpdate() {
    var verEl = document.querySelector('.ver'), cur, xhr;
    if (updateChecked) { return; }
    cur = versionParts(verEl && verEl.textContent);
    if (!cur) { return; }
    updateChecked = true;
    xhr = new XMLHttpRequest();
    xhr.open('GET', 'https://api.github.com/repos/wrongsounds/chiaki-for-samsung-tv/releases/latest', true);
    xhr.timeout = 8000;
    xhr.onreadystatechange = function () {
      var nw, i;
      if (xhr.readyState !== 4) { return; }
      if (xhr.status !== 200) { updateChecked = false; return; }
      try {
        nw = versionParts(JSON.parse(xhr.responseText).tag_name);
        if (!nw) { return; }
        for (i = 0; i < 3; i++) {
          if (nw[i] === cur[i]) { continue; }
          if (nw[i] > cur[i]) {
            $('about-update-ver').textContent = nw.join('.');
            show($('about-update'), true);
          }
          break;
        }
      } catch (e) {}
    };
    try { xhr.send(); } catch (e) { updateChecked = false; }
  }
  function showTab(name) {
    var names = ['general', 'video', 'psn', 'maint', 'about'], i;
    tab = name;
    for (i = 0; i < names.length; i++) {
      show($('page-' + names[i]), names[i] === name);
      setClass($('tab-' + names[i]), 'active', names[i] === name);
    }
    if (name === 'about') { checkForUpdate(); renderStarQr(); }
    if (name === 'maint') { renderIssueQr(); }
    show($('btn-save'), name === 'video' || name === 'general');
    show($('btn-cancel'), name === 'video' || name === 'general');
    show($('report'), false);
    show($('wipe-card'), true);
    setClass($('page-maint'), 'rep', false);
    wipeArmed = false;
    setT($('btn-wipe'), 'wipe_btn');
    focusables = panelItems();
    setFocus(names.indexOf(name));
  }

  function openPanel(name, which) {
    var k;
    if (!panel) { panelSaved = focusIndex; }
    panel = name;
    for (k in PAGE_IDS) { if (PAGE_IDS.hasOwnProperty(k)) { show($(PAGE_IDS[k]), k === name); } }
    show($('pad-help'), false);
    if (name === 'settings') {
      netReset();
      draft = qualityFor('all');
      draft.lang = lang;
      draft.target = 'all';
      draft.auto = autoEnabled();
      drawSettings();
      showTab(which || 'video');
    }
    else { if (name === 'add' && S) { drawAdd(); } focusables = panelItems(); setFocus(0); }
  }
  function closePanel() {
    var saved = panelSaved, k;
    netReset();
    panel = null;
    draft = null;
    for (k in PAGE_IDS) { if (PAGE_IDS.hasOwnProperty(k)) { show($(PAGE_IDS[k]), false); } }
    consolesKey = '';
    if (S) { buildConsoles(); } else { focusables = HOME_IDS.map($); }
    setFocus(saved);
  }

  function showReport() {
    var lines = ['Chiaki for Samsung TV · modo antiguo', navigator.userAgent,
                 'phase=' + (S && S.phase) + ' session=' + !!(S && S.loggedIn) + ' consoles=' + ((S && S.consoles) || []).length].concat(tail.slice(-12));
    $('report').textContent = lines.join('\n')
      .replace(/\b(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\b/g, '$1.x')
      .replace(/[A-Za-z0-9+\/]{28,}={0,2}/g, '<oculto>');
    show($('report'), true);
    show($('wipe-card'), false);
    setClass($('page-maint'), 'rep', true);
    refocus();
  }
  function wipe() {
    if (!wipeArmed) { wipeArmed = true; setT($('btn-wipe'), 'wipe_again'); return; }
    wiping = true;
    post({ cmd: 'logout' });
    try { localStorage.removeItem(CONFIG_KEY); localStorage.removeItem(LANG_KEY);
      localStorage.removeItem(GLOBAL_KEY); localStorage.removeItem(PROFILES_KEY); localStorage.removeItem(AUTO_KEY); } catch (e) {}
    setTimeout(function () { location.reload(); }, 800);
  }
  function openBluetooth() {
    function help() { show($('pad-help'), true); }
    if (!(isTizen && tizen.application && tizen.application.launch)) { help(); return; }
    try { tizen.application.launch('org.tizen.menu', function () {}, help); } catch (e) { help(); }
  }

  function press(el) {
    var id = el.id;
    if (id === 'pad-chip') { openPanel('pad'); }
    else if (id === 'btn-add') { openPanel('add'); }
    else if (id === 'btn-settings') { openPanel('settings'); }
    else if (id.indexOf('tab-') === 0) { showTab(id.slice(4)); }
    else if (id === 'btn-save') { saveSettings(); }
    else if (id === 'btn-cancel' || id === 'btn-add-cancel' || id === 'btn-pad-back') { closePanel(); }
    else if (id === 'btn-logout') { post({ cmd: 'logout' }); }
    else if (id === 'btn-report') { showReport(); }
    else if (id === 'btn-wipe') { wipe(); }
    else if (id === 'btn-pad-bt') { openBluetooth(); }
    else if (id === 'btn-add-go') {
      if (S.loggedIn) { post({ cmd: 'refresh' }); closePanel(); } else { openPanel('settings', 'psn'); }
    }
    else if (id === 'btn-add-ps4') {
      if (S.phase === 'idle') { openCode('ps4'); }
    }
    else if (id === 'btn-add-manual') {
      if (S.phase === 'idle') { openAccount(); }
    }
    else if (id === 'btn-add-pair') {
      var c = targetConsole();
      if (!c || S.phase !== 'idle') { return; }
      if (isPaired(c.duid)) { post({ cmd: 'unpair', duid: c.duid }); } else { openCode(c.duid); }
    }
    else if (id === 'opt-net') { netPress(); }
    else if (id.indexOf('opt-') === 0) { changeSetting(el, 1); }
    else if (el.getAttribute('data-act') === 'wake') { wakeSelected(el.getAttribute('data-card')); }
    else if (el.getAttribute('data-act') === 'del') { removeConsole(el); }
    else if (el.getAttribute('data-ok') === '1' && S.phase === 'idle') { connectTo(el.getAttribute('data-duid')); }
  }

  // Moves the focus to the closest element in the direction of the arrow.
  function move(dx, dy) {
    var from = focusables[focusIndex].getBoundingClientRect(), best = -1, score = 1e9, i, r, x, y, along, across, d;
    for (i = 0; i < focusables.length; i++) {
      if (i === focusIndex) { continue; }
      r = focusables[i].getBoundingClientRect();
      x = (r.left + r.right - from.left - from.right) / 2;
      y = (r.top + r.bottom - from.top - from.bottom) / 2;
      along = dx ? x * dx : y * dy;
      across = Math.abs(dx ? y : x);
      if (along <= 4 || (dx && across > Math.max(from.height, r.height) / 2)) { continue; }
      d = along + across * (dy ? 0.25 : 1);
      if (d < score) { score = d; best = i; }
    }
    if (best >= 0) { setFocus(best); }
  }

  function homeKey(k) {
    var el = focusables[focusIndex], isOpt = el && el.id.indexOf('opt-') === 0;
    userMoved = true;
    var rep = $('report');
    if (panel === 'settings' && tab === 'maint' && rep.className.indexOf('hidden') < 0) {   // full-screen report
      if (k === KEY.UP || k === KEY.DOWN) { rep.scrollTop += (k === KEY.DOWN ? 1 : -1) * 150; }
      else if (k === KEY.BACK || k === KEY.OK) { show(rep, false); setClass($('page-maint'), 'rep', false); show($('wipe-card'), true); refocus(); }
      return;
    }
    if (k === KEY.BACK) { if (panel) { closePanel(); } else { exitApp(); } return; }
    if (!panel && k === KEY.YELLOW) { openPanel('add'); return; }
    if (!panel && k === KEY.BLUE) { openPanel('settings'); return; }
    if (!panel && k === KEY.GREEN) { wakeSelected(cardDuid); return; }
    if (!el) { return; }
    if (panel === 'settings' && (tab === 'video' || tab === 'general') && (k === KEY.UP || k === KEY.DOWN)) {
      if (isOpt) { setFocus(focusIndex + (k === KEY.UP ? -1 : 1)); return; }
      if (k === KEY.UP && (el.id === 'btn-save' || el.id === 'btn-cancel')) {
        setFocus(focusables.indexOf($('btn-save')) - 1); return;
      }
    }
    if (k === KEY.UP) { move(0, -1); }
    else if (k === KEY.DOWN) { move(0, 1); }
    else if (k === KEY.LEFT) { if (isOpt) { changeSetting(el, -1); } else { move(-1, 0); } }
    else if (k === KEY.RIGHT) { if (isOpt) { changeSetting(el, 1); } else { move(1, 0); } }
    else if (k === KEY.OK) { press(el); }
  }

  function openExit() {
    releaseHeld();
    exitOpen = true;
    exitNeedsBackUp = true;
    show($('exit'), true);
  }

  function streamKeyDown(k) {
    var name = STREAM_KEYS[k];
    if (menuOpen) {   // menu acik: kumanda menuyu gezdirir, konsola tus gitmez
      ignoreUntilUp[k] = true;   // menuyu kapatan tus basili kalirsa oyuna gitmesin
      if (k === KEY.LEFT || k === KEY.UP) { menuKey('left'); }
      else if (k === KEY.RIGHT || k === KEY.DOWN) { menuKey('right'); }
      else if (k === KEY.OK) { menuKey('ok'); }
      else if (k === KEY.BACK || k === KEY.INFO) { menuKey('back'); }
      return;
    }
    if (exitOpen) {
      if (k === KEY.OK) { post({ cmd: 'stop' }); exitOpen = false; show($('exit'), false); }
      else if (k === KEY.BACK && !exitNeedsBackUp) { exitOpen = false; show($('exit'), false); }
      return;
    }
    if (k === KEY.EXIT) { post({ cmd: 'stop' }); return; }
    if (k === KEY.INFO) { ignoreUntilUp[k] = true; setMenu(true); return; }   // kumandada Info: yayin menusu
    if (k === KEY.BACK) { name = 'back'; }
    if (!name || held[name]) { return; }   // tus tekrari: zaten basili
    held[name] = true;
    post({ cmd: 'key', key: name, down: true });
    if (name === 'back') { backTimer = setTimeout(openExit, 900); }   // basili tutulursa cikis sorusu
  }

  function streamKeyUp(k) {
    var name = k === KEY.BACK ? 'back' : STREAM_KEYS[k];
    if (k === KEY.BACK) { exitNeedsBackUp = false; }
    if (!name || !held[name]) { return; }
    if (name === 'back') { clearTimeout(backTimer); }
    held[name] = false;
    post({ cmd: 'key', key: name, down: false });
  }

  document.addEventListener('keydown', function (e) {
    var k = e.keyCode, repeat = !!down[k] || e.repeat === true;
    down[k] = true;
    // Basili tutulan OK/Geri ikinci kez islenmesin (ornegin onaydan sonra arkadaki ekranda yeniden tetiklenmesin).
    // Yon tuslarinin tekrari ana ekranda istenir; yayinda zaten 'held' ile suzulur.
    if (repeat && (k === KEY.OK || k === KEY.BACK) && !(streaming && !exitOpen)) { return; }
    if (welcomeOpen) { e.preventDefault(); welcomeKey(k); return; }
    if (fatalOpen) {
      if (k === KEY.OK) { location.reload(); } else if (k === KEY.BACK) { exitApp(); }
      return;
    }
    if (!S) { if (k === KEY.BACK) { exitApp(); } return; }
    if (cancelAuto()) { e.preventDefault(); return; }
    if (acctOpen) { accountKey(e); return; }
    if (S.needPin || pairing) { pinKey(k); return; }
    if (streaming && ignoreUntilUp[k] && !menuOpen) { return; }
    if (streaming && menuOpen && repeat && (k === KEY.OK || k === KEY.BACK || k === KEY.INFO)) { return; }
    if (streaming) { streamKeyDown(k); return; }
    if (retry && retry.waiting) { if (k === KEY.BACK) { cancelRetry(); render(); } return; }
    if (S.phase === 'connecting') { if (k === KEY.BACK) { cancelRetry(); post({ cmd: 'stop' }); } return; }
    homeKey(k);
  });
  // L1 / R1 of a gamepad: next / previous tab in Settings, next / previous button on the home screen.
  (function () {
    var l = false, r = false;
    function step(d) {
      var names = ['general', 'video', 'psn', 'maint', 'about'], i;
      if (panel === 'settings') {
        i = names.indexOf(tab) + d;
        if (i >= 0 && i < names.length) { showTab(names[i]); refocus(); setFocus(focusables.indexOf($('tab-' + names[i]))); }
      } else if (!panel && !streaming && S && S.phase === 'idle') {
        i = HOME_IDS.indexOf(focusables[focusIndex] && focusables[focusIndex].id);
        if (i >= 0 && i + d >= 0 && i + d < HOME_IDS.length) { setFocus(focusables.indexOf($(HOME_IDS[i + d]))); }
      }
    }
    setInterval(function () {
      var pads = navigator.getGamepads ? navigator.getGamepads() : [], p = null, i, a, b;
      if (streaming || !S) { return; }
      for (i = 0; i < pads.length; i++) { if (pads[i] && pads[i].connected) { p = pads[i]; break; } }
      if (!p) { return; }
      a = !!(p.buttons[4] && p.buttons[4].pressed); b = !!(p.buttons[5] && p.buttons[5].pressed);
      if (a && !l) { step(-1); }
      if (b && !r) { step(1); }
      l = a; r = b;
    }, 60);
  })();

  document.addEventListener('keyup', function (e) {
    down[e.keyCode] = false;
    delete ignoreUntilUp[e.keyCode];
    if (e.keyCode === KEY.BACK) { exitNeedsBackUp = false; }
    if (streaming && S && !S.needPin) { streamKeyUp(e.keyCode); }
  });

  function registerKeys() {
    var names = ['ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info',
                 '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], i;
    for (i = 0; i < names.length; i++) {
      try { tizen.tvinputdevice.registerKey(names[i]); } catch (e) {}
    }
  }

  // ---- baslat ----------------------------------------------------------------
  fit();
  buildKeypad();
  try { if (LANGS.indexOf(localStorage.getItem(LANG_KEY)) >= 0) { lang = localStorage.getItem(LANG_KEY); } } catch (e) {}
  applyI18n();
  if (isFirstRun()) { openWelcome(); }
  probeSoon(1500);
  focusables = HOME_IDS.map($);
  setFocus(0);
  if (isTizen) { registerKeys(); }
  if (!isTizen && location.hash === '#mock') {
    // Gelistirme: masaustu tarayicida modulsuz onizleme. window.__render(durum) ile ekran cizilir.
    window.__render = function (state) { S = state; render(); };
    window.__open = function (n, w) { openPanel(n, w); };
    window.__key = homeKey;
    window.__ev = handleEvent;   // modul olaylarini taklit etmek icin: __ev({ev:'menu'}), __ev({ev:'stats',...})
    nacl = { postMessage: function (m) { window.__sent = (window.__sent || []).concat([m]); } };
  } else {
    loadModule();
  }
})();
