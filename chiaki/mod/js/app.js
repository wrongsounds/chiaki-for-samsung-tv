/* chiaki-tizen — app logic.
 *
 * Talks to the WASM module through the ct_* C ABI (Module.ccall) and receives
 * events back as JSON via window.ChiakiTizen._onEvent(). All heavy lifting
 * (protocol, crypto, A/V) happens in WASM / the TV media pipeline; this file
 * is UI state, remote-control navigation and controller input.
 */
'use strict';

(function() {

// ---------------------------------------------------------------------------
// Chiaki controller button bitmask (must match chiaki/controller.h)
// ---------------------------------------------------------------------------
var BTN = {
  CROSS: 1 << 0, MOON: 1 << 1, BOX: 1 << 2, PYRAMID: 1 << 3,
  DPAD_LEFT: 1 << 4, DPAD_RIGHT: 1 << 5, DPAD_UP: 1 << 6, DPAD_DOWN: 1 << 7,
  L1: 1 << 8, R1: 1 << 9, L3: 1 << 10, R3: 1 << 11,
  OPTIONS: 1 << 12, SHARE: 1 << 13, TOUCHPAD: 1 << 14, PS: 1 << 15
};

// Tizen TV remote keycodes
var KEY = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009,
  RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
  PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413,
  REWIND: 412, FASTFORWARD: 417, EXIT: 10182,
  CHANNEL_UP: 427, CHANNEL_DOWN: 428 // TEMPORARY: scroll #ct-debug-log
};

var C = null; // ccall shorthands, filled when the module is ready
var REMOTE_PLAY_INTERNET_ENABLED = true;
var PSN_AUTH_ENABLED = true;
var PSN_RAW_TOKEN_FIELD_ENABLED = false;
var LOCAL_PAIRING_ACCOUNT_KEY = 'localPairingAccountId';
var SPLASH_MIN_VISIBLE_MS = 1400;
var splashShownAt = (window.__ctSplashShownAt && Number(window.__ctSplashShownAt)) || Date.now();
var splashHideTimer = null;
var CODEC_H264 = 0;
var CODEC_H265 = 1;
var CODEC_H265_HDR = 2;

function samsungTvYearFromModel(text) {
  text = String(text || '').toUpperCase();
  // Common Samsung TV codes: T=2020, A=2021, B=2022, C=2023, D=2024,
  // F=2025. Examples: QN90C, S95D, LS03A, TU7000.
  var m = text.match(/\b(?:QN|QE|QA|UN|UE|UA|GU|GQ)?\d{2,3}(?:QN|Q|S|LST|LS)\d{2,4}(T|A|B|C|D|F)(?=\d|[A-Z]|$)/);
  if (!m)
    m = text.match(/\b(?:QN|QE|QA|UN|UE|UA|GU|GQ|KU|KD)?\d{2,3}[A-Z]*?(T|A|B|C|D|F)(?=\d|[A-Z]|$)/);
  if (!m)
    m = text.match(/\b(?:LST|LS|Q[A-Z]?|S)\d{2,3}(T|A|B|C|D|F)(?=\d|[A-Z]|$)/);
  if (!m)
    return null;
  var years = { T: 2020, A: 2021, B: 2022, C: 2023, D: 2024, F: 2025 };
  return years[m[1]] || null;
}

function detectTvModelYear() {
  var bits = [];
  if (window.tizen && tizen.systeminfo) {
    [
      'http://tizen.org/system/model_name',
      'http://tizen.org/system/model',
      'http://tizen.org/system/build.string'
    ].forEach(function(key) {
      try {
        var val = tizen.systeminfo.getCapability(key);
        if (val) bits.push(val);
      } catch (e) {}
    });
  }
  bits.push(navigator.userAgent || '');
  for (var i = 0; i < bits.length; i++) {
    var year = samsungTvYearFromModel(bits[i]);
    if (year) return year;
  }
  return null;
}

function applyAutoPerformanceUi() {
  var year = detectTvModelYear();
  state.tvModelYear = year;
  // Keep the fast UI for unknown/older sets. Only restore richer effects when
  // the model is confidently 2024+.
  if (year && year >= 2024)
    document.body.classList.remove('perf-ui');
  else
    document.body.classList.add('perf-ui');
  if (window.__ctReport)
    window.__ctReport('ui', 'performance mode ' +
      (document.body.classList.contains('perf-ui') ? 'on' : 'off') +
      (year ? ' tvYear=' + year : ' tvYear=unknown'));
}

var state = {
  moduleReady: false,
  moduleFailed: false,
  moduleStatus: 'Cargando Chiaki',
  screen: 'consoles',
  streaming: false,
  discovered: {},        // hostId -> discovery info
  consoleListSignature: '',
  consoleListRenderTimer: null,
  tvModelYear: null,
  natProbePending: false,
  natProbeTimer: null,
  natStatus: 'idle',
  registTargetHost: null,
  autoRegistActive: false,
  gamepadTimer: null,
  currentIsPs5: false,
  currentIsRemote: false,
  currentVideoProfile: null,
  remoteButtons: 0       // buttons held via TV remote during stream
};

applyAutoPerformanceUi();

// ---------------------------------------------------------------------------
// Persistence (localStorage is fully supported in Tizen web apps)
// ---------------------------------------------------------------------------
function loadConsoles() {
  try { return JSON.parse(localStorage.getItem('consoles') || '[]'); }
  catch (e) { return []; }
}
function saveConsoles(list) {
  localStorage.setItem('consoles', JSON.stringify(list));
  schedulePersistentBackup();
}
// A console's identity is host + PSN account, so the same console can be saved
// twice under two different accounts (each with its own registration).
function consoleId(host, accountB64) {
  return (host || '') + '|' + (accountB64 || ''); // '|' safe: not in IPv4/base64
}
function entryId(c) { return c.id || consoleId(c.host, c.accountB64); }

function upsertConsole(entry) {
  var list = loadConsoles();
  if (!entry.id) entry.id = consoleId(entry.host, entry.accountB64);
  var i = list.findIndex(function(c) { return entryId(c) === entry.id; });
  if (i >= 0) list[i] = Object.assign(list[i], entry);
  else list.push(entry);
  saveConsoles(list);
}
function removeConsoleById(id) {
  saveConsoles(loadConsoles().filter(function(c) { return entryId(c) !== id; }));
  state.consoleListSignature = '';
  renderConsoleList();
  if (typeof restartDiscovery === 'function') restartDiscovery();
}
var removeArmed = { id: null, at: 0 };

function requestRemoveConsole(button) {
  var id = button.dataset.del;
  var elapsed = Date.now() - removeArmed.at;
  if (removeArmed.id === id && elapsed < 5000) {
    if (elapsed < 600) return; // accidental repeated press
    removeArmed.id = null;
    removeConsoleById(id);
    return;
  }
  removeArmed = { id: id, at: Date.now() };
  var origLabel = button.dataset.label || button.textContent;
  button.dataset.label = origLabel;
  button.textContent = '¿Borrar?';
  button.classList.add('armed');
  setTimeout(function() {
    button.textContent = origLabel;
    button.classList.remove('armed');
  }, 5000);
}

function findConsoleById(id) {
  return loadConsoles().find(function(c) { return entryId(c) === id; });
}

function dedupeConsoles(list) {
  var out = [], seen = {};
  list.forEach(function(c) {
    var id = entryId(c);
    if (seen[id] == null) {
      seen[id] = out.length;
      out.push(c);
    } else {
      out[seen[id]] = Object.assign(out[seen[id]], c);
    }
  });
  return out;
}

// One-time prefill from a bundled prefill.json (for "personal" builds). Applies
// once per install — a flag guards it, so a console you later delete stays gone.
// An entry with registKeyB64 + rpKeyB64 becomes a ready-to-stream console; an
// entry with just host/account/type shows as unpaired, so you only enter the
// 8-digit link code once. Absent file (generic build) = no-op.
function applyPrefill() {
  // fetch() is not reliable in this TV's WebKit (which is why the rest of the
  // project uses XMLHttpRequest to load local resources, see the
  // wasm loader in index.html): the data is embedded here
  // instead of reading prefill.json over the network.
  if (localStorage.getItem('prefillApplied2')) return;
  var done = function () { localStorage.setItem('prefillApplied2', '1'); };
  try {
    // Public version: no preloaded data (each user pairs their own console).
    var cfg = null;
    (function () {
      if (!cfg) { done(); return; }
      var list = cfg.consoles || (cfg.host ? [cfg] : []);
      list.forEach(function (c) {
        if (!c.host) return;
        var entry = {
          host: String(c.host).trim(),
          ps5: !!c.ps5,
          accountB64: c.accountId || c.accountB64 || '',
          label: c.label || '',
          nickname: c.nickname || c.label || String(c.host).trim()
        };
        if (c.registKeyB64 && c.rpKeyB64) {
          entry.registKeyB64 = c.registKeyB64;
          entry.rpKeyB64 = c.rpKeyB64;
          if (c.target != null) entry.target = c.target;
        }
        upsertConsole(entry);
      });
      if (cfg.psnAccountId) localStorage.setItem(LOCAL_PAIRING_ACCOUNT_KEY, cfg.psnAccountId);
      if (cfg.psnToken && window.ChiakiPSN) window.ChiakiPSN.saveToken(cfg.psnToken);
      if (cfg.settings) {
        var s = loadStreamSettings('');
        saveStreamSettings({
          resolution: cfg.settings.resolution != null ? cfg.settings.resolution : s.resolution,
          fps: cfg.settings.fps != null ? cfg.settings.fps : s.fps,
          bitrateLocal: cfg.settings.bitrateLocal != null ? cfg.settings.bitrateLocal :
            (cfg.settings.bitrateLocalPS5 != null ? cfg.settings.bitrateLocalPS5 :
              (cfg.settings.bitrateLocalPS4 != null ? cfg.settings.bitrateLocalPS4 : s.bitrateLocal)),
          bitrateRemote: cfg.settings.bitrateRemote != null ? cfg.settings.bitrateRemote :
            (cfg.settings.bitrateRemotePS5 != null ? cfg.settings.bitrateRemotePS5 :
              (cfg.settings.bitrateRemotePS4 != null ? cfg.settings.bitrateRemotePS4 : s.bitrateRemote)),
          codec: cfg.settings.codec ||
            cfg.settings.codecLocalPS5 ||
            cfg.settings.codecRemotePS5 ||
            (cfg.settings.hdr != null ? (cfg.settings.hdr ? 'h265_hdr' : 'h265') : s.codec)
        });
      }
      done();
      renderConsoleList();
      if (typeof restartDiscovery === 'function') restartDiscovery();
    })();
  } catch (e) { done(); }
}

// Decode chiaki's PSN Account ID (8-byte little-endian uint64, base64) to its
// decimal number. NOT the PSN username — that needs Sony's servers. No BigInt
// (older Tizen WebKit lacks it).
function accountIdDecimal(b64) {
  var bin;
  try { bin = atob(b64); } catch (e) { return null; }
  if (!bin || bin.length === 0) return null;
  var bytes = [];
  for (var i = 0; i < bin.length; i++) bytes.push(bin.charCodeAt(i) & 0xff);
  bytes.reverse(); // little-endian -> MSB first
  var dec = [0];
  for (var b = 0; b < bytes.length; b++) {
    var carry = bytes[b];
    for (var d = 0; d < dec.length; d++) {
      var val = dec[d] * 256 + carry;
      dec[d] = val % 10; carry = Math.floor(val / 10);
    }
    while (carry > 0) { dec.push(carry % 10); carry = Math.floor(carry / 10); }
  }
  return dec.reverse().join('');
}
// Manual pairing fields: clean what the user typed before it is checked or sent.
function normalizeAccountId(raw) {
  var a = String(raw || '').replace(/\s+/g, '');
  if (/^[A-Za-z0-9+\/]{11}$/.test(a)) a += '='; // 8 bytes in base64, padding left out
  return a;
}
function isValidAccountId(a) {
  try { return atob(a).length === 8; } catch (e) { return false; }
}
// Returns the host without spaces and without leading zeros in an IPv4 address
// (the console address parser reads 010 as octal); null if it looks like an IP but is not one.
function normalizeHost(raw) {
  var h = String(raw || '').replace(/\s+/g, '');
  if (!/^[\d.]+$/.test(h)) return h;
  var parts = h.split('.');
  if (parts.length !== 4) return null;
  for (var i = 0; i < 4; i++) {
    if (parts[i] === '' || parts[i].length > 3 || parseInt(parts[i], 10) > 255) return null;
    parts[i] = String(parseInt(parts[i], 10));
  }
  return parts.join('.');
}
// Per-console profiles: a console's own video settings (key: host).
var settingsTarget = '';
function loadConsoleProfiles() {
  try { return JSON.parse(localStorage.getItem('consoleProfiles') || '{}') || {}; }
  catch (e) { return {}; }
}
function saveConsoleProfiles(p) {
  localStorage.setItem('consoleProfiles', JSON.stringify(p));
  schedulePersistentBackup();
}
// Optional network test in Settings (drawn by ps5-ui.js).
window.ChiakiNet = {
  onEvent: null,
  // The console chosen in Settings, otherwise the last one played.
  start: function() {
    var list = loadConsoles().filter(function(c) { return c.host; });
    var last = settingsTarget;
    try { last = last || localStorage.getItem('lastConsoleHost'); } catch (e) {}
    var c = list.filter(function(x) { return x.host === last; })[0] || list[0];
    if (!c || !C || !C.netTest) return false;
    C.netTest(c.host, c.ps5 ? 1 : 0);
    return true;
  },
  stop: function() { if (C && C.netTest) C.netTest('', 0); }
};

window.ChiakiProfiles = {
  consoles: function() {
    var seen = {}, out = [];
    loadConsoles().forEach(function(c) {
      if (!c.host || seen[c.host]) return;
      seen[c.host] = 1;
      out.push({ host: c.host, name: c.nickname || c.label || c.host, ps5: !!c.ps5, has: !!loadConsoleProfiles()[c.host] });
    });
    return out;
  },
  target: function() { return settingsTarget; },
  setTarget: function(host) { settingsTarget = host || ''; fillSettingsFields(); },
  clear: function(host) {
    var p = loadConsoleProfiles(); delete p[host]; saveConsoleProfiles(p);
    fillSettingsFields();
  }
};
function loadStreamSettings(host) {
  var base = loadGlobalStreamSettings();
  if (host === undefined) host = state.lastEntry && state.lastEntry.host;
  var o = host ? loadConsoleProfiles()[host] : null;
  if (!o) return base;
  return {
    resolution: (o.resolution === 3 || o.resolution === 4) ? o.resolution : base.resolution,
    fps: (o.fps === 30 || o.fps === 60) ? o.fps : base.fps,
    hdr: o.codec ? o.codec === 'h265_hdr' : base.hdr,
    bitrateLocal: o.bitrateLocal != null ? o.bitrateLocal : base.bitrateLocal,
    bitrateRemote: o.bitrateRemote != null ? o.bitrateRemote : base.bitrateRemote,
    codec: o.codec || base.codec
  };
}
function loadGlobalStreamSettings() {
  var res = parseInt(localStorage.getItem('streamResolution') || '3', 10);
  var fps = parseInt(localStorage.getItem('streamFps') || '30', 10);
  if (res !== 3 && res !== 4) res = 3;
  if (fps !== 30 && fps !== 60) fps = 30;
  var hdr = localStorage.getItem('streamHdr') === '1';
  var legacyPs5Codec = hdr ? 'h265_hdr' : 'h265';
  var localBitrate = loadBitrateSetting('streamBitrateLocal');
  if (!localStorage.getItem('streamBitrateLocal'))
    localBitrate = loadBitrateSetting('streamBitrateLocalPS5') ||
      loadBitrateSetting('streamBitrateLocalPS4');
  var remoteBitrate = loadBitrateSetting('streamBitrateRemote');
  if (!localStorage.getItem('streamBitrateRemote'))
    remoteBitrate = loadBitrateSetting('streamBitrateRemotePS5') ||
      loadBitrateSetting('streamBitrateRemotePS4');
  var codec = loadCodecSetting('streamCodec', '', true);
  if (!codec)
    codec = loadCodecSetting('streamCodecLocalPS5',
      localStorage.getItem('streamCodecRemotePS5') || legacyPs5Codec, true);
  return {
    resolution: res,
    fps: fps,
    hdr: hdr,
    bitrateLocal: localBitrate,
    bitrateRemote: remoteBitrate,
    codec: codec
  };
}
function saveStreamSettings(settings, host) {
  if (host) {
    var pr = loadConsoleProfiles();
    pr[host] = {
      resolution: settings.resolution, fps: settings.fps,
      bitrateLocal: settings.bitrateLocal || 0, bitrateRemote: settings.bitrateRemote || 0,
      codec: normalizeCodecSetting(settings.codec, true)
    };
    saveConsoleProfiles(pr);
    return;
  }
  localStorage.setItem('streamResolution', String(settings.resolution));
  localStorage.setItem('streamFps', String(settings.fps));
  var codec = normalizeCodecSetting(settings.codec, true);
  localStorage.setItem('streamHdr', codec === 'h265_hdr' ? '1' : '0');
  localStorage.setItem('streamBitrateLocal', String(settings.bitrateLocal || 0));
  localStorage.setItem('streamBitrateRemote', String(settings.bitrateRemote || 0));
  localStorage.setItem('streamCodec', codec);
  localStorage.setItem('streamCodecPS4', 'h264');
  localStorage.setItem('streamCodecLocalPS5', codec);
  localStorage.setItem('streamCodecRemotePS5', codec);
  schedulePersistentBackup();
}

var TV_BACKUP_ROOT = 'documents';
var TV_BACKUP_DIR = 'ChiakiTizen';
var TV_BACKUP_FILE = 'remote-play-state.json';
var persistentBackupTimer = null;
var persistentBackupStatus = 'not checked';
var persistentBackupLastError = '';
var persistentBackupRestored = false;

var PERSISTENT_BACKUP_KEYS = [
  'uiLang',
  'hapticsLevel', 'autoConnect', 'videoCompat', 'touchClickOnly',
  'consoleProfiles',
  'sessionHistory',
  'consoles',
  LOCAL_PAIRING_ACCOUNT_KEY,
  'psnProfiles',
  'psnActiveProfileId',
  'psnOAuthToken',
  'psnRefreshToken',
  'psnTokenExpiresAt',
  'psnRemoteAccountId',
  'psnRemoteAccountIdDecimal',
  'psnRemoteOnlineId',
  'streamResolution', 'streamFps', 'streamHdr', 'streamBitrateLocal', 'streamBitrateRemote',
  'streamCodec', 'streamCodecPS4', 'streamCodecLocalPS5', 'streamCodecRemotePS5',
  'perfDefaultsV1', 'welcomeDone', 'lastConsoleHost', 'autoQuality', 'autoQualityState', 'retryMax', 'showStats', 'menuShortcut', 'gameMode', 'padDeadzone', 'padMap'
];

function setPersistentBackupStatus(status, err) {
  persistentBackupStatus = status;
  persistentBackupLastError = err && (err.name || err.message || String(err)) || '';
  if (window.__ctReport)
    window.__ctReport('storage', 'persistent backup ' + status +
      (persistentBackupLastError ? ': ' + persistentBackupLastError : ''));
}

function persistentBackupAvailable() {
  return !!(window.tizen && tizen.filesystem);
}

function hasLocalIdentityState() {
  return !!(
    localStorage.getItem('consoles') ||
    localStorage.getItem(LOCAL_PAIRING_ACCOUNT_KEY) ||
    localStorage.getItem('psnProfiles') ||
    localStorage.getItem('psnOAuthToken') ||
    localStorage.getItem('psnRefreshToken')
  );
}

function buildPersistentBackupState() {
  var values = {};
  PERSISTENT_BACKUP_KEYS.forEach(function(key) {
    var value = localStorage.getItem(key);
    if (value != null) values[key] = value;
  });
  return {
    version: 1,
    app: 'chiaki-tizen',
    savedAt: new Date().toISOString(),
    localStorage: values
  };
}

function applyPersistentBackupState(data) {
  if (!data || data.app !== 'chiaki-tizen' || !data.localStorage)
    return false;
  PERSISTENT_BACKUP_KEYS.forEach(function(key) {
    if (Object.prototype.hasOwnProperty.call(data.localStorage, key))
      localStorage.setItem(key, String(data.localStorage[key]));
  });
  return true;
}

function resolvePersistentBackupDir(mode, ok, fail) {
  if (!persistentBackupAvailable()) {
    setPersistentBackupStatus('unavailable');
    if (fail) fail(new Error('Tizen filesystem unavailable'));
    return;
  }
  try {
    tizen.filesystem.resolve(TV_BACKUP_ROOT, function(root) {
      try {
        root.resolve(TV_BACKUP_DIR, ok, function() {
          if (mode === 'r') {
            if (fail) fail(new Error('backup directory missing'));
            return;
          }
          try { ok(root.createDirectory(TV_BACKUP_DIR)); }
          catch (err) { if (fail) fail(err); }
        }, mode);
      } catch (err) {
        if (fail) fail(err);
      }
    }, function(err) {
      if (fail) fail(err);
    }, mode);
  } catch (err) {
    if (fail) fail(err);
  }
}

function writePersistentBackup() {
  if (persistentBackupTimer) {
    clearTimeout(persistentBackupTimer);
    persistentBackupTimer = null;
  }
  if (!persistentBackupAvailable()) {
    setPersistentBackupStatus('unavailable');
    return;
  }
  var text;
  try {
    text = JSON.stringify(buildPersistentBackupState());
  } catch (err) {
    setPersistentBackupStatus('serialize failed', err);
    return;
  }
  resolvePersistentBackupDir('rw', function(dir) {
    function writeFile(file) {
      try {
        file.openStream('w', function(stream) {
          try {
            stream.write(text);
            stream.close();
            setPersistentBackupStatus('saved');
          } catch (err) {
            try { stream.close(); } catch (e) {}
            setPersistentBackupStatus('write failed', err);
          }
        }, function(err) {
          setPersistentBackupStatus('open failed', err);
        }, 'UTF-8');
      } catch (err) {
        setPersistentBackupStatus('write failed', err);
      }
    }
    try {
      dir.resolve(TV_BACKUP_FILE, writeFile, function() {
        try { writeFile(dir.createFile(TV_BACKUP_FILE)); }
        catch (err) { setPersistentBackupStatus('create failed', err); }
      }, 'rw');
    } catch (err) {
      setPersistentBackupStatus('resolve file failed', err);
    }
  }, function(err) {
    setPersistentBackupStatus('directory failed', err);
  });
}

function schedulePersistentBackup() {
  if (!persistentBackupAvailable()) return;
  if (persistentBackupTimer) clearTimeout(persistentBackupTimer);
  persistentBackupTimer = setTimeout(writePersistentBackup, 800);
}

function deletePersistentBackup(done) {
  if (persistentBackupTimer) {
    clearTimeout(persistentBackupTimer);
    persistentBackupTimer = null;
  }
  if (!persistentBackupAvailable()) {
    setPersistentBackupStatus('unavailable');
    if (done) done(false);
    return;
  }
  resolvePersistentBackupDir('rw', function(dir) {
    try {
      dir.resolve(TV_BACKUP_FILE, function(file) {
        try {
          dir.deleteFile(file.fullPath, function() {
            setPersistentBackupStatus('deleted');
            if (done) done(true);
          }, function(err) {
            setPersistentBackupStatus('delete failed', err);
            writePersistentBackup();
            if (done) done(false);
          });
        } catch (err) {
          setPersistentBackupStatus('delete failed', err);
          writePersistentBackup();
          if (done) done(false);
        }
      }, function() {
        setPersistentBackupStatus('no backup file');
        if (done) done(true);
      }, 'rw');
    } catch (err) {
      setPersistentBackupStatus('delete failed', err);
      if (done) done(false);
    }
  }, function(err) {
    setPersistentBackupStatus('directory failed', err);
    if (done) done(false);
  });
}

function restorePersistentBackup(done) {
  if (hasLocalIdentityState()) {
    setPersistentBackupStatus('local state present');
    if (done) done(false);
    return;
  }
  if (!persistentBackupAvailable()) {
    setPersistentBackupStatus('unavailable');
    if (done) done(false);
    return;
  }

  var completed = false;
  var timeout = setTimeout(function() {
    if (completed) return;
    completed = true;
    setPersistentBackupStatus('restore timed out');
    if (done) done(false);
  }, 2500);
  function finish(restored) {
    if (completed) return;
    completed = true;
    clearTimeout(timeout);
    if (done) done(!!restored);
  }

  resolvePersistentBackupDir('r', function(dir) {
    try {
      dir.resolve(TV_BACKUP_FILE, function(file) {
        try {
          file.openStream('r', function(stream) {
            try {
              var text = stream.read(file.fileSize || 0);
              stream.close();
              var data = JSON.parse(text || '{}');
              persistentBackupRestored = applyPersistentBackupState(data);
              setPersistentBackupStatus(persistentBackupRestored ? 'restored' : 'ignored');
              finish(persistentBackupRestored);
            } catch (err) {
              try { stream.close(); } catch (e) {}
              setPersistentBackupStatus('restore failed', err);
              finish(false);
            }
          }, function(err) {
            setPersistentBackupStatus('open failed', err);
            finish(false);
          }, 'UTF-8');
        } catch (err) {
          setPersistentBackupStatus('restore failed', err);
          finish(false);
        }
      }, function() {
        setPersistentBackupStatus('no backup file');
        finish(false);
      }, 'r');
    } catch (err) {
      setPersistentBackupStatus('restore failed', err);
      finish(false);
    }
  }, function(err) {
    setPersistentBackupStatus('directory missing', err);
    finish(false);
  });
}

window.ChiakiTizenBackup = {
  schedule: schedulePersistentBackup,
  write: writePersistentBackup,
  remove: deletePersistentBackup,
  restore: restorePersistentBackup,
  status: function() {
    return {
      status: persistentBackupStatus,
      error: persistentBackupLastError,
      restored: persistentBackupRestored,
      path: TV_BACKUP_ROOT + '/' + TV_BACKUP_DIR + '/' + TV_BACKUP_FILE
    };
  }
};

function loadBitrateSetting(key) {
  var kbps = parseInt(localStorage.getItem(key) || '0', 10);
  if (!isFinite(kbps) || kbps < 0) return 0;
  if (kbps > 50000) kbps = 50000;
  return Math.round(kbps / 1000) * 1000;
}

function normalizeCodecSetting(codec, ps5) {
  codec = String(codec || '').toLowerCase();
  if (!ps5) return 'h264';
  return (codec === 'h264' || codec === 'h265' || codec === 'h265_hdr') ? codec : 'h265';
}

function loadCodecSetting(key, fallback, ps5) {
  var stored = localStorage.getItem(key);
  if (!stored && !fallback) return '';
  return normalizeCodecSetting(stored || fallback, ps5);
}

function codecValue(codec, ps5) {
  codec = normalizeCodecSetting(codec, ps5);
  if (codec === 'h265_hdr') return CODEC_H265_HDR;
  if (codec === 'h265') return CODEC_H265;
  return CODEC_H264;
}

function streamVideoProfileFor(ps5, remote) {
  var s = loadStreamSettings();
  if (ps5) {
    return {
      bitrate: remote ? s.bitrateRemote : s.bitrateLocal,
      codec: codecValue(s.codec, true)
    };
  }
  return {
    bitrate: remote ? s.bitrateRemote : s.bitrateLocal,
    codec: CODEC_H264
  };
}

function hideSplash() {
  var splash = document.getElementById('app-splash');
  if (!splash || splash.classList.contains('hidden')) return;
  if (splashHideTimer) return;
  var elapsed = Date.now() - splashShownAt;
  var wait = Math.max(0, SPLASH_MIN_VISIBLE_MS - elapsed);
  splashHideTimer = setTimeout(function() {
    splash.classList.add('hidden');
    splashHideTimer = null;
  }, wait);
}

function setModuleStatus(text, failed) {
  state.moduleStatus = text || state.moduleStatus;
  if (failed) state.moduleFailed = true;
  // Only surface something on the splash for a genuine failure. Routine boot
  // chatter (preflight checks, xhr/instantiate progress, pthread pool
  // counts, etc.) still lands in #ct-debug-log (Blue key) for diagnostics,
  // but shouldn't flash under the title on every normal, successful boot.
  if (failed) {
    var splash = document.getElementById('app-splash');
    if (splash) {
      var el = splash.querySelector('.module-status');
      if (!el) {
        el = document.createElement('p');
        el.className = 'module-status';
        splash.appendChild(el);
      }
      el.textContent = state.moduleStatus;
    }
  }
  var status = document.getElementById('regist-status');
  if (status && state.screen === 'regist' && !state.moduleReady) {
    status.textContent = state.moduleStatus;
    status.className = failed ? 'status err' : 'status';
  }
}

function moduleWaitMessage() {
  if (state.moduleFailed)
    return state.moduleStatus;
  return state.moduleStatus || 'Chiaki is still starting. Try again in a moment.';
}

function diagnosticTrail() {
  if (!window.__ctDiagnostics || !window.__ctDiagnostics.length)
    return '';
  return window.__ctDiagnostics.join(' | ');
}

// ---------------------------------------------------------------------------
// WASM bridge
// ---------------------------------------------------------------------------
window.ChiakiTizen = {
  _onModuleReady: function() {
    if (C) return;
    C = {
      init: Module.cwrap('ct_init', 'number', []),
      discoveryStart: Module.cwrap('ct_discovery_start', 'number', ['string', 'string']),
      discoveryStop: Module.cwrap('ct_discovery_stop', null, []),
      wakeup: Module.cwrap('ct_wakeup', 'number', ['string', 'string', 'number']),
      registStart: Module.cwrap('ct_regist_start', 'number', ['string', 'number', 'string', 'number']),
      registStop: Module.cwrap('ct_regist_stop', null, []),
      autoRegistStartRemote: Module.cwrap('ct_auto_regist_start_remote', 'number',
        ['number', 'string', 'string', 'string', 'string', 'number', 'number', 'string', 'number', 'string']),
      // HDR-aware 7-arg entry point. The last param (hdr) was added after the
      // wasm was last rebuilt on some machines, so a matching 6-arg wrapper is
      // kept as a fallback — see sessionStart() below.
      sessionStart: Module.cwrap('ct_session_start', 'number',
        ['string', 'number', 'string', 'string', 'number', 'number', 'number', 'number', 'number']),
      sessionStartNoHdr: Module.cwrap('ct_session_start', 'number',
        ['string', 'number', 'string', 'string', 'number', 'number']),
      sessionStop: Module.cwrap('ct_session_stop', null, []),
      sessionSleep: Module.cwrap('ct_session_sleep', null, []),
      playbackMode: Module.cwrap('ct_set_playback_mode', null, ['number']),
      setLoginPin: Module.cwrap('ct_session_set_login_pin', null, ['string']),
      controllerState: Module.cwrap('ct_controller_state', null,
        ['number', 'number', 'number', 'number', 'number', 'number', 'number']),
      controllerTouchState: Module.cwrap('ct_controller_touch_state', null,
        ['number', 'number', 'number', 'number', 'number', 'number']),
      controllerMotionState: Module.cwrap('ct_controller_motion_state', null,
        ['number', 'number', 'number', 'number', 'number', 'number', 'number']),
      // PSN over-the-internet transport (see app/js/psn-signaling.js)
      sessionStartRemote: Module.cwrap('ct_session_start_remote', 'number',
        ['number', 'string', 'string', 'number', 'number', 'number',
         'number', 'number', 'number', 'number', 'string', 'number']),
      psnWsOpen: Module.cwrap('ct_psn_ws_open', 'number', ['string', 'string']),
      psnWsClose: Module.cwrap('ct_psn_ws_close', null, []),
      httpdStart: Module.cwrap('ct_httpd_start', 'number', ['number', 'string']),
      httpdInfo: Module.cwrap('ct_httpd_info', null, ['string']),
      httpdStop: Module.cwrap('ct_httpd_stop', null, []),
      phoneKeyboard: Module.cwrap('ct_set_phone_keyboard', null, ['number']),
      netTest: Module.cwrap('ct_net_test', null, ['string', 'number']),
      psnStunGather: Module.cwrap('ct_psn_stun_gather', 'number', ['string', 'string']),
      psnPunch: Module.cwrap('ct_psn_punch', 'number',
        ['string', 'number', 'string', 'string', 'number', 'number']),
      // Party chat microphone (see micInit() below and ct_mic_* in bridge.cc)
      micInit: Module.cwrap('ct_mic_init', null, []),
      micFrame: Module.cwrap('ct_mic_frame', null, ['number', 'number']),
      micToggle: Module.cwrap('ct_mic_toggle', null, ['number'])
    };

    // Expose the transport to the PSN signaling module (fire-and-forget; the
    // results come back as psn* events routed in _onEvent below).
    window.ChiakiTizen.psnTransport = {
      wsOpen: function(token, fqdn) { return C.psnWsOpen(token, fqdn); },
      wsClose: function() { return C.psnWsClose(); },
      stunGather: function(host, port) { return C.psnStunGather(host, port || '3478'); },
      punch: function(candidatesCsv, portType, hashedLocalB64, hashedConsoleB64, sidLocal, sidConsole) {
        return C.psnPunch(candidatesCsv, portType | 0,
          hashedLocalB64 || '', hashedConsoleB64 || '', sidLocal | 0, sidConsole | 0);
      }
    };
    window.ChiakiTizen.sessionStartRemote = function(ps5, registKeyB64, rpKeyB64,
      res, fps, hdr, bitrate, codec, ctrlFd, dataFd, psIp, psCtrlPort) {
      usePhoneKeyboard();
      useVideoMode();
      return C.sessionStartRemote(ps5, registKeyB64, rpKeyB64, res, fps, hdr, bitrate, codec,
        ctrlFd, dataFd, psIp, psCtrlPort);
    };
    window.ChiakiTizen.autoRegistStartRemote = function(ps5, accountB64, data1B64,
      data2B64, customData1B64, ctrlFd, dataFd, psIp, psCtrlPort, localIp) {
      return C.autoRegistStartRemote(ps5, accountB64, data1B64, data2B64, customData1B64,
        ctrlFd, dataFd, psIp, psCtrlPort, localIp || '');
    };
    window.ChiakiTizen.loadStreamSettingsForRemote = function() {
      return loadStreamSettings();
    };
    // Deliberately NOT calling C.init() here: this fires from
    // Module.onRuntimeInitialized, which runs synchronously on the real
    // browser main thread, before PROXY_TO_PTHREAD has handed main() off to
    // a worker. Every ct_* entry point (see the threading-model comment atop
    // bridge.cc) is meant to run off the main thread; calling ct_init() from
    // here used to hang forever (likely inside mbedTLS's entropy/RNG
    // seeding in chiaki_lib_init(), which blocks in a way that's fine on a
    // real pthread worker but freezes Tizen's WebKit when run on the actual
    // main thread). wasm's own main() already calls ct_init() correctly on
    // the proxied worker and emits a "ready" event when it's done — see the
    // 'ready' case below.
  },

  _onEvent: function(jsonStr) {
    var ev;
    try { ev = JSON.parse(jsonStr); } catch (e) { return; }
    switch (ev.type) {
      case 'ready': onCoreReady(); break;
      case 'discoveryHosts': onDiscoveryHosts(ev.hosts || []); break;
      case 'registFinished': onRegistFinished(ev); break;
      case 'autoRegistFinished':
        if (window.ChiakiPSN && window.ChiakiPSN.onTransportEvent)
          window.ChiakiPSN.onTransportEvent(ev);
        onAutoRegistFinished(ev);
        break;
      case 'connected': onStreamConnected(); break;
      case 'loginPinRequest': onLoginPinRequest(ev); break;
      case 'nickname':
        if (state.streaming && state.currentHost)
          upsertConsole({ host: state.currentHost, nickname: ev.nickname });
        break;
      case 'quit':
        if (state.autoRegistActive) {
          if (window.ChiakiPSN && window.ChiakiPSN.onTransportEvent)
            window.ChiakiPSN.onTransportEvent(ev);
          if (ev && ev.isError)
            onAutoRegistFinished({ success: false, error: ev.reason || 'registration session failed' });
          break;
        }
        onStreamQuit(ev);
        break;
      case 'rumble': onRumble(ev.left, ev.right); break;
      case 'haptic': onHaptic(ev.l, ev.r); break;
      case 'triggerEffects': onTriggerEffects(ev.left, ev.right); break;
      case 'ledColor': onLedColor(ev.r, ev.g, ev.b); break;
      case 'micState': onMicState(ev); break;
      case 'playerIndex': onPlayerIndex(ev.index); break;
      case 'streamStats':
        state.lastStats = { kbps: ev.kbps, fps: ev.fps, width: ev.width,
                            height: ev.height, hdr: ev.hdr };
        monitorStreamHealth(ev);
        if (window.ChiakiMetrics) window.ChiakiMetrics.sample(ev);
        if (window.ChiakiAutoQuality) window.ChiakiAutoQuality.sample(ev);
        if (state.hudOpen) populateHud();
        updateStatsOverlay(ev);
        break;
      // PSN over-the-internet transport events -> the signaling module
      case 'psnWsOpen':
      case 'psnWsClosed':
      case 'psnNotification':
      case 'psnStun':
        if (ev.type === 'psnStun') onNatProbeStun(ev);
        if (window.ChiakiPSN && window.ChiakiPSN.onTransportEvent)
          window.ChiakiPSN.onTransportEvent(ev);
        break;
      case 'psnRedirect':
        onPhoneRedirect(ev.url);
        break;
      case 'phonePad':
      onPhonePad(ev);
      break;
    case 'keyboard':
      onConsoleKeyboard(ev.open);
      break;
    case 'netTest':
      if (window.ChiakiNet.onEvent) window.ChiakiNet.onEvent(ev);
      break;
    case 'httpdState':
        onPhoneServerState(ev);
        break;
      case 'psnPunch':
        if (window.ChiakiPSN && window.ChiakiPSN.onTransportEvent)
          window.ChiakiPSN.onTransportEvent(ev);
        break;
    }
  },

  _onModuleLoadFailed: function() {
    setModuleStatus('Chiaki core script failed to load.', true);
    document.getElementById('console-list').innerHTML =
      '<p class="empty-hint">' + escapeHtml(state.moduleStatus) + '</p>';
    hideSplash();
  },

  _onModuleStatus: function(text) {
    if (/^\[storage\]/.test(String(text))) return;
    setModuleStatus(text, /failed|abort|bad memory|exception|^\[error\]|^\[promise\]/i.test(String(text)));
  }
};

if (window.__ctModuleStatusQueue) {
  window.__ctModuleStatusQueue.forEach(function(t) { window.ChiakiTizen._onModuleStatus(t); });
  window.__ctModuleStatusQueue = [];
}

// Fired by the 'ready' event that wasm's main() emits once ct_init() has
// completed on the proxied pthread worker (see _onModuleReady above).
function onCoreReady() {
  if (state.moduleReady) return;
  state.moduleReady = true;
  state.moduleFailed = false;
  setModuleStatus('Chiaki core ready', false);
  // Discovery uses both the global broadcast (255.255.255.255), like chiaki-ng,
  // and the TV's subnet-directed broadcast. Saved consoles are also pinged
  // directly (unicast) so their status works even if broadcast is filtered.
  computeBroadcastAddr(function(bcast) {
    state.broadcastAddr = bcast;
    startDiscovery();
  });
  renderConsoleList();
  startNatProbe(false);
  hideSplash();
  autoConnectOnStart();
}

function savedHostsCsv() {
  var seen = {}, ips = [];
  loadConsoles().forEach(function(c) {
    if (c.host && !seen[c.host]) { seen[c.host] = true; ips.push(c.host); }
  });
  return ips.join(',');
}
function startDiscovery() {
  if (!C) return;
  var bcast = state.broadcastAddr || '255.255.255.255';
  var hosts = savedHostsCsv();
  var targets = hosts ? hosts.split(',') : [];
  // The core sends to additional targets only when its primary destination is
  // 255.255.255.255. The global broadcast also reaches consoles on subnets
  // other than /24, regardless of the TV's subnet mask.
  var globalBroadcast = '255.255.255.255';
  if (bcast !== globalBroadcast && targets.indexOf(bcast) < 0)
    targets.unshift(bcast);
  if (window.__ctReport)
    window.__ctReport('discovery', 'broadcast ' + globalBroadcast +
      (bcast !== globalBroadcast ? ' + ' + bcast : '') + ' + ' +
      (hosts ? hosts.split(',').length : 0) + ' unicast');
  C.discoveryStart(globalBroadcast, targets.join(','));
}
// Re-run discovery after the saved list changes so new consoles get polled
// (and removed ones stop). Stop then start are queued in order on the worker.
function restartDiscovery() {
  if (!C || !state.moduleReady) return;
  C.discoveryStop();
  startDiscovery();
}

// Determine the subnet-directed broadcast from the TV's IPv4 (Wi-Fi or wired)
// via tizen.systeminfo; fall back to the global broadcast. This additional
// directed broadcast assumes a /24 because Tizen does not report the subnet mask.
// Async because systeminfo is callback-based.
function computeBroadcastAddr(cb) {
  var fallback = '255.255.255.255';
  if (!(window.tizen && tizen.systeminfo && tizen.systeminfo.getPropertyValue)) {
    cb(fallback); return;
  }
  var nets = ['WIFI_NETWORK', 'ETHERNET_NETWORK'];
  var i = 0;
  (function tryNext() {
    if (i >= nets.length) { cb(fallback); return; }
    var key = nets[i++];
    try {
      tizen.systeminfo.getPropertyValue(key, function(info) {
        var ip = info && info.ipAddress;
        if (ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip !== '0.0.0.0') {
          var p = ip.split('.'); p[3] = '255';
          cb(p.join('.'));
        } else { tryNext(); }
      }, function() { tryNext(); });
    } catch (e) { tryNext(); }
  })();
}

// ---------------------------------------------------------------------------
// Screens & focus (D-pad navigation)
// ---------------------------------------------------------------------------
function show(screenId) {
  if (screenId !== 'settings') stopPhoneLogin();
  if (screenId !== 'pad' && screenId !== 'stream' && !phonePad.paired && phonePad.wanted) {
    phonePad.wanted = false; // left the controller screen without pairing a phone
    stopPhoneServerIfIdle();
  }
  document.querySelectorAll('.screen').forEach(function(s) {
    s.classList.remove('active');
  });
  document.getElementById('screen-' + screenId).classList.add('active');
  state.screen = screenId;
  var first = document.querySelector('#screen-' + screenId + ' [data-nav], #screen-' + screenId + ' .console-card');
  if (first) first.focus();
}

function focusables() {
  return Array.prototype.slice.call(document.querySelectorAll(
    '#screen-' + state.screen + ' .active [data-nav], ' +
    '#screen-' + state.screen + ' [data-nav], ' +
    '#screen-' + state.screen + ' .console-card'
  )).filter(function(el) { return el.offsetParent !== null; });
}

function moveFocus(delta) {
  var els = focusables();
  if (!els.length) return;
  var i = els.indexOf(document.activeElement);
  var next = i < 0 ? 0 : Math.min(els.length - 1, Math.max(0, i + delta));
  els[next].focus();
}

function focusById(id) {
  var el = document.getElementById(id);
  if (!el || el.offsetParent === null) return false;
  el.focus();
  return true;
}

function handleSettingsDirectionalFocus(code) {
  if (state.screen !== 'settings') return false;
  var el = document.activeElement;
  if (!el) return false;
  var pagesList = ['general', 'pad', 'video', 'psn', 'maint', 'about'];
  var tabs = pagesList.map(function(p) { return 'btn-settings-' + p + '-tab'; });
  var ti = tabs.indexOf(el.id);

  if (ti >= 0) {
    if (code === KEY.RIGHT && ti < tabs.length - 1) return focusById(tabs[ti + 1]);
    if (code === KEY.LEFT && ti > 0) return focusById(tabs[ti - 1]);
    if (code === KEY.DOWN) {
      var firstEl = document.querySelector('#settings-page-' + pagesList[ti] + ' [data-nav]');
      if (pagesList[ti] === 'video') return focusById('setting-resolution-button');
      if (firstEl && firstEl.offsetParent !== null) { firstEl.focus(); return true; }
      return focusById('btn-settings-cancel');
    }
  }
  if (code === KEY.UP) {
    if (el.id === 'setting-resolution-button') return focusById('btn-settings-video-tab');
    if (settingsPage === 'psn' && (el.id === 'btn-psn-advanced' || el.id === 'btn-psn-clear'))
      return focusById('btn-settings-psn-tab');
    if (settingsPage === 'maint' && el.id === 'btn-psn-debug-report')
      return focusById('btn-settings-maint-tab');
  }
  return false;
}

var openTvSelectId = null;

function tvSelectButton(id) {
  return document.querySelector('[data-select-for="' + cssEscape(id) + '"]');
}

function tvSelectMenu(id) {
  return document.getElementById(id + '-menu');
}

function syncTvSelect(id) {
  var select = document.getElementById(id);
  var button = tvSelectButton(id);
  var menu = tvSelectMenu(id);
  if (!select || !button) return;
  var opt = select.options[select.selectedIndex];
  button.textContent = opt ? opt.text : '';
  if (menu) {
    Array.prototype.forEach.call(menu.querySelectorAll('.tv-select-option'), function(btn) {
      btn.classList.toggle('selected', btn.dataset.value === select.value);
    });
  }
}

function syncAllTvSelects() {
  Array.prototype.forEach.call(document.querySelectorAll('.native-select-source'), function(select) {
    syncTvSelect(select.id);
  });
}

function populateTvSelectMenu(select) {
  var menu = tvSelectMenu(select.id);
  if (!menu) return;
  menu.innerHTML = '';
  Array.prototype.forEach.call(select.options, function(opt) {
    var item = document.createElement('button');
    item.type = 'button';
    item.className = 'tv-select-option';
    item.dataset.value = opt.value;
    item.setAttribute('data-nav', '');
    item.textContent = opt.text;
    item.addEventListener('click', function() {
      select.value = opt.value;
      syncTvSelect(select.id);
      if (typeof Event === 'function')
        select.dispatchEvent(new Event('change'));
      closeTvSelect(true);
    });
    menu.appendChild(item);
  });
}

function rebuildTvSelect(id) {
  var select = document.getElementById(id);
  if (!select) return;
  populateTvSelectMenu(select);
  syncTvSelect(id);
}

function closeTvSelect(focusButton) {
  if (!openTvSelectId) return;
  var button = tvSelectButton(openTvSelectId);
  var menu = tvSelectMenu(openTvSelectId);
  if (button) button.classList.remove('open');
  if (menu) menu.classList.add('hidden');
  var id = openTvSelectId;
  openTvSelectId = null;
  if (focusButton && button)
    button.focus();
  syncTvSelect(id);
}

function openTvSelect(id) {
  closeTvSelect(false);
  var button = tvSelectButton(id);
  var menu = tvSelectMenu(id);
  if (!button || !menu) return;
  openTvSelectId = id;
  button.classList.add('open');
  menu.classList.remove('hidden');
  syncTvSelect(id);
  var selected = menu.querySelector('.tv-select-option.selected') || menu.querySelector('.tv-select-option');
  if (selected) selected.focus();
}

function toggleTvSelect(id) {
  if (openTvSelectId === id) closeTvSelect(true);
  else openTvSelect(id);
}

function initBitrateOptions() {
  Array.prototype.forEach.call(document.querySelectorAll('.bitrate-select'), function(select) {
    if (select.options.length) return;
    var auto = document.createElement('option');
    auto.value = '0';
    auto.text = 'Auto';
    select.appendChild(auto);
    for (var mbps = 1; mbps <= 50; mbps++) {
      var opt = document.createElement('option');
      opt.value = String(mbps * 1000);
      opt.text = mbps + ' Mbps';
      select.appendChild(opt);
    }
  });
}

function initTvSelects() {
  initBitrateOptions();
  Array.prototype.forEach.call(document.querySelectorAll('.native-select-source'), function(select) {
    var button = tvSelectButton(select.id);
    var menu = tvSelectMenu(select.id);
    if (!button || !menu) return;
    populateTvSelectMenu(select);
    button.addEventListener('click', function() {
      toggleTvSelect(select.id);
    });
    syncTvSelect(select.id);
  });
}

// The card currently in focus, whether the card itself, a profile row, or its
// delete button.
function focusedConsoleCard() {
  var el = document.activeElement;
  if (!el) return null;
  if (el.classList.contains('console-card')) return el;
  if (el.classList.contains('console-user-row')) return el.closest('.console-card');
  if (el.classList.contains('cc-del') || el.classList.contains('cc-btn')) return el.closest('.console-card');
  return null;
}
// If a delete button is focused, move focus back to its card first (so
// up/down leaves the card row cleanly).
function focusCardIfOnDelete() {
  var el = document.activeElement;
  if (el && (el.classList.contains('cc-del') || el.classList.contains('cc-btn'))) {
    var row = el.closest('.console-user-row');
    if (row) row.focus();
    else el.closest('.console-card').focus();
  }
}

function focusedConsoleTarget() {
  var el = document.activeElement;
  if (!el) return null;
  if (el.classList.contains('console-card') || el.classList.contains('console-user-row'))
    return el;
  if (el.classList.contains('cc-del') || el.classList.contains('cc-btn'))
    return el.closest('.console-user-row') || el.closest('.console-card');
  return null;
}

// ---------------------------------------------------------------------------
// Console list
// ---------------------------------------------------------------------------
function onDiscoveryHosts(hosts) {
  hosts.forEach(function(h) { state.discovered[h.hostAddr] = h; });
  updateLocalNetworkChip();
  reconcileSavedConsoleAddresses();
  scheduleConsoleListRender();
}

function scheduleConsoleListRender() {
  if (state.screen !== 'consoles') return;
  if (state.consoleListRenderTimer) return;
  state.consoleListRenderTimer = setTimeout(function() {
    state.consoleListRenderTimer = null;
    renderConsoleList();
  }, 150);
}

function discoveredConsoleType(d) {
  var text = ((d && d.hostType) || '') + ' ' + ((d && d.hostName) || '');
  if (/ps5/i.test(text)) return 'ps5';
  if (/ps4/i.test(text)) return 'ps4';
  return null;
}

function discoveredOnlineState(host) {
  var d = state.discovered[host];
  return d && (d.state === 'ready' || d.state === 'standby');
}

function updateSavedDiscoveryMetadata(list) {
  var changed = false;
  list.forEach(function(c) {
    var d = state.discovered[c.host];
    if (!d) return;
    if (d.hostId && c.hostId !== d.hostId) {
      c.hostId = d.hostId;
      changed = true;
    }
    if (d.hostName && !c.discoveredName) {
      c.discoveredName = d.hostName;
      changed = true;
    }
  });
  return changed;
}

function migrateSavedHost(list, oldHost, newHost, d) {
  var changed = false;
  list.forEach(function(c) {
    if (c.host !== oldHost) return;
    c.host = newHost;
    c.id = consoleId(newHost, c.accountB64);
    if (d && d.hostId) c.hostId = d.hostId;
    if (d && d.hostName && !c.discoveredName) c.discoveredName = d.hostName;
    changed = true;
  });
  return changed;
}

function reconcileSavedConsoleAddresses() {
  var saved = loadConsoles();
  if (!saved.length) return;

  var changed = updateSavedDiscoveryMetadata(saved);
  var savedHosts = {};
  saved.forEach(function(c) { if (c.host) savedHosts[c.host] = true; });

  // Strong match: once we have stored a discovery hostId, follow it across
  // DHCP changes. All profiles for the old address move together.
  Object.keys(state.discovered).forEach(function(host) {
    if (savedHosts[host]) return;
    var d = state.discovered[host];
    if (!d || !d.hostId || !discoveredOnlineState(host)) return;
    var oldHosts = {};
    saved.forEach(function(c) {
      if (c.hostId === d.hostId && c.host !== host)
        oldHosts[c.host] = true;
    });
    Object.keys(oldHosts).forEach(function(oldHost) {
      if (migrateSavedHost(saved, oldHost, host, d)) {
        changed = true;
        if (window.__ctReport)
          window.__ctReport('discovery', 'updated saved console address ' +
            oldHost + ' -> ' + host + ' by hostId');
      }
    });
  });

  savedHosts = {};
  saved.forEach(function(c) { if (c.host) savedHosts[c.host] = true; });

  // Fallback for existing installs that never stored hostId: if exactly one
  // unsaved online console of a type appears and exactly one offline paired
  // saved address of that same type exists, treat it as DHCP reassignment.
  ['ps5', 'ps4'].forEach(function(type) {
    var candidates = [];
    Object.keys(state.discovered).forEach(function(host) {
      if (savedHosts[host] || !discoveredOnlineState(host)) return;
      var d = state.discovered[host];
      if (discoveredConsoleType(d) === type)
        candidates.push({ host: host, discovery: d });
    });
    if (candidates.length !== 1) return;

    var oldHosts = {};
    saved.forEach(function(c) {
      if (!c.registKeyB64 || !c.rpKeyB64) return;
      if ((type === 'ps5') !== !!c.ps5) return;
      if (discoveredOnlineState(c.host)) return;
      oldHosts[c.host] = true;
    });
    var oldHostList = Object.keys(oldHosts);
    if (oldHostList.length !== 1) return;

    var candidate = candidates[0];
    if (migrateSavedHost(saved, oldHostList[0], candidate.host, candidate.discovery)) {
      changed = true;
      if (window.__ctReport)
        window.__ctReport('discovery', 'updated saved console address ' +
          oldHostList[0] + ' -> ' + candidate.host + ' by single-candidate match');
    }
  });

  if (changed)
    saveConsoles(dedupeConsoles(saved));
}

function profileDisplayName(c) {
  return c.label || (c.accountB64 ? ('ID ' + accountIdDecimal(c.accountB64)) : 'Usuario sin nombre');
}

function consoleDisplayName(host, d, profiles) {
  if (d && d.hostName) return d.hostName;
  for (var i = 0; i < profiles.length; i++) {
    if (profiles[i].discoveredName) return profiles[i].discoveredName;
  }
  for (var j = 0; j < profiles.length; j++) {
    if (profiles[j].nickname) return profiles[j].nickname;
  }
  return host;
}

function consoleGroupKey(c) {
  return c.hostId || c.host || entryId(c);
}

function renderConsoleList() {
  updateLocalNetworkChip();
  updatePsnStatusChip();
  var listEl = document.getElementById('console-list');
  var saved = loadConsoles();
  var savedHosts = {};
  var entries = [];
  var groupsByKey = {};
  var groupOrder = [];

  saved.forEach(function(c) {
    var key = consoleGroupKey(c);
    var group = groupsByKey[key];
    if (!group) {
      group = { key: key, host: c.host, profiles: [], saved: true };
      groupsByKey[key] = group;
      groupOrder.push(group);
    }
    group.profiles.push(c);
    savedHosts[c.host] = true;
  });
  groupOrder.forEach(function(group) {
    var first = group.profiles[0] || {};
    var d = state.discovered[group.host];
    entries.push({
      key: group.key,
      host: group.host,
      name: consoleDisplayName(group.host, d, group.profiles),
      paired: group.profiles.some(function(c) { return !!c.registKeyB64; }),
      ps5: !!first.ps5,
      state: d ? d.state : 'unknown',
      app: d ? d.runningApp : '',
      saved: true,
      profiles: group.profiles.map(function(c) {
        return {
          id: entryId(c),
          host: c.host,
          ps5: !!c.ps5,
          paired: !!c.registKeyB64,
          label: profileDisplayName(c)
        };
      })
    });
  });
  Object.keys(state.discovered).forEach(function(host) {
    if (savedHosts[host]) return; // already shown as a saved entry
    var d = state.discovered[host];
    entries.push({
      key: host, host: host, name: d.hostName || host, paired: false,
      ps5: /ps5/i.test(d.hostType || ''), state: d.state, app: d.runningApp,
      saved: false, profiles: []
    });
  });

  var lastHost = localStorage.getItem('lastConsoleHost') || '';
  if (lastHost) {
    entries = entries.filter(function(e) { return e.host === lastHost; })
      .concat(entries.filter(function(e) { return e.host !== lastHost; }));
  }

  var signature = JSON.stringify(entries.map(function(e) {
    return [
      e.key || '', e.host || '', e.name || '', e.paired ? 1 : 0,
      e.ps5 ? 1 : 0, e.state || '', e.app || '', e.saved ? 1 : 0,
      e.profiles.map(function(p) {
        return [p.id || '', p.label || '', p.paired ? 1 : 0].join(':');
      }).join(',')
    ];
  }));
  if (signature === state.consoleListSignature)
    return;
  state.consoleListSignature = signature;

  var focusedId = document.activeElement && document.activeElement.dataset
    ? document.activeElement.dataset.id : '';
  var focusedHost = document.activeElement && document.activeElement.dataset
    ? document.activeElement.dataset.host : '';
  var focusedDelete = document.activeElement &&
    document.activeElement.classList.contains('cc-del');
  var focusedAct = document.activeElement && document.activeElement.classList.contains('cc-btn') &&
    !focusedDelete ? document.activeElement.dataset.act : '';
  var focusedProfile = document.activeElement &&
    document.activeElement.classList.contains('console-user-row');

  listEl.innerHTML = '';

  if (!entries.length) {
    listEl.innerHTML = '<p class="empty-hint searching">Buscando consolas en tu red&hellip; ' +
      'Ninguna todavía: puedes añadirla por IP abajo.</p>';
    return;
  }

  var STATE_LABEL = { ready: 'Encendida', standby: 'En reposo', unknown: 'Sin conexión' };
  entries.forEach(function(e) {
    var multiProfile = e.profiles.length > 1;
    var firstProfile = e.profiles[0];
    var card = document.createElement('div');
    card.className = 'console-card';
    card.tabIndex = 0;
    card.dataset.host = e.host;
    card.dataset.ps5 = e.ps5 ? '1' : '0';
    card.dataset.paired = e.paired ? '1' : '0';
    card.dataset.multiProfile = multiProfile ? '1' : '0';
    if (!multiProfile && firstProfile) card.dataset.id = firstProfile.id;
    var stateLabel = STATE_LABEL[e.state] || e.state;
    var consoleType = e.ps5 ? 'PS5' : 'PS4';
    card.innerHTML =
      '<div class="cc-header">' +
        '<span class="cc-badge ' + (e.ps5 ? 'ps5' : 'ps4') +
          '" aria-label="' + consoleType + '" title="' + consoleType + '">' +
          consoleType + '</span>' +
        '<span class="cc-main">' +
          '<span class="name">' + escapeHtml(e.name) + '</span>' +
          '<span class="addr">' + escapeHtml(e.host) +
            (e.app ? ' &middot; ' + escapeHtml(e.app) : '') + '</span>' +
          (!multiProfile && firstProfile
            ? '<span class="cc-psn">' + escapeHtml(firstProfile.label) + '</span>'
            : '') +
          (multiProfile ? '' :
            '<span class="cc-status"><span class="state ' + e.state + '">' + stateLabel + '</span>' +
            '<span class="cc-sep">&middot;</span>' +
            '<span class="cc-paired-txt">' + (e.paired ? 'Vinculada' : 'Sin vincular') + '</span></span>') +
        '</span>' +
        (multiProfile
          ? '<span class="cc-tags"><span class="cc-paired">' + e.profiles.length + ' usuarios</span>' +
            '<span class="state ' + e.state + '">' + stateLabel + '</span></span>'
          : '<span class="cc-actions">' +
              '<button class="cc-btn primary" tabindex="0" data-act="connect">' +
                (e.paired ? 'Conectar' : 'Vincular') + '</button>' +
              (e.paired && e.state !== 'ready'
                ? '<button class="cc-btn" tabindex="0" data-act="wake">Despertar</button>' : '') +
              (e.saved && firstProfile
                ? '<button class="cc-btn cc-del" tabindex="0" data-id="' + escapeHtml(firstProfile.id) +
                  '" data-del="' + escapeHtml(firstProfile.id) + '">Eliminar</button>'
                : '') +
            '</span>') +
      '</div>' +
      (multiProfile
        ? '<div class="cc-users">' + e.profiles.map(function(p) {
          return '<div class="console-user-row" tabindex="0" data-nav data-id="' +
              escapeHtml(p.id) + '" data-host="' + escapeHtml(p.host) + '" data-ps5="' +
              (p.ps5 ? '1' : '0') + '" data-paired="' + (p.paired ? '1' : '0') + '">' +
              '<span class="cc-user-name">' + escapeHtml(p.label) + '</span>' +
              '<span class="cc-user-status">' + (p.paired ? 'Vinculada' : 'Vincular') + '</span>' +
              '<button class="cc-del" tabindex="0" data-id="' + escapeHtml(p.id) +
                '" data-del="' + escapeHtml(p.id) +
                '" aria-label="Remove ' + escapeHtml(p.label) + '">&#10005;</button>' +
            '</div>';
        }).join('') + '</div>'
        : '');
    listEl.appendChild(card);
  });

  if (focusedId || focusedHost) {
    var selector = focusedId && focusedProfile
      ? '.console-user-row[data-id="' + cssEscape(focusedId) + '"]'
      : (focusedId
        ? '.console-card[data-id="' + cssEscape(focusedId) + '"], .console-user-row[data-id="' + cssEscape(focusedId) + '"]'
        : '.console-card[data-host="' + cssEscape(focusedHost) + '"]');
    var restored = listEl.querySelector(selector);
    if (restored) {
      if (focusedDelete) {
        var del = restored.classList.contains('cc-del') ? restored : restored.querySelector('.cc-del');
        if (del) restored = del;
      } else if (focusedAct) {
        var act = restored.querySelector('[data-act="' + focusedAct + '"]');
        if (act) restored = act;
      }
      restored.focus();
    }
  }
}

function escapeHtml(s) {
  var d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML;
}

function cssEscape(s) {
  if (window.CSS && CSS.escape) return CSS.escape(s);
  return String(s).replace(/["\\]/g, '\\$&');
}

function activateConsole(card) {
  if (card.classList.contains('console-card') && card.dataset.multiProfile === '1') {
    var row = card.querySelector('.console-user-row');
    if (row) row.focus();
    return;
  }
  var host = card.dataset.host || (card.closest('.console-card') && card.closest('.console-card').dataset.host);
  var ps5 = card.dataset.ps5 === '1' ||
    (card.closest('.console-card') && card.closest('.console-card').dataset.ps5 === '1');
  if (card.dataset.paired !== '1') {
    // Prefilled-but-unpaired: carry its account/label into the pairing form so
    // only the 8-digit code is left to enter.
    var pre = card.dataset.id ? findConsoleById(card.dataset.id) : null;
    openRegist(host, ps5, pre && pre.accountB64, pre && pre.label);
    return;
  }
  // Paired. Resolve the specific saved entry (host + account) so we use the
  // right registration when a console is listed under more than one account.
  var entry = card.dataset.id ? findConsoleById(card.dataset.id) : null;
  if (!entry || !entry.registKeyB64) { openRegist(host, ps5); return; }
  var onLan = !!state.discovered[entry.host];
  if (onLan && state.discovered[entry.host].state === 'standby' && C) {
    wakeAndConnect(entry);
    return;
  }
  var token = REMOTE_PLAY_INTERNET_ENABLED
    && window.ChiakiPSN && window.ChiakiPSN.loadToken && window.ChiakiPSN.loadToken();
  if (!onLan && token) startRemoteStream(entry);
  else startStream(entry);
}

// Over-the-internet stream via the PSN signaling flow (psn-signaling.js).
function startRemoteStream(saved) {
  if (!saved || !saved.registKeyB64 || !saved.rpKeyB64) { openRegist(saved && saved.host, saved && saved.ps5); return; }
  var host = saved.host, ps5 = !!saved.ps5;
  clearQuitTimer();
  show('stream');
  var video = document.getElementById('stream-video');
  video.muted = false; video.volume = 1.0;
  var overlay = document.getElementById('stream-overlay');
  overlay.classList.remove('hidden', 'error');
  document.getElementById('stream-status').textContent = 'Conectando por internet…';
  state.currentHost = host;
  try { localStorage.setItem('lastConsoleHost', host); schedulePersistentBackup(); } catch (e) {}
  state.currentIsPs5 = ps5;
  state.currentIsRemote = true;
  state.currentVideoProfile = streamVideoProfileFor(ps5, true);
  resetHud();
  state.streaming = true;
  startGamepadLoop();
  window.ChiakiPSN.connectRemote({
    host: host, ps5: ps5,
    registKeyB64: saved.registKeyB64, rpKeyB64: saved.rpKeyB64,
    id: saved.id || entryId(saved),
    accountB64: saved.accountB64 || '',
    duid: saved.duid || '',
    nickname: saved.nickname,
    label: saved.label,
    discoveredName: saved.discoveredName
  }).catch(function(e) {
    onStreamQuit({ reason: 'remote: ' + (e && e.message ? e.message : 'failed') });
  });
}

function showToast(text) {
  var t = document.getElementById('ct-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'ct-toast';
    document.body.appendChild(t);
  }
  t.textContent = text || '';
  t.style.display = text ? 'block' : 'none';
}

// Connect on start: once per launch, only with a single paired console. Any key,
// click or gamepad button during the countdown stops it.
function autoConnectOnStart() {
  var enabled = false;
  try { enabled = localStorage.getItem('autoConnect') === '1'; } catch (e) {}
  var list = loadConsoles().filter(function(c) { return c.host; });
  var entry = list[0];
  if (!enabled || !entry || !entry.registKeyB64 ||
      list.some(function(c) { return c.host !== entry.host; })) return;
  var timer = null, pads = null;
  function stop(e) {
    if (e && e.preventDefault) { e.preventDefault(); e.stopImmediatePropagation(); }
    clearTimeout(timer);
    clearInterval(pads);
    window.removeEventListener('keydown', stop, true);
    window.removeEventListener('mousedown', stop, true);
    showToast('');
  }
  window.addEventListener('keydown', stop, true);
  window.addEventListener('mousedown', stop, true);
  pads = setInterval(function() {
    var all = navigator.getGamepads ? navigator.getGamepads() : [];
    for (var i = 0; i < all.length; i++) {
      if (all[i] && Array.prototype.some.call(all[i].buttons, function(b) { return b.pressed; })) return stop();
    }
  }, 100);
  showToast('Conectando sola\u2026 pulsa cualquier tecla para cancelar');
  timer = setTimeout(function() {
    stop();
    if (state.screen !== 'consoles' || state.streaming) return;
    var d = state.discovered[entry.host];
    if (d && d.state === 'standby' && C) wakeAndConnect(entry);
    else startStream(entry);
  }, 4000);
}

function wakeAndConnect(entry) {
  clearInterval(state.wakeTimer);
  C.wakeup(entry.host, entry.registKeyB64, entry.ps5 ? 1 : 0);
  showToast('Despertando la consola\u2026');
  var t0 = Date.now();
  state.wakeTimer = setInterval(function() {
    var d = state.discovered[entry.host];
    if (state.screen !== 'consoles') {
      clearInterval(state.wakeTimer);
      showToast('');
    } else if (d && d.state === 'ready') {
      clearInterval(state.wakeTimer);
      showToast('');
      startStream(entry);
    } else if (Date.now() - t0 > 90000) {
      clearInterval(state.wakeTimer);
      showToast('La consola no responde. Int\u00e9ntalo otra vez.');
      setTimeout(function() { showToast(''); }, 4000);
    }
  }, 1000);
}

function runCardAction(btn) {
  var card = btn.closest('.console-card');
  if (!card) return;
  if (btn.dataset.act === 'wake') wakeConsole(card);
  else activateConsole(card);
}

function wakeConsole(card) {
  var saved = card.dataset.id ? findConsoleById(card.dataset.id)
    : loadConsoles().find(function(c) { return c.host === card.dataset.host; });
  if (saved && saved.registKeyB64) {
    C.wakeup(saved.host, saved.registKeyB64, saved.ps5 ? 1 : 0);
  }
}

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------
function autoRegistAvailable(host) {
  if (!host || !state.discovered[host] || !discoveredOnlineState(host)) return false;
  if (!window.ChiakiPSN || !window.ChiakiPSN.loadToken || !window.ChiakiPSN.autoRegister) return false;
  return !!window.ChiakiPSN.loadToken();
}

function updateAutoRegistButton() {
  var btn = document.getElementById('btn-regist-auto');
  if (!btn) return;
  var host = document.getElementById('regist-host').value.trim();
  btn.classList.toggle('hidden', !autoRegistAvailable(host));
}

function openAddAccount() {
  var saved = loadConsoles();
  var base = saved.find(function(c) { return c.host === state.lastFocusedHost; }) || saved[0];
  if (!base) return;
  openRegist(base.host, !!base.ps5);
  state.registAddingAccount = true;
  document.getElementById('regist-account').value = '';
  document.getElementById('regist-label').value = 'TV';
  document.getElementById('regist-pin').value = '';
  updateAccountHint();
  document.getElementById('regist-account').focus();
}

// When adding another account, do not overwrite one that is already paired.
function isDuplicateAccount(host, account) {
  if (!state.registAddingAccount) return false;
  var existing = findConsoleById(consoleId(host, account));
  return !!(existing && existing.registKeyB64);
}

var DUPLICATE_ACCOUNT_MSG = 'Esa cuenta ya está guardada. Escribe el Account ID de la otra cuenta.';

function openRegist(host, ps5, account, label) {
  state.registAddingAccount = false;
  state.registTargetHost = host || '';
  document.getElementById('regist-host').value = host || '';
  document.getElementById('regist-target').value = ps5 ? 'ps5' : 'ps4';
  syncTvSelect('regist-target');
  document.getElementById('regist-account').value =
    (account != null && account !== '') ? account : (localStorage.getItem(LOCAL_PAIRING_ACCOUNT_KEY) || '');
  document.getElementById('regist-label').value = label || '';
  document.getElementById('regist-status').textContent = '';
  updateAccountHint();
  updateAutoRegistButton();
  state.registManualAccount = false;
  updateRegistAccountView();
  renderRegistPicker();
  show('regist');
}

// Live-decode the entered PSN Account ID base64 to its numeric account id.
function updateAccountHint() {
  var hintEl = document.getElementById('regist-account-hint');
  if (!hintEl) return;
  var b64 = normalizeAccountId(document.getElementById('regist-account').value);
  if (!b64) { hintEl.textContent = ''; return; }
  var dec = isValidAccountId(b64) ? accountIdDecimal(b64) : null;
  hintEl.textContent = dec ? ('Account ID: ' + dec) : 'Account ID no válido';
}

function submitRegist() {
  if (!state.moduleReady) {
    var waitStatus = document.getElementById('regist-status');
    waitStatus.textContent = moduleWaitMessage();
    waitStatus.className = state.moduleFailed ? 'status err' : 'status';
    return;
  }

  var hostRaw = document.getElementById('regist-host').value;
  var host = normalizeHost(hostRaw);
  var ps5 = document.getElementById('regist-target').value === 'ps5';
  var account = normalizeAccountId(document.getElementById('regist-account').value);
  var label = document.getElementById('regist-label').value.trim();
  var pinText = document.getElementById('regist-pin').value.replace(/\s+/g, '');
  var pin = parseInt(pinText, 10);
  var status = document.getElementById('regist-status');

  function fail(msg) {
    status.textContent = msg;
    status.className = 'status err';
  }
  if (!hostRaw.trim() || !account || !pinText) {
    fail('Rellena la IP de la consola, el Account ID de PSN y el código de 8 cifras.');
    return;
  }
  if (host === null) {
    fail('La IP de la consola no es válida. Ejemplo: 192.168.1.20');
    return;
  }
  if (!isValidAccountId(account)) {
    fail('El Account ID no es válido. Son 11 o 12 caracteres con el código de la cuenta, no el nombre de usuario.');
    return;
  }
  if (!/^\d{8}$/.test(pinText)) {
    fail('El código de vinculación tiene 8 cifras.');
    return;
  }
  if (isDuplicateAccount(host, account)) {
    fail(DUPLICATE_ACCOUNT_MSG);
    return;
  }
  status.textContent = 'Vinculando\u2026';
  status.className = 'status';
  localStorage.setItem(LOCAL_PAIRING_ACCOUNT_KEY, account);
  state.registTargetHost = host;
  state.registTargetPs5 = ps5;
  state.registTargetAccount = account;
  state.registTargetLabel = label;
  // TEMPORARY: ct_regist_start() now always dispatches asynchronously (it
  // has to run on the pthread worker main()/ct_init() use, not wherever this
  // click handler executes on \u2014 see CT_DISPATCH_TO_WORKER in bridge.cc), so
  // its return value here is just "queued", never a real pass/fail. Every
  // outcome, including immediate validation failures that used to show here
  // synchronously, now arrives via the "registFinished" event -> onRegistFinished().
  C.registStart(host, ps5 ? 1 : 0, account, pin >>> 0);
}

function submitAutoRegist() {
  if (!state.moduleReady) {
    var waitStatus = document.getElementById('regist-status');
    waitStatus.textContent = moduleWaitMessage();
    waitStatus.className = state.moduleFailed ? 'status err' : 'status';
    return;
  }

  var host = document.getElementById('regist-host').value.trim();
  var ps5 = document.getElementById('regist-target').value === 'ps5';
  var account = document.getElementById('regist-account').value.trim();
  var label = document.getElementById('regist-label').value.trim();
  var status = document.getElementById('regist-status');
  var d = state.discovered[host];

  if (isDuplicateAccount(host, account)) {
    status.textContent = DUPLICATE_ACCOUNT_MSG;
    status.className = 'status err';
    return;
  }
  if (!host || !account || !d) {
    status.textContent = 'La vinculación automática necesita la consola en tu red y el Account ID.';
    status.className = 'status err';
    return;
  }
  if (!window.ChiakiPSN || !window.ChiakiPSN.autoRegister || !window.ChiakiPSN.loadToken()) {
    status.textContent = 'Inicia sesión en PSN y vuelve a probar la vinculación automática.';
    status.className = 'status err';
    return;
  }

  status.textContent = 'Vinculando automáticamente por PSN...';
  status.className = 'status';
  localStorage.setItem(LOCAL_PAIRING_ACCOUNT_KEY, account);
  state.registTargetHost = host;
  state.registTargetPs5 = ps5;
  state.registTargetAccount = account;
  state.registTargetLabel = label;
  state.registTargetDuid = '';
  state.autoRegistActive = true;
  window.ChiakiPSN.autoRegister({
    host: host,
    ps5: ps5,
    accountB64: account,
    duid: '',
    nickname: d.hostName || '',
    label: label,
    discoveredName: d.hostName || ''
  }).catch(function(e) {
    onAutoRegistFinished({
      success: false,
      error: e && e.message ? e.message : 'automatic pairing failed'
    });
  });
}

// Reasons reported by the engine when pairing fails
var REGIST_ERRORS = {
  network: 'No se pudo conectar con la consola. Revisa la IP y que la consola y la tele estén en la misma red.',
  timeout: 'La consola no respondió a tiempo. Comprueba que esté encendida y vuelve a intentarlo.',
  pin: 'La consola ha rechazado el código de vinculación. Genera uno nuevo e inténtalo otra vez.',
  account: 'El Account ID no es válido para vincular. Revisa que sea el de la cuenta de la consola.',
  in_use: 'La consola ya está ocupada con otra sesión. Ciérrala o reinicia la consola.',
  version: 'La versión de uso a distancia de la consola no es compatible. Actualiza el software de la consola.'
};

function onRegistFinished(ev) {
  var status = document.getElementById('regist-status');
  C.registStop();
  if (ev.success) {
    upsertConsole({
      host: state.registTargetHost,
      ps5: !!state.registTargetPs5,
      nickname: ev.serverNickname,
      registKeyB64: ev.registKeyB64,
      rpKeyB64: ev.rpKeyB64,
      target: ev.target,
      accountB64: state.registTargetAccount || '',
      label: state.registTargetLabel || ''
    });
    status.textContent = 'Vinculada con ' + (ev.serverNickname || 'console') + '.';
    status.className = 'status ok';
    restartDiscovery(); // start polling the newly-paired console's status
    setTimeout(function() { show('consoles'); renderConsoleList(); }, 1200);
  } else {
    var reason = ev.error === 'unknown' ? '' : ev.error;
    status.textContent = Object.prototype.hasOwnProperty.call(REGIST_ERRORS, reason) ? REGIST_ERRORS[reason]
      : reason ? ('No se pudo vincular: ' + reason)
      : 'No se pudo vincular. Revisa el código y que el uso a distancia esté activado.';
    status.className = 'status err';
  }
}

function onAutoRegistFinished(ev) {
  if (!state.autoRegistActive && !(ev && ev.success)) return;
  var status = document.getElementById('regist-status');
  state.autoRegistActive = false;
  if (C) C.sessionStop();
  if (ev.success) {
    upsertConsole({
      host: state.registTargetHost,
      ps5: !!state.registTargetPs5,
      nickname: ev.serverNickname,
      registKeyB64: ev.registKeyB64,
      rpKeyB64: ev.rpKeyB64,
      target: ev.target,
      accountB64: state.registTargetAccount || '',
      label: state.registTargetLabel || '',
      duid: ev.duid || state.registTargetDuid || ''
    });
    status.textContent = 'Vinculada automáticamente con ' + (ev.serverNickname || 'console') + '.';
    status.className = 'status ok';
    restartDiscovery();
    setTimeout(function() { show('consoles'); renderConsoleList(); }, 1200);
  } else {
    status.textContent = 'Falló la vinculación automática: ' +
      (ev.error || 'check PSN sign-in and Remote Play settings.');
    status.className = 'status err';
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
var resetDataArmedUntil = 0;
var settingsPage = 'video';
var NAT_STUN_HOST = 'stun.l.google.com';
var NAT_STUN_PORT = '19302';

function hasPsnRemoteLogin() {
  return !!(localStorage.getItem('psnOAuthToken') || localStorage.getItem('psnRefreshToken'));
}

function updateLocalNetworkChip() {
  var chip = document.getElementById('local-network-chip');
  if (!chip) return;
  chip.classList.toggle('on', Object.keys(state.discovered).length > 0);
}

function resetNatProbe() {
  state.natProbePending = false;
  if (state.natProbeTimer) {
    clearTimeout(state.natProbeTimer);
    state.natProbeTimer = null;
  }
  state.natStatus = 'idle';
  updateNatStatusChip();
}

function updateNatStatusChip() {
  var chip = document.getElementById('nat-status-chip');
  if (!chip) return;
  ['nat-checking', 'nat-good', 'nat-moderate', 'nat-blocked'].forEach(function(cls) {
    chip.classList.remove(cls);
  });

  var visible = hasPsnRemoteLogin() && state.natStatus !== 'idle';
  chip.classList.toggle('hidden', !visible);
  if (!visible) return;

  var labels = {
    checking: 'NAT: comprobando',
    good: 'NAT: buena',
    moderate: 'NAT: moderada',
    blocked: 'NAT: bloqueada'
  };
  var text = labels[state.natStatus] || 'NAT: desconocida';
  chip.title = text;
  chip.setAttribute('aria-label', text);
  chip.classList.add('nat-' + state.natStatus);
}

function classifyNatProbe(ev) {
  if (!ev || ev.error) return 'blocked';
  var candidates = Array.isArray(ev.candidates) ? ev.candidates : [];
  if (!candidates.length && ev.ip)
    candidates = [{ ip: ev.ip, port: ev.port, localPort: ev.localPort }];
  if (!candidates.length) return 'blocked';

  var allPreserved = candidates.every(function(c) {
    return c.localPort && c.port && Number(c.localPort) === Number(c.port);
  });
  return allPreserved ? 'good' : 'moderate';
}

function startNatProbe(force) {
  if (!hasPsnRemoteLogin() || !state.moduleReady || state.streaming ||
      !(window.ChiakiTizen && window.ChiakiTizen.psnTransport)) {
    updateNatStatusChip();
    return;
  }
  if (!force && state.natStatus !== 'idle') {
    updateNatStatusChip();
    return;
  }

  state.natStatus = 'checking';
  state.natProbePending = true;
  updateNatStatusChip();
  if (state.natProbeTimer) clearTimeout(state.natProbeTimer);
  state.natProbeTimer = setTimeout(function() {
    if (!state.natProbePending) return;
    state.natProbePending = false;
    state.natProbeTimer = null;
    state.natStatus = 'blocked';
    updateNatStatusChip();
  }, 9000);

  try {
    window.ChiakiTizen.psnTransport.stunGather(NAT_STUN_HOST, NAT_STUN_PORT);
  } catch (e) {
    state.natProbePending = false;
    clearTimeout(state.natProbeTimer);
    state.natProbeTimer = null;
    state.natStatus = 'blocked';
    updateNatStatusChip();
  }
}

function onNatProbeStun(ev) {
  if (!state.natProbePending) return;
  state.natProbePending = false;
  if (state.natProbeTimer) {
    clearTimeout(state.natProbeTimer);
    state.natProbeTimer = null;
  }
  state.natStatus = classifyNatProbe(ev);
  updateNatStatusChip();
}

function accountKeyForMatch(b64) {
  var dec = accountIdDecimal(b64);
  return dec || String(b64 || '').trim();
}

function currentPsnRemoteAccountB64() {
  return localStorage.getItem('psnRemoteAccountId') || '';
}

function currentPsnRemoteLabel() {
  var onlineId = localStorage.getItem('psnRemoteOnlineId') || '';
  if (onlineId) return onlineId;

  var accountB64 = currentPsnRemoteAccountB64();
  var accountDecimal = localStorage.getItem('psnRemoteAccountIdDecimal') || accountIdDecimal(accountB64);
  var accountKey = accountB64 ? accountKeyForMatch(accountB64) : accountDecimal;
  var saved = loadConsoles();

  for (var i = 0; i < saved.length; i++) {
    if (!saved[i].accountB64) continue;
    if (accountKeyForMatch(saved[i].accountB64) === accountKey)
      return profileDisplayName(saved[i]);
  }

  return accountDecimal ? ('ID ' + accountDecimal) : '';
}

function populatePsnProfileSelect() {
  var select = document.getElementById('setting-psn-profile');
  if (!select) return;
  var profiles = window.ChiakiPSN && window.ChiakiPSN.getProfiles
    ? window.ChiakiPSN.getProfiles() : [];
  var activeId = window.ChiakiPSN && window.ChiakiPSN.getActiveProfileId
    ? window.ChiakiPSN.getActiveProfileId() : '';
  select.innerHTML = '';
  if (!profiles.length) {
    var empty = document.createElement('option');
    empty.value = '';
    empty.text = 'No saved PSN logins';
    select.appendChild(empty);
  } else {
    profiles.forEach(function(profile) {
      var opt = document.createElement('option');
      opt.value = profile.id;
      opt.text = profile.label || profile.onlineId ||
        (profile.accountDecimal ? ('ID ' + profile.accountDecimal) : 'Saved PSN login');
      select.appendChild(opt);
    });
    select.value = activeId || profiles[0].id;
  }
  rebuildTvSelect('setting-psn-profile');
}

function activateSelectedPsnProfile() {
  var select = document.getElementById('setting-psn-profile');
  if (!select || !select.value || !window.ChiakiPSN || !window.ChiakiPSN.activateProfile)
    return;
  var profile = window.ChiakiPSN.activateProfile(select.value);
  if (profile && profile.accountB64)
    localStorage.setItem(LOCAL_PAIRING_ACCOUNT_KEY, profile.accountB64);
  schedulePersistentBackup();
  var tokenEl = document.getElementById('setting-psn-token');
  if (PSN_RAW_TOKEN_FIELD_ENABLED && tokenEl && window.ChiakiPSN.loadToken)
    tokenEl.value = window.ChiakiPSN.loadToken() || '';
  updatePsnStatusChip();
  startNatProbe(true);
  setSettingsStatus('Active PSN login: ' + currentPsnRemoteLabel(), 'ok');
}

function updatePsnStatusChip() {
  var chip = document.getElementById('psn-status-chip');
  if (!chip) return;
  var signedIn = hasPsnRemoteLogin();
  chip.classList.toggle('hidden', !signedIn);
  chip.classList.toggle('on', signedIn);
  if (signedIn) {
    var label = currentPsnRemoteLabel();
    var text = label ? ('Sesión PSN: ' + label) : 'Sesión PSN iniciada';
    chip.title = text;
    chip.setAttribute('aria-label', text);
  }
  var pill = document.getElementById('psn-session-pill');
  if (pill) {
    pill.classList.toggle('on', signedIn);
    pill.textContent = signedIn ? 'Sesión iniciada' : 'Sin sesión';
  }
  updatePsnSessionView();
  pushPhoneInfo();
}

// Version notice in Settings > About: asks GitHub for the latest stable release only
// when that tab opens, and shows a note only if it is newer. Fails silently.
var updateChecked = false;
function versionParts(v) {
  var m = /(\d+)\.(\d+)\.(\d+)/.exec(v || '');
  return m ? [+m[1], +m[2], +m[3]] : null;
}
function checkForUpdate() {
  if (updateChecked) return;
  var cur = versionParts((document.querySelector('.app-version') || {}).textContent);
  if (!cur) return;
  updateChecked = true;
  var xhr = new XMLHttpRequest();
  xhr.open('GET', 'https://api.github.com/repos/wrongsounds/chiaki-for-samsung-tv/releases/latest', true);
  xhr.timeout = 8000;
  xhr.onreadystatechange = function() {
    if (xhr.readyState !== 4) return;
    if (xhr.status !== 200) { updateChecked = false; return; }
    try {
      var tag = JSON.parse(xhr.responseText).tag_name;
      var nw = versionParts(tag);
      if (!nw) return;
      for (var i = 0; i < 3; i++) {
        if (nw[i] === cur[i]) continue;
        if (nw[i] > cur[i]) {
          document.getElementById('about-update-ver').textContent = nw.join('.');
          document.getElementById('about-update').classList.remove('hidden');
        }
        break;
      }
    } catch (e) {}
  };
  try { xhr.send(); } catch (e) { updateChecked = false; }
}

// QR to the GitHub bug-report form, with the app version and TV model filled in.
function renderIssueQr() {
  var img = document.getElementById('issue-qr');
  if (!img || img.dataset.done) return;
  var model = '';
  try { model = window.webapis.productinfo.getRealModel() || window.webapis.productinfo.getModel() || ''; } catch (e) {}
  var ver = ((document.querySelector('.app-version') || {}).textContent || '').replace(/^v/, '');
  var url = 'https://github.com/wrongsounds/chiaki-for-samsung-tv/issues/new?template=bug-report.yml' +
    '&version=' + encodeURIComponent(ver) + (model ? '&model=' + encodeURIComponent(model) : '');
  img.src = window.ChiakiQR.dataUrl(url, 440);
  img.dataset.done = '1';
}

// QR to the GitHub page, so a star is one scan away (About tab).
function renderStarQr() {
  var img = document.getElementById('star-qr');
  if (!img || img.dataset.done) return;
  try {
    img.src = window.ChiakiQR.dataUrl('https://wrongsounds.pages.dev/chiaki/gracias/', 400);
    img.dataset.done = '1';
  } catch (e) {}
}

function showSettingsPage(page, focusPanel) {
  settingsPage = (page === 'general' || page === 'pad' || page === 'psn' || page === 'maint' || page === 'about') ? page : 'video';
  var pages = ['general', 'pad', 'video', 'psn', 'maint', 'about'];
  pages.forEach(function(p) {
    var pg = document.getElementById('settings-page-' + p);
    var tab = document.getElementById('btn-settings-' + p + '-tab');
    if (pg) pg.classList.toggle('active', settingsPage === p);
    if (tab) tab.classList.toggle('active', settingsPage === p);
  });
  var panel = document.querySelector('#screen-settings .settings-panel');
  var screen = document.getElementById('screen-settings');
  if (panel) panel.classList.toggle('psn-page', settingsPage !== 'video');
  if (screen) screen.classList.toggle('psn-page-active', settingsPage !== 'video');
  var cancelBtn = document.getElementById('btn-settings-cancel');
  if (cancelBtn) cancelBtn.classList.toggle('hidden', settingsPage !== 'video');
  var saveBtn = document.getElementById('btn-settings-save');
  if (saveBtn) saveBtn.classList.toggle('hidden', settingsPage !== 'video');
  document.getElementById('debug-report').classList.add('hidden');
  document.getElementById('settings-status').textContent = '';
  if (settingsPage === 'about') { checkForUpdate(); renderStarQr(); }
  if (settingsPage === 'maint') renderIssueQr();
  if (settingsPage === 'pad') updatePadSettings();
  if (settingsPage === 'psn') updatePsnSessionView(); else stopPhoneLogin();
  if (focusPanel) {
    var first = document.querySelector('#settings-page-' + settingsPage + ' [data-nav]');
    if (first && first.offsetParent !== null) first.focus();
    else {
      var tab2 = document.getElementById('btn-settings-' + settingsPage + '-tab');
      if (tab2) tab2.focus();
    }
  }
}

// Two states: signed out -> QR + code always visible (phone server on);
// signed in -> account card with "Cerrar sesión" only (server off).
// Session status and saved consoles shown under the account row on the PSN page.
function renderPsnInfo() {
  var signedIn = hasPsnRemoteLogin();
  var set = function(id, on) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('off', !on);
    el.firstChild.textContent = on ? '\u2713' : '\u2013';
  };
  var hasRefresh = !!localStorage.getItem('psnRefreshToken');
  var hasAccount = !!(localStorage.getItem('psnRemoteAccountId') || localStorage.getItem('psnRemoteAccountIdDecimal'));
  set('psn-chk-session', signedIn);
  set('psn-chk-renew', signedIn && hasRefresh);
  set('psn-chk-remote', signedIn && REMOTE_PLAY_INTERNET_ENABLED && hasAccount);
  set('psn-chk-regist', signedIn && hasAccount);
  var ul = document.getElementById('psn-consoles');
  var none = document.getElementById('psn-consoles-none');
  if (!ul || !none) return;
  ul.innerHTML = '';
  var list = loadConsoles().filter(function(c) { return c.host; });
  none.classList.toggle('hidden', list.length > 0);
  list.forEach(function(c) {
    var li = document.createElement('li');
    var name = document.createElement('span');
    var type = c.ps5 ? 'PS5' : 'PS4';
    var nm = c.nickname || c.label || c.host;
    name.textContent = nm === type ? type : (nm + ' \u00b7 ' + type);
    var st = document.createElement('span');
    var paired = !!c.registKeyB64;
    st.className = paired ? 'ok' : '';
    st.textContent = paired ? 'Vinculada' : 'Sin vincular';
    li.appendChild(name); li.appendChild(st);
    ul.appendChild(li);
  });
}

function updatePsnSessionView() {
  var out = document.getElementById('psn-state-out');
  var inn = document.getElementById('psn-state-in');
  if (!out || !inn) return;
  var signedIn = hasPsnRemoteLogin();
  out.classList.toggle('hidden', signedIn);
  inn.classList.toggle('hidden', !signedIn);
  var lbl = document.getElementById('psn-account-label');
  if (lbl) lbl.textContent = signedIn ? (currentPsnRemoteLabel() || 'PSN') : '';
  if (signedIn) renderPsnInfo();
  if (settingsPage !== 'psn' || state.screen !== 'settings') return;
  if (signedIn) {
    setTimeout(function() { if (hasPsnRemoteLogin()) stopPhoneLogin(); }, 4000);
  } else if (!phoneLogin.started && window.ChiakiPSN && window.ChiakiPSN.loginUrl) {
    openPsnLogin();
  }
}

function updateRegistAccountView() {
  var signedIn = hasPsnRemoteLogin();
  var manual = !!state.registManualAccount;
  var okEl = document.getElementById('regist-account-ok');
  var noneEl = document.getElementById('regist-account-none');
  var manEl = document.getElementById('regist-account-manual');
  if (okEl) okEl.classList.toggle('hidden', !(signedIn && !manual));
  if (noneEl) noneEl.classList.toggle('hidden', signedIn || manual);
  if (manEl) manEl.classList.toggle('hidden', signedIn && !manual);
  var nm = document.getElementById('regist-account-name');
  if (nm) nm.textContent = signedIn ? (currentPsnRemoteLabel() || 'PSN') : '';
  if (!signedIn && !manual && noneEl) {
    // keep the manual field reachable below the login button
    if (manEl) manEl.classList.remove('hidden');
  }
}

function renderRegistPicker() {
  var box = document.getElementById('regist-picker');
  if (!box) return;
  box.innerHTML = '';
  var hosts = Object.keys(state.discovered || {});
  box.classList.toggle('hidden', !hosts.length);
  hosts.forEach(function(h) {
    var d = state.discovered[h];
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'tv-btn regist-pick';
    b.setAttribute('data-nav', '');
    b.textContent = (d.hostName || h) + ' · ' + h;
    b.addEventListener('click', function() {
      document.getElementById('regist-host').value = h;
      var ps5 = /ps5/i.test((d.hostType || '') + ' ' + (d.hostName || ''));
      document.getElementById('regist-target').value = ps5 ? 'ps5' : 'ps4';
      syncTvSelect('regist-target');
      updateAutoRegistButton();
      document.getElementById('regist-pin').focus();
    });
    box.appendChild(b);
  });
}

function fillSettingsFields() {
  var settings = loadStreamSettings(settingsTarget);
  document.getElementById('setting-resolution').value = String(settings.resolution);
  document.getElementById('setting-fps').value = String(settings.fps);
  document.getElementById('setting-hdr').value = settings.hdr ? '1' : '0';
  document.getElementById('setting-bitrate-local').value = String(settings.bitrateLocal);
  document.getElementById('setting-bitrate-remote').value = String(settings.bitrateRemote);
  document.getElementById('setting-codec').value = settings.codec;
  syncAllTvSelects();
  if (window.PS5Video && window.PS5Video.refresh) window.PS5Video.refresh();
}

function openSettings() {
  resetDataArmedUntil = 0;
  settingsTarget = '';
  fillSettingsFields();
  var authRow = document.getElementById('setting-psn-auth-row');
  if (authRow) authRow.classList.toggle('hidden', !PSN_AUTH_ENABLED || !window.ChiakiPSN);
  var redirectEl = document.getElementById('setting-psn-redirect');
  if (redirectEl) redirectEl.value = '';
  var adv = document.getElementById('psn-advanced');
  if (adv) adv.classList.add('hidden');
  hidePsnLoginLink();
  var tokenRow = document.getElementById('setting-psn-token-row');
  if (tokenRow) tokenRow.classList.toggle('hidden', !PSN_RAW_TOKEN_FIELD_ENABLED);
  var tokenEl = document.getElementById('setting-psn-token');
  if (PSN_RAW_TOKEN_FIELD_ENABLED && tokenEl && window.ChiakiPSN)
    tokenEl.value = window.ChiakiPSN.loadToken() || '';
  populatePsnProfileSelect();
  document.getElementById('debug-report').classList.add('hidden');
  document.getElementById('settings-status').textContent = '';
  showSettingsPage('video', false);
  show('settings');
  focusById('btn-settings-video-tab');   // the tab bar now starts with General, so focus the open page's tab
}

function setSettingsStatus(message, cls) {
  var status = document.getElementById('settings-status');
  status.textContent = message || '';
  status.className = 'status' + (cls ? ' ' + cls : '');
}

// ---------------------------------------------------------------------------
// PSN sign-in from a phone: the module runs a tiny web server on the TV
// (port 8730). The phone opens it, types the 4-digit code shown here, signs in
// at Sony and pastes the redirect address; it arrives as a 'psnRedirect' event.
// ---------------------------------------------------------------------------
var phoneLogin = { started: false, code: '', seq: 0, result: null, port: 8730, url: '' };

function getLocalIp(cb) {
  if (!(window.tizen && tizen.systeminfo && tizen.systeminfo.getPropertyValue)) { cb(''); return; }
  var nets = ['WIFI_NETWORK', 'ETHERNET_NETWORK'], i = 0;
  (function tryNext() {
    if (i >= nets.length) { cb(''); return; }
    var key = nets[i++];
    try {
      tizen.systeminfo.getPropertyValue(key, function(info) {
        var ip = info && info.ipAddress;
        if (ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip !== '0.0.0.0') cb(ip); else tryNext();
      }, function() { tryNext(); });
    } catch (e) { tryNext(); }
  })();
}

function phoneInfoJson() {
  var url = '';
  try { url = window.ChiakiPSN && window.ChiakiPSN.loginUrl ? window.ChiakiPSN.loginUrl() : ''; } catch (e) {}
  return JSON.stringify({ loggedIn: hasPsnRemoteLogin(), psnUrl: url, seq: phoneLogin.seq, result: phoneLogin.result });
}

function pushPhoneInfo() {
  if (phoneLogin.started && C && C.httpdInfo) C.httpdInfo(phoneInfoJson());
}

// One web server for both phone pages (sign-in and controller). It runs while
// either of them needs it and keeps the same code in the meantime.
function ensurePhoneServer(cb) {
  if (!C || !C.httpdStart) { cb('', ''); return; }
  if (!phoneLogin.code) phoneLogin.code = String(1000 + Math.floor(Math.random() * 9000));
  C.httpdInfo(phoneInfoJson());
  C.httpdStart(phoneLogin.port, phoneLogin.code);
  getLocalIp(function(ip) {
    phoneLogin.url = ip ? ('http://' + ip + ':' + phoneLogin.port) : '';
    cb(phoneLogin.url, phoneLogin.code);
  });
}

function startPhoneLogin(cb) {
  phoneLogin.started = !!(C && C.httpdStart);
  ensurePhoneServer(cb);
}

function stopPhoneServerIfIdle() {
  if (phoneLogin.started || phonePad.wanted || !phoneLogin.code) return;
  phoneLogin.code = '';
  phoneLogin.url = '';
  if (C && C.httpdStop) C.httpdStop();
}

function stopPhoneLogin() {
  if (!phoneLogin.started) return;
  phoneLogin.started = false;
  stopPhoneServerIfIdle();
}

// ---------------------------------------------------------------------------
// Phone as controller: the page at /pad sends its state over a WebSocket and
// it arrives here as 'phonePad' events. It is merged with the real gamepad
// while playing, and drives the menus like one (see ps5-ui.js).
// ---------------------------------------------------------------------------
var phonePad = { wanted: false, paired: false, connected: false, s: [0, 0, 0, 0, 0, 0, 0], tapped: 0, at: 0 };

function onPhonePad(ev) {
  if (typeof ev.connected === 'boolean') {
    phonePad.connected = ev.connected;
    if (ev.connected) phonePad.wanted = phonePad.paired = true; // keep serving so it can reconnect
    phonePad.s = [0, 0, 0, 0, 0, 0, 0];
    phonePad.tapped = 0;
    updatePadChip();
    updatePadScreen();
    return;
  }
  if (!ev.s || ev.s.length !== 7) return;
  phonePad.s = ev.s;
  phonePad.tapped |= ev.s[0]; // a tap shorter than one poll must not get lost
  phonePad.at = Date.now();
}

function readPhonePad() {
  if (!phonePad.connected || Date.now() - phonePad.at > 800) return null;
  var s = phonePad.s;
  var out = { buttons: s[0] | phonePad.tapped, l2: s[1], r2: s[2], lx: s[3], ly: s[4], rx: s[5], ry: s[6] };
  phonePad.tapped = 0;
  return out;
}

// The same state shaped like a standard Gamepad, for the menu navigation.
window.ChiakiPhonePad = function() {
  var p = readPhonePad();
  if (!p) return null;
  var order = [BTN.CROSS, BTN.MOON, BTN.BOX, BTN.PYRAMID, BTN.L1, BTN.R1, 0, 0, BTN.SHARE, BTN.OPTIONS,
    BTN.L3, BTN.R3, BTN.DPAD_UP, BTN.DPAD_DOWN, BTN.DPAD_LEFT, BTN.DPAD_RIGHT, BTN.PS, BTN.TOUCHPAD];
  return {
    connected: true,
    buttons: order.map(function(bit) { var on = !!(p.buttons & bit); return { pressed: on, value: on ? 1 : 0 }; }),
    axes: [p.lx / 32767, p.ly / 32767, p.rx / 32767, p.ry / 32767]
  };
};

function updatePadScreen() {
  var st = document.getElementById('pad-phone-state');
  if (!st) return;
  st.classList.toggle('on', phonePad.connected);
  st.textContent = phonePad.connected ? 'Móvil conectado' : 'Esperando al móvil';
  var off = document.getElementById('btn-pad-disconnect');
  if (off) off.classList.toggle('hidden', !phonePad.connected);
}

function renderPadQr(url, code) {
  var qr = document.getElementById('pad-qr');
  var urlEl = document.getElementById('pad-url');
  if (qr) {
    qr.classList.toggle('hidden', !url);
    if (url) qr.src = window.ChiakiQR.dataUrl(url + '/pad');
  }
  if (urlEl) urlEl.textContent = url ? '(' + url.replace('http://', '') + '/pad)' : '';
  var digits = document.querySelectorAll('#pad-code b');
  for (var i = 0; i < digits.length; i++) digits[i].textContent = (code || '').charAt(i) || '–';
}

function openPadScreen() {
  phonePad.wanted = true;
  show('pad');
  renderPadQr('', '');
  updatePadScreen();
  ensurePhoneServer(renderPadQr);
}

// Settings > Controller: which controller is in use.
function padKind(id) {
  id = String(id || '').toLowerCase();
  if (/0ce6|0df2|dualsense/.test(id)) return 'PS5';
  if (/05c4|09cc|dualshock|ds4/.test(id)) return 'PS4';
  if (/045e|xbox|x-box/.test(id)) return 'Xbox';
  return '';
}
function updatePadSettings() {
  var pads = navigator.getGamepads ? navigator.getGamepads() : [];
  var gp = pickGamepad(pads);
  var name = document.getElementById('pad-set-name');
  var pill = document.getElementById('pad-set-state');
  var hero = document.getElementById('pad-hero');
  if (!name || !pill || !hero) return;
  var text = 'Ningún mando conectado', on = false, tag = '', phone = false;
  if (gp) { text = String(gp.id || '').replace(/\s*\(.*$/, '') || 'Mando'; on = true; tag = padKind(gp.id); }
  else if (phonePad.connected) { text = 'Móvil conectado'; on = true; phone = true; }
  name.textContent = text;
  pill.textContent = on ? 'Conectado' : 'Sin mando';
  pill.classList.toggle('on', on);
  hero.classList.toggle('on', on);
  var bt = document.getElementById('btn-set-bluetooth');
  if (bt) bt.textContent = on ? 'Cambiar mando' : 'Bluetooth';
  hero.classList.toggle('phone', phone);
  document.getElementById('pad-art-pad').classList.toggle('hidden', phone);
  document.getElementById('pad-art-phone').classList.toggle('hidden', !phone);
  document.getElementById('pad-art-tag').textContent = tag;
}
window.addEventListener('gamepadconnected', function() { if (state.screen === 'settings' && settingsPage === 'pad') updatePadSettings(); });
window.addEventListener('gamepaddisconnected', function() { if (state.screen === 'settings' && settingsPage === 'pad') updatePadSettings(); });

// Settings > Controller > Test: shows what the TV receives from the controller.
var PADTEST_BUTTONS = [['✕', 0], ['○', 1], ['□', 2], ['△', 3], ['L1', 4], ['R1', 5], ['L2', 6], ['R2', 7],
  ['Create', 8], ['Options', 9], ['L3', 10], ['R3', 11], ['↑', 12], ['↓', 13], ['←', 14], ['→', 15], ['PS', 16], ['Touchpad', 17]];
var padTest = { raf: 0, built: false, holdFrom: 0, closing: false };
function openPadTest() {
  var box = document.getElementById('padtest-buttons');
  if (!padTest.built && box) {
    PADTEST_BUTTONS.forEach(function(b) {
      var chip = document.createElement('span');
      chip.className = 'padtest-chip';
      chip.id = 'padtest-b' + b[1];
      chip.textContent = b[0];
      box.appendChild(chip);
    });
    padTest.built = true;
  }
  show('padtest');
  padTest.holdFrom = 0;
  padTest.closing = false;
  function frame() {
    if (state.screen !== 'padtest') { padTest.raf = 0; return; }
    var pads = navigator.getGamepads ? navigator.getGamepads() : [];
    var gp = pickGamepad(pads);
    var none = document.getElementById('padtest-none');
    if (none) none.classList.toggle('hidden', !!gp);
    var i;
    for (i = 0; i < PADTEST_BUTTONS.length; i++) {
      var idx = PADTEST_BUTTONS[i][1], chip = document.getElementById('padtest-b' + idx);
      if (chip) chip.classList.toggle('on', !!(gp && gp.buttons[idx] && gp.buttons[idx].pressed));
    }
    function stick(id, x, y) {
      var dot = document.getElementById(id);
      if (dot) dot.style.transform = 'translate(' + Math.round((x || 0) * 46) + 'px,' + Math.round((y || 0) * 46) + 'px)';
    }
    stick('padtest-ls', gp && gp.axes[0], gp && gp.axes[1]);
    stick('padtest-rs', gp && gp.axes[2], gp && gp.axes[3]);
    var l2 = document.getElementById('padtest-l2'), r2 = document.getElementById('padtest-r2');
    if (l2) l2.style.width = Math.round(((gp && gp.buttons[6] && gp.buttons[6].value) || 0) * 100) + '%';
    if (r2) r2.style.width = Math.round(((gp && gp.buttons[7] && gp.buttons[7].value) || 0) * 100) + '%';
    // Hold ○ for a second to leave (the pad cannot navigate while testing).
    var circle = !!(gp && gp.buttons[1] && gp.buttons[1].pressed);
    if (padTest.closing) {
      // Leave only after ○ is released, or the menus would take that press as "back".
      if (!circle) { padTest.closing = false; closePadTest(); return; }
    } else if (circle) {
      if (!padTest.holdFrom) padTest.holdFrom = Date.now();
      else if (Date.now() - padTest.holdFrom > 1100) padTest.closing = true;
    } else padTest.holdFrom = 0;
    padTest.raf = requestAnimationFrame(frame);
  }
  if (padTest.raf) cancelAnimationFrame(padTest.raf);
  padTest.raf = requestAnimationFrame(frame);
}
function closePadTest() {
  if (padTest.raf) cancelAnimationFrame(padTest.raf);
  padTest.raf = 0;
  show('settings');
  showSettingsPage('pad', false);
  focusById('btn-set-padtest');
}

function disconnectPhonePad() {
  phonePad.wanted = phonePad.paired = false;
  phonePad.connected = false;
  phoneLogin.code = '';
  if (C && C.httpdStop) C.httpdStop();
  updatePadChip();
  show('consoles');
}

function onPhoneRedirect(url) {
  if (!phoneLogin.started) return;
  var redirectEl = document.getElementById('setting-psn-redirect');
  if (redirectEl) redirectEl.value = url || '';
  setSettingsStatus('Recibida la dirección desde el móvil…', '');
  savePsnLogin();
}

function reportPhoneResult(ok, msg) {
  if (!phoneLogin.started) return;
  phoneLogin.seq++;
  phoneLogin.result = { ok: !!ok, msg: msg || '' };
  pushPhoneInfo();
}

function onPhoneServerState(ev) {
  if (ev && ev.listening === false && ev.error && ev.error !== 'stopped' && phoneLogin.started) {
    phoneLogin.started = false;
    renderPsnLoginHelper('');
  }
}

function renderPsnLoginHelper(phoneUrl, code) {
  var qr = document.getElementById('psn-login-qr');
  var tip = document.getElementById('psn-login-tip');
  var steps = document.getElementById('psn-phone-steps');
  var sonyUrl = window.ChiakiPSN.loginUrl();
  var target = phoneUrl || sonyUrl;
  if (qr)
    qr.src = window.ChiakiQR.dataUrl(target);
  if (steps) steps.classList.toggle('hidden', !phoneUrl);
  if (tip) {
    tip.classList.toggle('hidden', !!phoneUrl);
    tip.textContent = 'Escanea el QR con otro dispositivo. El teclado de SmartThings facilita copiar y pegar la URL de redirección.';
  }
  if (phoneUrl) {
    var urlEl = document.getElementById('psn-phone-url');
    if (urlEl) urlEl.textContent = '(' + phoneUrl.replace('http://', '') + ')';
    var digits = document.querySelectorAll('#psn-code b');
    for (var i = 0; i < digits.length; i++) digits[i].textContent = (code || '').charAt(i) || '–';
  }
}

function openPsnLogin() {
  if (!window.ChiakiPSN || !window.ChiakiPSN.loginUrl) {
    setSettingsStatus('PSN login is not available in this build.', 'err');
    return;
  }
  var url = window.ChiakiPSN.loginUrl();
  var urlEl = document.getElementById('psn-login-url');
  var helper = document.getElementById('psn-login-helper');
  if (urlEl)
    urlEl.value = url;
  renderPsnLoginHelper('');
  startPhoneLogin(function(phoneUrl, code) {
    if (phoneUrl) renderPsnLoginHelper(phoneUrl, code);
  });
  hidePsnLoginLink();
  setSettingsStatus('', '');
}

function hidePsnLoginLink() {
  var urlEl = document.getElementById('psn-login-url');
  var button = document.getElementById('btn-psn-show-link');
  if (urlEl) urlEl.classList.add('hidden');
  if (button) button.textContent = 'Ver enlace de Sony';
}

function togglePsnLoginLink() {
  var urlEl = document.getElementById('psn-login-url');
  var button = document.getElementById('btn-psn-show-link');
  if (!urlEl || !button) return;
  var show = urlEl.classList.contains('hidden');
  urlEl.classList.toggle('hidden', !show);
  button.textContent = show ? 'Ocultar enlace de Sony' : 'Ver enlace de Sony';
  if (show) urlEl.focus();
}

function savePsnLogin() {
  var redirectEl = document.getElementById('setting-psn-redirect');
  var redirect = redirectEl ? redirectEl.value.trim() : '';
  if (!window.ChiakiPSN || !window.ChiakiPSN.exchangeRedirect) {
    setSettingsStatus('PSN login is not available in this build.', 'err');
    return;
  }
  setSettingsStatus('Saving PSN login...', '');
  window.ChiakiPSN.exchangeRedirect(redirect).then(function(result) {
    if (redirectEl) redirectEl.value = '';
    populatePsnProfileSelect();
    if (result && result.accountIdB64)
      localStorage.setItem(LOCAL_PAIRING_ACCOUNT_KEY, result.accountIdB64);
    schedulePersistentBackup();
    updatePsnStatusChip();
    startNatProbe(true);
    setSettingsStatus('PSN login saved: ' + currentPsnRemoteLabel(), 'ok');
    reportPhoneResult(true, '');
  }).catch(function(err) {
    setSettingsStatus(err && err.message ? err.message : 'PSN login failed.', 'err');
    reportPhoneResult(false, err && err.message ? err.message : 'PSN login failed.');
  });
}

function clearPsnLogin() {
  if (window.ChiakiPSN && window.ChiakiPSN.clearTokens)
    window.ChiakiPSN.clearTokens();
  populatePsnProfileSelect();
  hidePsnLoginLink();
  var redirectEl = document.getElementById('setting-psn-redirect');
  if (redirectEl) redirectEl.value = '';
  var tokenEl = document.getElementById('setting-psn-token');
  if (tokenEl) tokenEl.value = '';
  stopPhoneLogin();
  updatePsnStatusChip();
  resetNatProbe();
  schedulePersistentBackup();
  setSettingsStatus(hasPsnRemoteLogin()
    ? ('Active PSN login: ' + currentPsnRemoteLabel())
    : 'PSN login cleared.', 'ok');
}

function saveSettings() {
  var settings = {
    resolution: parseInt(document.getElementById('setting-resolution').value, 10),
    fps: parseInt(document.getElementById('setting-fps').value, 10),
    bitrateLocal: parseInt(document.getElementById('setting-bitrate-local').value, 10) || 0,
    bitrateRemote: parseInt(document.getElementById('setting-bitrate-remote').value, 10) || 0,
    codec: document.getElementById('setting-codec').value
  };
  saveStreamSettings(settings, settingsTarget);
  var tokenEl = document.getElementById('setting-psn-token');
  if (PSN_RAW_TOKEN_FIELD_ENABLED && tokenEl && window.ChiakiPSN) {
    var tok = tokenEl.value.trim();
    if (tok) window.ChiakiPSN.saveToken(tok);
  }
  var status = document.getElementById('settings-status');
  status.textContent = 'Guardado.';
  status.className = 'status ok';
  setTimeout(function() { show('consoles'); renderConsoleList(); }, 500);
}

function redactDebugText(text) {
  return String(text == null ? '' : text)
    .replace(/\b(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\b/g, '$1.x')
    .replace(/\b[A-Za-z0-9+/]{28,}={0,2}\b/g, '<redacted-token>');
}

function simpleObjectSummary(obj) {
  if (!obj) return 'unavailable';
  var out = {};
  var keys = [];
  try { keys = Object.keys(obj); } catch (e) {}
  [
    'model', 'manufacturer', 'buildVersion', 'name', 'version',
    'resolutionWidth', 'resolutionHeight', 'dotsPerInchWidth', 'dotsPerInchHeight',
    'physicalWidth', 'physicalHeight', 'networkType', 'ipAddress', 'ipv6Address',
    'macAddress', 'ssid', 'status', 'cable'
  ].forEach(function(k) {
    if (keys.indexOf(k) < 0) keys.push(k);
  });
  keys.forEach(function(k) {
    var v;
    try { v = obj[k]; } catch (e) { return; }
    if (v == null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      out[k] = v;
  });
  try { return redactDebugText(JSON.stringify(out)); }
  catch (e) { return 'unavailable'; }
}

function storageSummary() {
  var consoles = loadConsoles();
  var paired = 0, ps5 = 0, ps4 = 0;
  consoles.forEach(function(c) {
    if (c.registKeyB64 && c.rpKeyB64) paired++;
    if (c.ps5) ps5++; else ps4++;
  });
  var keys = [];
  try {
    for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
  } catch (e) {}
  keys.sort();
  var psnProfiles = 0;
  try {
    psnProfiles = window.ChiakiPSN && window.ChiakiPSN.getProfiles
      ? window.ChiakiPSN.getProfiles().length : 0;
  } catch (e) {}
  return [
    'savedConsoles=' + consoles.length,
    'paired=' + paired,
    'ps5=' + ps5,
    'ps4=' + ps4,
    'psnProfiles=' + psnProfiles,
    'localStorageKeys=' + keys.join(',')
  ].join(' ');
}

function appendSystemInfo(reportLines, render, done) {
  function complete() {
    if (done && !complete.done) {
      complete.done = true;
      done();
    }
  }

  if (!(window.tizen && tizen.systeminfo)) {
    reportLines.push('tizen.systeminfo: unavailable');
    render();
    complete();
    return;
  }

  var caps = [
    'http://tizen.org/system/model_name',
    'http://tizen.org/system/manufacturer',
    'http://tizen.org/system/platform.name',
    'http://tizen.org/system/platform.version',
    'http://tizen.org/system/build.string',
    'http://tizen.org/feature/platform.version',
    'http://tizen.org/feature/network.wifi',
    'http://tizen.org/feature/network.ethernet'
  ];
  caps.forEach(function(key) {
    try {
      var val = tizen.systeminfo.getCapability(key);
      if (val != null) reportLines.push('capability ' + key + '=' + redactDebugText(val));
    } catch (e) {}
  });
  try {
    if (window.ChiakiMetrics) window.ChiakiMetrics.save();
    var lm = window.ChiakiMetrics && window.ChiakiMetrics.last();
    if (lm) reportLines.push('lastSessionMetrics=' + JSON.stringify(lm));
    try { var mf = localStorage.getItem('wasmMemFallback'); if (mf) reportLines.push('wasmMemFallback=' + mf); } catch (e) {}
    var hist = window.ChiakiMetrics && window.ChiakiMetrics.history();
    if (hist && hist.length) hist.forEach(function(h, i) {
      reportLines.push('partida' + (i + 1) + '=' + (h.startedAt || h.when) + ' ' + h.seconds + 's' +
        ' recibe ' + h.recv.avg + ' presenta ' + h.shown.avg + ' fps' +
        ' descartados ' + h.droppedTotal + ' seg<55fps ' + h.secondsBelow55 +
        (h.gapMaxMs != null ? (' hueco_max ' + h.gapMaxMs + 'ms p95 ' + h.gapP95Ms + 'ms seg>50ms ' + h.secondsGap50 +
          ' perdidos ' + h.framesLost + ' recuperados ' + h.framesRecovered + ' reenvios ' + h.resends +
          ' fec ' + h.fecFailures + ' keyframes ' + h.keyframeRequests) : '') +
        (h.avStartMs != null ? (' av_arranque ' + h.avStartMs + 'ms deriva_av ' + h.skewFirstMs + '->' + h.skewLastMs +
          'ms max ' + h.skewMaxAbsMs + 'ms audio_vs_real ' + h.audioWallLastMs + 'ms') : '') +
        (h.audioGaps40 != null ? (' audio_hueco_max ' + h.audioGapMaxMs + 'ms huecos>40ms ' + h.audioGaps40 + ' audio_reconstruido ' + h.audioPlc + ' audio_rechazos ' + h.audioAppendFails) : ''));
    });
  } catch (e) {}
  render();

  var pending = 0;
  ['BUILD', 'DISPLAY', 'NETWORK', 'WIFI_NETWORK', 'ETHERNET_NETWORK'].forEach(function(prop) {
    try {
      pending++;
      tizen.systeminfo.getPropertyValue(prop, function(info) {
        reportLines.push('systeminfo ' + prop + '=' + simpleObjectSummary(info));
        render();
        if (--pending === 0) complete();
      }, function(err) {
        reportLines.push('systeminfo ' + prop + '=unavailable' +
          (err && err.name ? ' (' + err.name + ')' : ''));
        render();
        if (--pending === 0) complete();
      });
    } catch (e) {
      reportLines.push('systeminfo ' + prop + '=unavailable');
      render();
      pending--;
    }
  });
  if (pending > 0)
    setTimeout(complete, 1200);
  else
    complete();
}

function sendDebugReportText(report, status) {
  // The report is only shown on screen; nothing is sent anywhere.
  status.textContent = 'Informe generado. No se envía a ningún sitio.';
  status.className = 'status ok';
}

function showDebugReport() {
  var reportEl = document.getElementById('debug-report');
  var status = document.getElementById('settings-status');
  var settings = loadStreamSettings();
  var backup = window.ChiakiTizenBackup && window.ChiakiTizenBackup.status
    ? window.ChiakiTizenBackup.status() : { status: 'unavailable' };
  var lines = [
    'Chiaki for Samsung TV debug report',
    'generated=' + new Date().toISOString(),
    'location=' + redactDebugText(location.href),
    'userAgent=' + redactDebugText(navigator.userAgent || ''),
    'screen=' + screen.width + 'x' + screen.height +
      ' devicePixelRatio=' + (window.devicePixelRatio || 1),
    'moduleReady=' + state.moduleReady + ' moduleFailed=' + state.moduleFailed +
      ' screen=' + state.screen + ' streaming=' + state.streaming,
    'ui performanceMode=' + document.body.classList.contains('perf-ui') +
      ' tvModelYear=' + (state.tvModelYear || 'unknown'),
    'settings resolutionPreset=' + settings.resolution + ' fps=' + settings.fps +
      ' bitrateLocal=' + settings.bitrateLocal +
      ' bitrateRemote=' + settings.bitrateRemote +
      ' codec=' + settings.codec,
    'storage ' + storageSummary(),
    'persistentBackup status=' + backup.status +
      ' restored=' + !!backup.restored +
      ' path=' + redactDebugText(backup.path || '') +
      (backup.error ? (' error=' + redactDebugText(backup.error)) : '')
  ];

  try {
    if (window.tizen && tizen.application) {
      var app = tizen.application.getCurrentApplication();
      if (app && app.appInfo)
        lines.push('appInfo=' + simpleObjectSummary(app.appInfo));
    }
  } catch (e) {}

  lines.push('diagnosticsTail:');
  if (window.__ctDiagnostics && window.__ctDiagnostics.length) {
    window.__ctDiagnostics.slice(-80).forEach(function(line) {
      lines.push(redactDebugText(line));
    });
  } else {
    lines.push('(none)');
  }

  function render() {
    reportEl.value = lines.join('\n');
  }

  reportEl.classList.remove('hidden');
  status.textContent = 'Collecting debug report...';
  status.className = 'status';
  render();
  appendSystemInfo(lines, render, function() {
    render();
    sendDebugReportText(reportEl.value, status);
  });
  reportEl.focus();
}

function resetSavedData() {
  var status = document.getElementById('settings-status');
  var now = Date.now();
  if (now > resetDataArmedUntil) {
    resetDataArmedUntil = now + 6000;
    status.textContent = 'Pulsa otra vez para borrar consolas, vinculaciones, sesión de PSN y ajustes.';
    status.className = 'status err';
    return;
  }

  try {
    localStorage.clear();
    // Prevent a bundled personal prefill.json from immediately rehydrating
    // data after an intentional privacy reset.
    localStorage.setItem('prefillApplied', '1');
  } catch (e) {}
  deletePersistentBackup();
  resetDataArmedUntil = 0;
  resetNatProbe();
  state.discovered = {};
  state.currentHost = null;
  state.lastStats = null;
  state.consoleListSignature = '';
  document.getElementById('setting-resolution').value = '3';
  document.getElementById('setting-fps').value = '30';
  document.getElementById('setting-hdr').value = '0';
  document.getElementById('setting-bitrate-local').value = '0';
  document.getElementById('setting-bitrate-remote').value = '0';
  document.getElementById('setting-codec').value = 'h265';
  populatePsnProfileSelect();
  syncAllTvSelects();
  document.getElementById('setting-psn-token').value = '';
  document.getElementById('debug-report').classList.add('hidden');
  if (window.ChiakiPSN && window.ChiakiPSN.loadToken)
    window.ChiakiPSN.loadToken();
  renderConsoleList();
  restartDiscovery();
  status.textContent = 'Datos borrados.';
  status.className = 'status ok';
}

// ---------------------------------------------------------------------------
// Streaming
// ---------------------------------------------------------------------------
function startStream(saved, isRetry) {
  if (!state.moduleReady) return;
  // Right after "Salir y poner en reposo" the pad button that chose it is still
  // down and would pick the console in the list: ignore it.
  if (!isRetry && Date.now() < (state.noStartUntil || 0)) return;
  if (!isRetry) { state.retryCount = 0; state.retryCap = 0; }
  state.lastEntry = saved;
  state.streamStartedAt = Date.now();
  state.lowFpsTicks = 0;
  state.lossTicks = 0;
  state.unstableWarned = false;

  if (!saved || !saved.registKeyB64 || !saved.rpKeyB64) {
    openRegist(saved && saved.host, saved && saved.ps5);
    return;
  }
  var host = saved.host, ps5 = !!saved.ps5;
  clearQuitTimer();
  show('stream');
  var video = document.getElementById('stream-video');
  video.muted = false;
  video.volume = 1.0;
  var overlay = document.getElementById('stream-overlay');
  overlay.classList.remove('hidden', 'error');
  document.getElementById('stream-status').textContent = 'Conectando\u2026';

  state.currentHost = host;
  try { localStorage.setItem('lastConsoleHost', host); schedulePersistentBackup(); } catch (e) {}
  state.currentIsPs5 = ps5;
  state.currentIsRemote = false;
  resetHud();
  var streamSettings = loadStreamSettings();
  // sessionStart dispatches asynchronously to the wasm worker (sockets can't
  // run on this thread — see CT_DISPATCH_TO_WORKER in bridge.cc), so its
  // return value is just "queued". Start failures arrive as a "quit" event
  // -> onStreamQuit, same path as any runtime disconnect.
  // HDR is PS5-only HEVC Main10; the bridge already ignores it for PS4, but
  // gate here too so a PS4 stream never even requests it.
  var videoProfile = streamVideoProfileFor(ps5, false);
  // Auto quality (opt-in): may lower the resolution or bitrate for this session.
  if (window.ChiakiAutoQuality) {
    try { window.ChiakiAutoQuality.apply(host, ps5, streamSettings, videoProfile, !!isRetry); } catch (e) {}
  }
  if (state.retryCap && (!videoProfile.bitrate || videoProfile.bitrate > state.retryCap))
    videoProfile.bitrate = state.retryCap;
  state.currentVideoProfile = videoProfile;
  var hdr = (ps5 && videoProfile.codec === CODEC_H265_HDR) ? 1 : 0;
  usePhoneKeyboard();
  useVideoMode();
  try {
    C.sessionStart(host, ps5 ? 1 : 0, saved.registKeyB64, saved.rpKeyB64,
      streamSettings.resolution, streamSettings.fps, hdr,
      videoProfile.bitrate, videoProfile.codec);
  } catch (e) {
    // Older wasm without the hdr parameter: retry the 6-arg signature. HDR is
    // simply unavailable until the module is rebuilt from the current bridge.cc.
    C.sessionStartNoHdr(host, ps5 ? 1 : 0, saved.registKeyB64, saved.rpKeyB64,
      streamSettings.resolution, streamSettings.fps);
  }
  state.streaming = true;
  startGamepadLoop();
}

// sleep: also put the console in rest mode before leaving.
function stopStream(sleep) {
  if (!state.streaming) {
    if (clearQuitTimer()) { show('consoles'); renderConsoleList(); }
    return;
  }
  if (window.ChiakiAutoQuality) window.ChiakiAutoQuality.finish(false, 'closed');
  state.streaming = false;
  state.currentHost = null;
  state.currentIsPs5 = false;
  state.currentIsRemote = false;
  state.currentVideoProfile = null;
  stopGamepadLoop();
  closeHud();
  resetPadLights();
  stopMicCapture();
  if (sleep === true) {
    state.noStartUntil = Date.now() + 3000;
    state.quietUntil = Date.now() + 10000;
    C.sessionSleep();
  } else C.sessionStop();
  show('consoles');
  renderConsoleList();
}

// Tizen 9 and newer can show a black or frozen picture with the lowest-latency
// player: the compatible mode asks for the ordinary low-latency one. 'auto' (the
// default) uses it on those TVs only. Read at each connection.
function useVideoMode() {
  var choice = null;
  try { choice = localStorage.getItem('videoCompat'); } catch (e) {}
  var tizenVersion = /Tizen (\d+)/.exec(navigator.userAgent || '');
  var compat = choice === '1' ||
    (choice !== '0' && !!tizenVersion && parseInt(tizenVersion[1], 10) >= 9);
  if (C && C.playbackMode) C.playbackMode(compat ? 1 : 0);
}

// The console only hands us its text fields when a phone is paired: otherwise
// it keeps its own on-screen keyboard.
function usePhoneKeyboard() {
  if (C && C.phoneKeyboard) C.phoneKeyboard(phonePad.paired ? 1 : 0);
}

var keyboardToast = 0;
function onConsoleKeyboard(open) {
  clearTimeout(keyboardToast);
  showToast(!open ? '' : phonePad.connected ? 'Escribe en el móvil' : 'Abre el mando en el móvil para escribir');
  if (open) keyboardToast = setTimeout(function() { showToast(''); }, 6000);
}

function onStreamConnected() {
  document.getElementById('stream-overlay').classList.add('hidden');
  showStreamTip();
  // After 60 s of stability, automatic retries become available again
  // (before, they were used up for the whole session).
  if (state.retryResetTimer) clearTimeout(state.retryResetTimer);
  state.retryResetTimer = setTimeout(function() {
    state.retryResetTimer = null;
    if (state.streaming) state.retryCount = 0;
  }, 60000);
}

var quitTimer = null;

// Returns true if a disconnection notice was on screen.
function clearQuitTimer() {
  if (!quitTimer) return false;
  clearTimeout(quitTimer);
  quitTimer = null;
  return true;
}

function quitHelp(reason) {
  var r = String(reason || '').toLowerCase();
  if (r.indexOf('bad state') >= 0)
    return 'Quedaba abierta una sesión anterior. Ya se ha cerrado: vuelve a conectar.';
  if (r.indexOf('already in use') >= 0)
    return 'La consola ya tiene otra sesión de uso a distancia. Ciérrala o reinicia la PS5.';
  if (r.indexOf('crash') >= 0)
    return 'El uso a distancia de la consola ha fallado. Reinicia la PS5.';
  if (r.indexOf('remote has disconnected') >= 0 || r.indexOf('remote disconnected') >= 0)
    return 'La consola ha cerrado la sesión. Si has entrado con el mando, usa una cuenta distinta a la de la tele.';
  if (/regist|auth|invalid key|wrong pin|incorrect pin/.test(r))
    return 'La vinculaci\u00f3n ya no vale. Vuelve a a\u00f1adir la consola con el c\u00f3digo de 8 cifras.';
  if (/timeout|timed out|no response/.test(r))
    return 'La consola no responde. Si est\u00e1 en reposo usa Despertar consola; si no, comprueba la red.';
  if (/unreachable|no route|network|host/.test(r))
    return 'La tele no llega a la consola. Comprueba que est\u00e1n en la misma red (mejor con cable).';
  if (/version|unsupported|incompatible/.test(r))
    return 'La versi\u00f3n de la consola no es compatible. Actualiza el software de la PlayStation.';
  if (/decod|codec|video/.test(r))
    return 'La tele no pudo mostrar el v\u00eddeo. Prueba Equilibrado o R\u00e1pido en Ajustes.';
  if (r.indexOf('refused') >= 0 || r.indexOf('connect') >= 0 || r.indexOf('session request') >= 0)
    return 'No se pudo conectar. Comprueba que la PS5 está encendida y con el uso a distancia activado.';
  return 'Vuelve a conectar. Si se repite, cierra la app y reinicia la PS5.';
}

function monitorStreamHealth(ev) {
  if (!state.streaming || !ev || !ev.fps) return;
  var target = loadStreamSettings().fps;
  var age = Date.now() - (state.streamStartedAt || 0);
  if (age > 30000) { state.retryCount = 0; state.retryCap = 0; }
  if (age < 8000) return;
  var losing = ev.lost >= 3;
  var bad = losing || ev.fps < target * 0.8;
  state.lowFpsTicks = bad ? (state.lowFpsTicks || 0) + 1 : Math.max(0, (state.lowFpsTicks || 0) - 1);
  state.lossTicks = !state.lowFpsTicks ? 0 : (state.lossTicks || 0) + (losing ? 1 : 0);
  if (state.lowFpsTicks >= 6 && !state.unstableWarned) {
    state.unstableWarned = true;
    showStreamWarn(state.lossTicks >= 3);
  }
}

// "Weak connection" notice, in the same pill as the shortcut tip. It says what
// is happening and what to try: a lower preset, or the cable if already low.
function showStreamWarn(losing) {
  var box = document.getElementById('stream-warn');
  if (!box) return;
  var pill = box.firstElementChild;
  pill.textContent = '';
  function add(tag, text) {
    var e = document.createElement(tag);
    e.textContent = text;
    pill.appendChild(e);
    pill.appendChild(document.createTextNode(' '));
    return e;
  }
  add('b', '!').className = 'warn-mark';
  var s = loadStreamSettings();
  var lower = s.resolution !== 4 ? '' : (s.bitrateLocal >= 35000 ? 'Equilibrado' : 'R\u00e1pido');
  if (losing || !lower) {
    add('span', losing ? 'Conexi\u00f3n d\u00e9bil: se pierden datos. Prueba con cable o acerca el router.'
      : 'Conexi\u00f3n d\u00e9bil: la imagen va a tirones. Prueba con cable o acerca el router.');
  } else {
    add('span', 'Conexi\u00f3n d\u00e9bil: la imagen va a tirones. Baja a');
    add('b', lower);
    add('span', 'en Ajustes.');
  }
  hideStreamTip();
  box.classList.add('show');
  state.warnTimer = setTimeout(function() { box.classList.remove('show'); }, 9000);
}

var RETRY_CAPS = [15000, 8000, 6000, 4000];
// Settings > General > Reconnect if it drops: on (4 attempts, default) or off (0).
function retryLimit() {
  var raw = null;
  try { raw = localStorage.getItem('retryMax'); } catch (e) {}
  return raw === '0' ? 0 : RETRY_CAPS.length;
}
function shouldAutoRetry(ev) {
  return ev && ev.isError && state.lastEntry && state.retryCount < retryLimit() &&
    /unexpected|disconnect|timeout|timed out|expired|lost/i.test(String(ev.reason || '')) &&
    !/regist|auth|key|pin|in use|refused/i.test(String(ev.reason || ''));
}

function onStreamQuit(ev) {
  // Closed by the user: stopStream has already cleaned everything up.
  if (!state.streaming) return;
  // The console closes the session itself when it goes to rest: not an error.
  if (Date.now() < (state.quietUntil || 0) && /shut down|closed|disconnect/i.test(String(ev.reason || ''))) {
    stopStream();
    return;
  }
  var retry = shouldAutoRetry(ev);
  if (window.ChiakiAutoQuality)
    window.ChiakiAutoQuality.finish(!!(ev && ev.isError), String((ev && ev.reason) || '').slice(0, 60));
  if (C) C.sessionStop();
  state.streaming = false;
  state.currentHost = null;
  state.currentIsPs5 = false;
  state.currentIsRemote = false;
  state.currentVideoProfile = null;
  stopGamepadLoop();
  closeHud();
  resetPadLights();
  stopMicCapture();
  var overlay = document.getElementById('stream-overlay');
  overlay.classList.remove('hidden');
  if (retry) {
    var entry = state.lastEntry;
    state.retryCap = RETRY_CAPS[state.retryCount];
    state.retryCount++;
    overlay.classList.remove('error');
    document.getElementById('stream-status').textContent =
      'Se cortó la conexión. Reconectando con menos carga (' + state.retryCount + '/' + retryLimit() + ')\u2026';
    clearQuitTimer();
    quitTimer = setTimeout(function() {
      quitTimer = null;
      if (state.screen === 'stream') startStream(entry, true);
    }, 2000);
    return;
  }
  overlay.classList.add('error');
  var st = document.getElementById('stream-status');
  st.textContent = 'Desconectado. ' + quitHelp(ev.reason);
  var why = document.createElement('small');
  why.className = 'quit-code';
  why.textContent = ev.reason || 'unknown';
  st.appendChild(why);
  clearQuitTimer();
  quitTimer = setTimeout(function() {
    quitTimer = null;
    show('consoles');
    renderConsoleList();
  }, 8000);
}

// Gamepad keypad for the console PIN: D-pad moves, cross presses, circle deletes.
var pinFocus = 0;
function pinButtons() {
  return Array.prototype.slice.call(document.querySelectorAll('#pin-pad button'));
}
function pinApplyFocus() {
  pinButtons().forEach(function(b, i) { b.classList.toggle('hud-nav-focus', i === pinFocus); });
}
function pinPress(btn) {
  var input = document.getElementById('login-pin');
  var key = btn.getAttribute('data-pin');
  if (key === 'del') input.value = input.value.slice(0, -1);
  else if (key !== null && input.value.length < 4) input.value += key;
  else if (btn.id === 'btn-login-pin') { btn.click(); return; }
  if (/^\d{4}$/.test(input.value)) pinFocus = 11;   // the Enviar button
  pinApplyFocus();
}
function createPinPad() {
  var previous = 0, waitRelease = false;
  return function(buttons) {
    var open = !document.getElementById('login-pin-dialog').classList.contains('hidden');
    var fresh = buttons & ~previous;
    previous = buttons;
    if (!open) {
      if (waitRelease && buttons) return true;   // the press that sent the PIN must not reach the game
      waitRelease = false;
      return false;
    }
    if (!waitRelease) { waitRelease = true; pinFocus = 0; pinApplyFocus(); }
    var col = pinFocus % 3, row = Math.floor(pinFocus / 3);
    if (fresh & BTN.DPAD_LEFT) col = (col + 2) % 3;
    if (fresh & BTN.DPAD_RIGHT) col = (col + 1) % 3;
    if (fresh & BTN.DPAD_UP) row = (row + 3) % 4;
    if (fresh & BTN.DPAD_DOWN) row = (row + 1) % 4;
    if (fresh & (BTN.DPAD_LEFT | BTN.DPAD_RIGHT | BTN.DPAD_UP | BTN.DPAD_DOWN)) { pinFocus = row * 3 + col; pinApplyFocus(); }
    if (fresh & BTN.CROSS) pinPress(pinButtons()[pinFocus]);
    if (fresh & BTN.MOON) pinPress(pinButtons()[9]);
    return true;
  };
}

function onLoginPinRequest(ev) {
  var dlg = document.getElementById('login-pin-dialog');
  var wasOpen = !dlg.classList.contains('hidden');
  dlg.classList.remove('hidden');
  dlg.querySelector('h3').textContent = 'PIN de acceso de la consola';
  var input = document.getElementById('login-pin');
  // The console can ask again while the dialog is still open: keep what was typed
  // (and the focus) unless the PIN was wrong.
  var again = wasOpen && !ev.incorrect;
  if (!again) {
    input.value = '';
    input.focus();
  }
  if (ev.incorrect)
    dlg.querySelector('h3').textContent = 'PIN incorrecto: prueba otra vez';
  try { window.__ctDiagnostics.push('[pin] request incorrect=' + !!ev.incorrect + ' again=' + again); } catch (e) {}
}

// ---------------------------------------------------------------------------
// Stream HUD (yellow / "C" remote key): live stats + on-screen PS button
// ---------------------------------------------------------------------------
var RES_LABEL = { 3: '720p', 4: '1080p' };

function codecLabel(codec) {
  if (codec === CODEC_H265_HDR) return 'HDR10';
  if (codec === CODEC_H265) return 'H.265 HEVC';
  return 'H.264';
}

var RUMBLE_ORDER = ['off', 'soft', 'normal', 'strong'];
var RUMBLE_NAMES = { off: 'Apagada', soft: 'Suave', normal: 'Normal', strong: 'Fuerte' };
function currentRumbleKey() {
  var k = 'soft';
  try { k = localStorage.getItem('hapticsLevel') || 'soft'; } catch (e) {}
  return RUMBLE_NAMES[k] ? k : 'soft';
}
function updateRumbleButton() {
  var b = document.getElementById('hud-rumble');
  if (b) b.textContent = 'Vibración: ' + RUMBLE_NAMES[currentRumbleKey()];
}
function cycleRumbleLevel() {
  var i = RUMBLE_ORDER.indexOf(currentRumbleKey());
  var next = RUMBLE_ORDER[(i + 1) % RUMBLE_ORDER.length];
  try { localStorage.setItem('hapticsLevel', next); schedulePersistentBackup(); } catch (e) {}
  updateRumbleButton();
}

function openHud() {
  hideStreamTip();
  state.hudOpen = true;
  updateRumbleButton();
  updateMicButton();
  document.getElementById('stream-hud').classList.remove('hidden');
  state.hudFocusIndex = 0;
  populateHud();
  hudApplyFocus();
}
function closeHud() {
  state.hudOpen = false;
  document.getElementById('stream-hud').classList.add('hidden');
}
function resetHud() {
  hideStreamTip();
  state.lastStats = null;
  closeHud();
}
function hudNavEls() {
  return Array.prototype.slice.call(
    document.querySelectorAll('#stream-hud [data-hud-nav]'));
}
function hudApplyFocus() {
  var els = hudNavEls();
  els.forEach(function(el, i) {
    el.classList.toggle('hud-nav-focus', i === (state.hudFocusIndex || 0));
  });
}
function hudMoveFocus(delta) {
  var els = hudNavEls();
  if (!els.length) return;
  state.hudFocusIndex = Math.min(els.length - 1,
    Math.max(0, (state.hudFocusIndex || 0) + delta));
  hudApplyFocus();
}
function hudActivate() {
  var el = hudNavEls()[state.hudFocusIndex || 0];
  if (!el) return;
  if (el.id === 'hud-home') pulsePs();
  else if (el.id === 'hud-close') closeHud();
  else if (el.id === 'hud-rumble') cycleRumbleLevel();
  else if (el.id === 'hud-mic') micHudActivate();
  else if (el.id === 'hud-reconnect') {
    var again = state.lastEntry;
    stopStream();
    if (again) setTimeout(function() { startStream(again); }, 800);
  }
  else if (el.id === 'hud-exit') stopStream();
  else if (el.id === 'hud-sleep') stopStream(true);
}
// Send a brief PS-button press to the console (works around the physical
// PS/Guide button being swallowed by the TV when the pad is paired to the TV).
function pulsePs() {
  state.remoteButtons |= BTN.PS;
  setTimeout(function() { state.remoteButtons &= ~BTN.PS; }, 200);
}
// Settings > General > On-screen stats: one discreet line while playing.
function updateStatsOverlay(ev) {
  var el = document.getElementById('stream-stats');
  if (!el) return;
  var on = false;
  try { on = localStorage.getItem('showStats') === '1'; } catch (e) {}
  if (!on || !state.streaming || state.hudOpen || !ev || !ev.fps) { el.classList.remove('show'); return; }
  var parts = [];
  if (ev.height) parts.push(ev.height + 'p');
  parts.push(ev.fps + ' fps');
  if (typeof ev.kbps === 'number') parts.push((ev.kbps / 1000).toFixed(1) + ' Mbps');
  el.textContent = parts.join(' · ');
  el.classList.add('show');
}

function populateHud() {
  var s = loadStreamSettings();
  var st = state.lastStats;
  document.getElementById('hud-res').textContent =
    (st && st.width) ? (st.width + '×' + st.height)
                     : (RES_LABEL[s.resolution] || ('preset ' + s.resolution));
  document.getElementById('hud-fps').textContent =
    ((st && st.fps) ? st.fps : s.fps) + ' fps';
  var brEl = document.getElementById('hud-bitrate');
  if (st && typeof st.kbps === 'number')
    brEl.textContent = st.kbps >= 1000 ? (st.kbps / 1000).toFixed(1) + ' Mbps'
                                       : st.kbps + ' kbps';
  else {
    var targetBitrate = state.currentVideoProfile && state.currentVideoProfile.bitrate;
    brEl.textContent = targetBitrate ? ((targetBitrate / 1000) + ' Mbps target') : 'Auto';
  }
  var requestedCodec = state.currentVideoProfile ? state.currentVideoProfile.codec
    : codecValue(s.codec, true);
  document.getElementById('hud-codec').textContent = codecLabel(requestedCodec);
  var hdrEl = document.getElementById('hud-hdr');
  if (st) {
    hdrEl.textContent = st.hdr ? 'Active (HEVC HDR10)' : 'Off';
    hdrEl.className = st.hdr ? 'ok' : 'off';
  } else {
    var requestedHdr = requestedCodec === CODEC_H265_HDR;
    hdrEl.textContent = requestedHdr ? 'Requested' : 'Off';
    hdrEl.className = requestedHdr ? '' : 'off';
  }
  document.getElementById('hud-ip').textContent = state.currentHost || '—';
}

// ---------------------------------------------------------------------------
// Controller input: HTML5 Gamepad API (DualShock/DualSense over Bluetooth)
// with the TV remote as a minimal fallback.
// ---------------------------------------------------------------------------
function setScreenSaver(enabled) {
  try {
    var api = window.webapis && window.webapis.appcommon;
    if (!api) return;
    api.setScreenSaver(enabled
      ? api.AppCommonScreenSaverState.SCREEN_SAVER_ON
      : api.AppCommonScreenSaverState.SCREEN_SAVER_OFF);
  } catch (e) { /* not available on this TV */ }
}

// Gamepad paired with the TV: PS and touchpad do not arrive, so they are emulated.
//   L1 + R1 + Options = PS button     Create + Options = touchpad click
function applyCombos(buttons) {
  var ps = BTN.L1 | BTN.R1 | BTN.OPTIONS;
  var touch = BTN.SHARE | BTN.OPTIONS;
  if ((buttons & ps) === ps) return (buttons & ~ps) | BTN.PS;
  if ((buttons & touch) === touch) return (buttons & ~touch) | BTN.TOUCHPAD;
  return buttons;
}

// Prefer a gamepad with the standard layout over other devices.
// Among connected pads, use the one that was used most recently. Taking the first
// standard pad could pick a stale entry left behind by a Bluetooth reconnect (or a
// second device) and hide the controller actually in use. Tizen can also freeze or
// zero a pad's timestamp while its buttons keep working, so activity is judged by
// the buttons and sticks changing as well as by the timestamp.
var lastPadIndex = -1;
var padActivity = {};   // index -> { id, sig, ts, at }
function padSignature(p) {
  var s = '';
  for (var i = 0; i < p.buttons.length; i++) s += p.buttons[i] && p.buttons[i].pressed ? '1' : '0';
  for (var j = 0; j < p.axes.length; j++) s += ',' + Math.round((p.axes[j] || 0) * 100);
  return s;
}
function padLastActive(p, now) {
  var a = padActivity[p.index];
  var sig = padSignature(p), ts = p.timestamp || 0;
  if (!a || a.id !== p.id) a = padActivity[p.index] = { id: p.id, sig: sig, ts: ts, at: 0 };
  if (a.sig !== sig || a.ts !== ts) { a.sig = sig; a.ts = ts; a.at = now; }
  return a.at;
}
function pickGamepad(pads) {
  var best = null, bestAt = -1, current = null, currentAt = -1, now = Date.now();
  for (var i = 0; i < pads.length; i++) {
    var p = pads[i];
    if (!p) continue;
    var at = padLastActive(p, now);
    if (p.connected === false && at < now - 1000) continue;
    if (p.index === lastPadIndex) { current = p; currentAt = at; }
    if (!best || at > bestAt || (at === bestAt && p.mapping === 'standard' && best.mapping !== 'standard')) {
      best = p; bestAt = at;
    }
  }
  if (current && currentAt >= bestAt) best = current;
  if (best) lastPadIndex = best.index;
  return best;
}
// Choose again after a controller connects or disconnects, or the app gets focus back.
function resetPadChoice() { lastPadIndex = -1; padActivity = {}; }
window.addEventListener('gamepadconnected', resetPadChoice);
window.addEventListener('gamepaddisconnected', resetPadChoice);
window.addEventListener('focus', resetPadChoice);

function updatePadChip() {
  var chip = document.getElementById('pad-chip');
  if (!chip) return;
  var pads = navigator.getGamepads ? navigator.getGamepads() : [];
  chip.classList.toggle('on', !!pickGamepad(pads) || phonePad.connected);
}
// Gamepad battery (the bridge reads it from the gamepad itself and serves it in /state).
var lastBatteryWarn = 0;
function updateBattery(b) {
  var chip = document.getElementById('pad-chip');
  if (!chip || !b || typeof b.pct !== 'number' || b.pct < 0) {
    if (chip) { chip.removeAttribute('data-bat'); chip.classList.remove('low'); }
    return;
  }
  var charging = b.status === 1;
  var low = !charging && b.status !== 2 && b.pct <= 15;
  chip.dataset.bat = b.pct + '%' + (charging ? '\u26A1' : '');
  chip.classList.toggle('low', low);
  var label = 'Batería del mando: ' + b.pct + '%';
  chip.title = label;
  chip.setAttribute('aria-label', label);
  if (low && Date.now() - lastBatteryWarn > 10 * 60 * 1000) {
    lastBatteryWarn = Date.now();
    showToast('Batería del mando baja (' + b.pct + '%)');
    setTimeout(function() { showToast(''); }, 5000);
  }
}
function pollBatteryOnce() {
  if (state.streaming) return; // during play it already arrives with the normal polling
  var xhr = new XMLHttpRequest();
  xhr.open('GET', 'http://127.0.0.1:8196/state', true);
  xhr.timeout = 1500;
  xhr.onreadystatechange = function() {
    if (xhr.readyState !== 4 || xhr.status !== 200) return;
    try { updateBattery(JSON.parse(xhr.responseText).battery); } catch (e) {}
  };
  try { xhr.send(); } catch (e) {}
}
setInterval(function() { if (state.screen === 'consoles') pollBatteryOnce(); }, 8000);
setTimeout(pollBatteryOnce, 1500);

// Pressing the gamepad icon: tries to open the TV's Bluetooth settings; if that is not
// possible, explains the way by hand.
var BT_HELP = 'Para conectar el mando: Ajustes \u203a General \u203a Administrador de dispositivos externos \u203a Lista de dispositivos Bluetooth. Pon el mando en modo vinculaci\u00f3n (PS + Compartir).';
// 'org.tizen.menu' is the TV's menu/Settings app (checked on the UE65AU9075: it opens on top of the app).
var BT_APP_IDS = ['org.tizen.menu'];
function openBluetoothSettings() {
  var shown = false;
  function help() {
    if (shown) return;
    shown = true;
    showToast(BT_HELP);
    setTimeout(function() { showToast(''); }, 9000);
  }
  if (!(window.tizen && tizen.application && tizen.application.launch)) { help(); return; }
  var i = 0;
  (function next() {
    if (i >= BT_APP_IDS.length) { help(); return; }
    var id = BT_APP_IDS[i++];
    try { tizen.application.launch(id, function() {}, next); }
    catch (err) { next(); }
  })();
}
var padChipEl = document.getElementById('pad-chip');
if (padChipEl) {
  padChipEl.addEventListener('click', openPadScreen);
  padChipEl.addEventListener('keydown', function(e) {
    if (e.keyCode === 13) { e.preventDefault(); if (!e.repeat) openPadScreen(); }
  });
}
window.addEventListener('gamepadconnected', updatePadChip);
window.addEventListener('gamepaddisconnected', updatePadChip);

// L1 + R1 + L3 + R3 opens and closes the in-game panel (same shortcut as the old-TV mode).
var MENU_COMBO = BTN.L1 | BTN.R1 | BTN.L3 | BTN.R3;
// Settings > General > In-game menu shortcut: normal (all four), sticks (L3 + R3) or off (yellow button of the TV remote only).
function menuComboMask() {
  var v = 'normal';
  try { v = localStorage.getItem('menuShortcut') || 'normal'; } catch (e) {}
  if (v === 'sticks') return BTN.L3 | BTN.R3;
  if (v === 'off') return 0;
  return MENU_COMBO;
}

// Returns a function that takes the gamepad buttons and says whether the panel
// is using them; in that case nothing from the gamepad goes to the console.
function createPadMenu() {
  var previous = 0, comboHeld = false, waitRelease = false;
  return function(buttons) {
    var fresh = buttons & ~previous;
    previous = buttons;
    var mask = menuComboMask();
    var combo = mask !== 0 && (buttons & mask) === mask;
    if (combo && !comboHeld) {
      if (state.hudOpen) closeHud(); else openHud();
      waitRelease = true;
    }
    comboHeld = combo;
    if (state.hudOpen) {
      waitRelease = true;
      if (!combo) {
        if (fresh & (BTN.DPAD_LEFT | BTN.DPAD_UP)) hudMoveFocus(-1);
        if (fresh & (BTN.DPAD_RIGHT | BTN.DPAD_DOWN)) hudMoveFocus(1);
        if (fresh & BTN.CROSS) hudActivate();
        else if (fresh & BTN.MOON) closeHud();
      }
      return true;
    }
    // The press that closed the panel must not reach the game. Only the menu
    // buttons are waited for, so a button that reads as stuck cannot block the
    // controller for the rest of the session.
    if (waitRelease && (buttons & (MENU_COMBO | mask | BTN.CROSS | BTN.MOON))) return true;
    waitRelease = false;
    return false;
  };
}

function showStreamTip() {
  var tip = document.getElementById('stream-tip');
  if (!tip) return;
  hideStreamTip();
  tip.classList.add('show');
  state.tipTimer = setTimeout(hideStreamTip, 7000);
}
function hideStreamTip() {
  clearTimeout(state.warnTimer);
  var warn = document.getElementById('stream-warn');
  if (warn) warn.classList.remove('show');
  if (state.tipTimer) clearTimeout(state.tipTimer);
  state.tipTimer = null;
  var tip = document.getElementById('stream-tip');
  if (tip) tip.classList.remove('show');
}

// Stick dead zone and button layout (Settings -> Controller). Both only touch what is
// sent to the console from the TV's gamepad: menus, the combos and the phone pad
// keep using the physical buttons, so nobody can lock themselves out.
var PAD_DEADZONE = { low: 0.08, mid: 0.15, high: 0.25 };
function readPadSetting(key, def) {
  var v = def;
  try { v = localStorage.getItem(key) || def; } catch (e) {}
  return v;
}
// Radial dead zone: inside the circle the stick reads 0; outside it the range is
// stretched so full travel still reaches full value.
function applyDeadzone(x, y, dz) {
  var nx = x / 32767, ny = y / 32767, m = Math.sqrt(nx * nx + ny * ny);
  if (m <= dz) return [0, 0];
  var k = Math.min(1, (m - dz) / (1 - dz)) / m;
  return [Math.round(nx * k * 32767), Math.round(ny * k * 32767)];
}
function applyPadMap(mode, b, l2, r2) {
  if (mode === 'swapxo') {
    var c = (b & BTN.CROSS) ? BTN.MOON : 0, o = (b & BTN.MOON) ? BTN.CROSS : 0;
    return [(b & ~(BTN.CROSS | BTN.MOON)) | c | o, l2, r2];
  }
  if (mode === 'swapbump') {
    var nb = b & ~(BTN.L1 | BTN.R1);
    if (l2 > 128) nb |= BTN.L1;
    if (r2 > 128) nb |= BTN.R1;
    return [nb, (b & BTN.L1) ? 255 : 0, (b & BTN.R1) ? 255 : 0];
  }
  return [b, l2, r2];
}

function startGamepadLoop() {
  var padDz = PAD_DEADZONE[readPadSetting('padDeadzone', 'off')] || 0;
  var padMapMode = readPadSetting('padMap', 'normal');
  setScreenSaver(false);
  startDsBridgeLoop();
  var AXIS = 32767;
  var lastPadSig = '', lastPadSend = 0;
  var padMenu = createPadMenu();
  var pinPad = createPinPad();
  var lastPoll = 0;
  function poll() {
    if (!state.streaming) return;
    lastPoll = Date.now();
    var pads = navigator.getGamepads ? navigator.getGamepads() : [];
    var gp = pickGamepad(pads);

    var buttons = 0;
    var l2 = 0, r2 = 0, lx = 0, ly = 0, rx = 0, ry = 0;

    if (gp) {
      var b = gp.buttons;
      var pressed = function(i) { return b[i] && b[i].pressed; };
      // Standard mapping: 0=A(cross) 1=B(circle) 2=X(square) 3=Y(triangle)
      if (pressed(0)) buttons |= BTN.CROSS;
      if (pressed(1)) buttons |= BTN.MOON;
      if (pressed(2)) buttons |= BTN.BOX;
      if (pressed(3)) buttons |= BTN.PYRAMID;
      if (pressed(4)) buttons |= BTN.L1;
      if (pressed(5)) buttons |= BTN.R1;
      if (pressed(8)) buttons |= BTN.SHARE;
      if (pressed(9)) buttons |= BTN.OPTIONS;
      if (pressed(10)) buttons |= BTN.L3;
      if (pressed(11)) buttons |= BTN.R3;
      if (pressed(12)) buttons |= BTN.DPAD_UP;
      if (pressed(13)) buttons |= BTN.DPAD_DOWN;
      if (pressed(14)) buttons |= BTN.DPAD_LEFT;
      if (pressed(15)) buttons |= BTN.DPAD_RIGHT;
      if (pressed(16)) buttons |= BTN.PS;
      if (pressed(17)) buttons |= BTN.TOUCHPAD;
      l2 = b[6] ? Math.round(b[6].value * 255) : 0;
      r2 = b[7] ? Math.round(b[7].value * 255) : 0;
      lx = Math.round((gp.axes[0] || 0) * AXIS);
      ly = Math.round((gp.axes[1] || 0) * AXIS);
      rx = Math.round((gp.axes[2] || 0) * AXIS);
      ry = Math.round((gp.axes[3] || 0) * AXIS);
      if (padDz > 0) {
        var dl = applyDeadzone(lx, ly, padDz), dr = applyDeadzone(rx, ry, padDz);
        lx = dl[0]; ly = dl[1]; rx = dr[0]; ry = dr[1];
      }
    }

    var phone = readPhonePad();
    if (phone) {
      var far = function(a, b) { return Math.abs(b) > Math.abs(a) ? b : a; };
      buttons |= phone.buttons;
      l2 = Math.max(l2, phone.l2); r2 = Math.max(r2, phone.r2);
      lx = far(lx, phone.lx); ly = far(ly, phone.ly);
      rx = far(rx, phone.rx); ry = far(ry, phone.ry);
    }

    if (pinPad(buttons) || padMenu(buttons)) {
      buttons = 0; l2 = r2 = lx = ly = rx = ry = 0;
      if (!state.streaming) return;   // "leave game" or "reconnect" was chosen
    }
    if (state.padClick && !state.hudOpen) buttons |= BTN.TOUCHPAD;   // physical click, read by the DualSense helper
    buttons = applyCombos(buttons | state.remoteButtons);
    if (gp && !phone && padMapMode !== 'normal') {
      var mapped = applyPadMap(padMapMode, buttons, l2, r2);
      buttons = mapped[0]; l2 = mapped[1]; r2 = mapped[2];
    }
    var sig = (buttons >>> 0) + ',' + l2 + ',' + r2 + ',' + lx + ',' + ly + ',' + rx + ',' + ry;
    var nowMs = Date.now();
    if (sig !== lastPadSig || nowMs - lastPadSend > 100) {
      C.controllerState(buttons >>> 0, l2, r2, lx, ly, rx, ry);
      lastPadSig = sig;
      lastPadSend = nowMs;
    }
  }
  // An exception in one poll must not end the loop for the rest of the session.
  function safePoll() {
    try { poll(); } catch (e) { console.log('[pad] poll error: ' + (e && e.message)); }
  }
  function frame() {
    if (!state.streaming) return;
    safePoll();
    state.gamepadTimer = requestAnimationFrame(frame);
  }
  state.gamepadTimer = requestAnimationFrame(frame);
  // Backup: if animation frames stop arriving, poll from a timer instead.
  state.gamepadWatchdog = setInterval(function() {
    if (state.streaming && Date.now() - lastPoll > 40) safePoll();
  }, 20);
  // Frozen-picture watchdog: if the video clock stops for 6 s while the app is on
  // screen, the link to the console has died without an error (seen on a 2024 TV
  // when the stream socket closed). End the session as a timeout so the usual
  // automatic reconnect runs instead of leaving a frozen frame.
  var frozenLastT = -1, frozenSince = Date.now();
  state.frozenWatch = setInterval(function() {
    if (!state.streaming || document.hidden) { frozenSince = Date.now(); return; }
    var v = document.getElementById('stream-video');
    if (!v) return;
    if (v.currentTime !== frozenLastT) { frozenLastT = v.currentTime; frozenSince = Date.now(); return; }
    if (Date.now() - (state.streamStartedAt || 0) < 20000) return;
    if (Date.now() - frozenSince < 6000) return;
    clearInterval(state.frozenWatch); state.frozenWatch = null;
    onStreamQuit({ isError: true, reason: 'stream frozen: no video for 6 s (timeout)' });
  }, 1000);
}

function stopGamepadLoop() {
  var statsEl = document.getElementById('stream-stats');
  if (statsEl) statsEl.classList.remove('show');
  setScreenSaver(true);
  if (state.gamepadTimer) cancelAnimationFrame(state.gamepadTimer);
  state.gamepadTimer = null;
  clearInterval(state.gamepadWatchdog); state.gamepadWatchdog = null;
  clearInterval(state.frozenWatch); state.frozenWatch = null;
  state.remoteButtons = 0;
  stopRumble();
  stopDsBridgeLoop();
}

// ---------------------------------------------------------------------------
// DualSense touchpad + motion: polled from the root-level DsInputBridge
// helper (http://127.0.0.1:8196), which reads the raw evdev nodes the TV's
// kernel exposes for a Bluetooth-paired DualSense. Optional: if the bridge
// isn't running (older firmware state, other controller, etc.) this loop
// just keeps failing quietly and the rest of the app is unaffected.
// ---------------------------------------------------------------------------
function setHudTouch(ok, s) {
  var el = document.getElementById('hud-touch');
  if (!el) return;
  var t = ok && s && s.touches && s.touches[0] && s.touches[0].id >= 0;
  el.textContent = ok ? (t ? 'Recibiendo toque' : 'Conectado') : 'Sin conexi\u00f3n';
  el.className = ok ? 'ok' : 'off';
}

function startDsBridgeLoop() {
  var clickOnly = false;
  try { clickOnly = localStorage.getItem('touchClickOnly') === '1'; } catch (e) {}
  // fetch() is not reliable in this TV's WebKit (same as the wasm loader in
  // index.html, which therefore uses XMLHttpRequest): the same happens here,
  // so XHR is used instead of fetch.
  // ?grab=1 is the heartbeat that asks the bridge to grab Samsung's virtual keyboard
  // (so the PS button does not open TV menus); it is only sent during play and,
  // if it stops arriving, the bridge releases it by itself after 2.5 s.
  // &gm=1 asks the bridge to turn the TV's Game Mode on while the stream runs (setting "gameMode", on by default).
  function bridgeUrl() {
    var gm = '1';
    try { gm = localStorage.getItem('gameMode') === '0' ? '0' : '1'; } catch (e) {}
    return 'http://127.0.0.1:8196/state?grab=1' + (gm === '1' ? '&gm=1' : '');
  }
  var lastPsCount = null;
  var failing = false;
  var failingSince = 0;
  var lastRelaunchAttempt = 0;
  // Optional: if the free, separate Free My TV helper is installed and has
  // added the touchpad bridge to its own allow-list, ask it to relaunch the
  // bridge. Most users do not have it, so requestRemoteMessagePort simply
  // throws and this does nothing — safe to call unconditionally.
  function tryAutoRelaunch() {
    var now = Date.now();
    if (now - lastRelaunchAttempt < 20000) return;
    lastRelaunchAttempt = now;
    try {
      var localPort = tizen.messageport.requestLocalMessagePort('CHIAKI_TACTIL_UI');
      var remotePort = tizen.messageport.requestRemoteMessagePort('FmtvRoot01.svc', 'FMTV_MANAGE');
      remotePort.sendMessage([{ key: 'packet', value: JSON.stringify({ id: 'r' + now, action: 'relanzar-tactil' }) }], localPort);
    } catch (e) { /* no helper installed, or it refused: nothing to do here */ }
  }
  var inFlight = false;
  // Warning if the motion sensor reads a fixed zero (gamepad badly paired).
  var zeroSince = 0;
  var zeroWarned = false;
  function checkMotionDead(s) {
    var m = s.motion || {};
    var dead = s.motionConnected && !m.accelX && !m.accelY && !m.accelZ &&
               !m.gyroX && !m.gyroY && !m.gyroZ;
    if (!dead) { zeroSince = 0; return; }
    var now = Date.now();
    if (!zeroSince) zeroSince = now;
    if (!zeroWarned && now - zeroSince > 6000) {
      zeroWarned = true;
      showToast('El giro del mando no responde: ap\u00e1galo y vuelve a encenderlo');
      setTimeout(function() { showToast(''); }, 8000);
    }
  }
  function poll() {
    if (state.streaming && !inFlight) {
      inFlight = true;
      var xhr = new XMLHttpRequest();
      xhr.open('GET', bridgeUrl(), true);
      xhr.timeout = 1500;
      xhr.onreadystatechange = function() {
        if (xhr.readyState !== 4) return;
        inFlight = false;
        if (xhr.status !== 200) { if (!failingSince) failingSince = Date.now(); failing = true; state.padClick = false; setHudTouch(false); if (Date.now() - failingSince > 3000) tryAutoRelaunch(); return; }
        try {
          var s = JSON.parse(xhr.responseText);
          failing = false;
          failingSince = 0;
          if (s.ps && typeof s.ps.count === 'number') {
            // Gamepad PS button = console's PS button (never Samsung's).
            if (lastPsCount !== null && s.ps.count > lastPsCount) pulsePs();
            lastPsCount = s.ps.count;
          }
          setHudTouch(true, s);
          updateBattery(s.battery);
          checkMotionDead(s);
          state.padClick = !!s.touchClick;
          // Some games act on a mere touch: optionally send fingers only while the pad is clicked.
          var t = (clickOnly && !state.padClick) ? [] : (s.touches || []);
          var t0 = t[0] || { id: -1, x: 0, y: 0 };
          var t1 = t[1] || { id: -1, x: 0, y: 0 };
          C.controllerTouchState(t0.id, t0.x, t0.y, t1.id, t1.x, t1.y);
          var m = s.motion || {};
          C.controllerMotionState(
            m.gyroX || 0, m.gyroY || 0, m.gyroZ || 0,
            m.accelX || 0, m.accelY || 0, m.accelZ || 0,
            (m.timestampUs || 0) >>> 0);
        } catch (e) { if (!failingSince) failingSince = Date.now(); failing = true; state.padClick = false; setHudTouch(false); if (Date.now() - failingSince > 3000) tryAutoRelaunch(); }
      };
      try { xhr.send(); } catch (e) { inFlight = false; if (!failingSince) failingSince = Date.now(); failing = true; tryAutoRelaunch(); }
    }
    state.dsBridgeTimer = setTimeout(poll, failing ? 1000 : 16);
  }
  state.dsBridgeTimer = setTimeout(poll, 16);
}

function stopDsBridgeLoop() {
  state.padClick = false;
  if (state.dsBridgeTimer) clearTimeout(state.dsBridgeTimer);
  state.dsBridgeTimer = null;
}

// Adaptive triggers: for each event the console sends the bytes of
// "mode + parameters" that the DualSense itself expects in its output HID
// report (see CHIAKI_EVENT_TRIGGER_EFFECTS in bridge.cc, which already passes them as
// hex without interpreting them). The browser has no way to write that to the
// gamepad, so they are forwarded to the same DsInputBridge that reads the touchpad, which
// can write straight to /dev/hidraw. Like the touchpad: if the
// helper is not running, this fails silently and everything else stays the same.
function onTriggerEffects(leftHex, rightHex) {
  if (!state.streaming) return;
  try {
    var xhr = new XMLHttpRequest();
    xhr.open('POST', 'http://127.0.0.1:8196/trigger', true);
    xhr.timeout = 1000;
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({ left: leftHex, right: rightHex }));
  } catch (e) { /* no helper, no adaptive triggers: nothing else happens */ }
}

// Light bar colour and player number (LEDs under the touchpad): the
// console sends them like the triggers, through the same DsInputBridge.
function onLedColor(r, g, b) {
  if (!state.streaming) return;
  try {
    var xhr = new XMLHttpRequest();
    xhr.open('POST', 'http://127.0.0.1:8196/led', true);
    xhr.timeout = 1000;
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({ r: r, g: g, b: b }));
  } catch (e) { /* no helper: nothing else happens */ }
}

function onPlayerIndex(index) {
  if (!state.streaming) return;
  try {
    var xhr = new XMLHttpRequest();
    xhr.open('POST', 'http://127.0.0.1:8196/player', true);
    xhr.timeout = 1000;
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({ index: index }));
  } catch (e) { /* no helper: nothing else happens */ }
}

// When a stream ends, put the gamepad back to rest: light bar off and the adaptive
// triggers back to normal. Without this they keep what the game last set (a lit
// bar, a resistance), and the pad keeps using battery while it sits idle on the
// menu. Uses the same helper endpoints as above; no helper, nothing happens.
function resetPadLights() {
  function post(path, body) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', 'http://127.0.0.1:8196/' + path, true);
      xhr.timeout = 1000;
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify(body));
    } catch (e) { /* no helper: nothing else happens */ }
  }
  var off = '0000000000000000000000'; // 11 bytes: mode 0 = no effect
  post('trigger', { left: off, right: off });
  setTimeout(function() { post('led', { r: 0, g: 0, b: 0 }); }, 150);
}

// --- Party chat microphone --------------------------------------------------
//
// Captures the browser's microphone and feeds it to the console's party
// chat, same as a real DualSense or headset mic. Matches chiaki-ng's own
// desktop app (see ct_mic_init in bridge.cc): 48 kHz, mono duplicated into
// both channels, 10 ms (480-sample) frames. Starts muted every session —
// pressing the in-game menu's Microphone button once turns it on and
// unmutes it; pressing it again just mutes/unmutes, it does not stop the
// capture (stopMicCapture, called when the stream ends, does that).
var mic = { ctx: null, src: null, proc: null, stream: null,
  active: false, muted: true, starting: false, pendingUnmute: false, pending: [] };

function micHudLabel() {
  if (!mic.active) return 'Micrófono: Apagado';
  return mic.muted ? 'Micrófono: Silenciado' : 'Micrófono: Encendido';
}
function updateMicButton() {
  var b = document.getElementById('hud-mic');
  if (b) b.textContent = micHudLabel();
}
function onMicState(ev) {
  if (ev.active === true && mic.pendingUnmute) {
    mic.pendingUnmute = false;
    mic.muted = false;
    C.micToggle(0);
  } else if (ev.active === false) {
    mic.pendingUnmute = false;
  }
  updateMicButton();
}
function micSendFrame(samples) {
  if (!C || !C.micFrame || !Module || !Module._malloc) return;
  var ptr = Module._malloc(960 * 2); // 960 int16 samples (480 frames x stereo)
  var base = ptr >> 1;
  for (var i = 0; i < 480; i++) {
    var v = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
    Module.HEAP16[base + i * 2] = v;
    Module.HEAP16[base + i * 2 + 1] = v; // mono -> both channels
  }
  C.micFrame(ptr, 960);
  Module._free(ptr);
}
function micStart() {
  if (mic.active || mic.starting) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  mic.starting = true;
  navigator.mediaDevices.getUserMedia({ audio: {
    channelCount: 1, sampleRate: 48000, echoCancellation: true, noiseSuppression: true
  } }).then(function(stream) {
    mic.stream = stream;
    mic.ctx = new (window.AudioContext || window.webkitAudioContext)({ sample_rate: 48000 });
    mic.src = mic.ctx.createMediaStreamSource(stream);
    // ScriptProcessorNode is deprecated but needs no separate AudioWorklet
    // module file; it only fires while connected through to the destination,
    // so it is wired up silently (nothing is written to the output buffer).
    mic.proc = mic.ctx.createScriptProcessor(512, 1, 1);
    mic.pending = [];
    mic.proc.onaudioprocess = function(ev) {
      if (!mic.active) return;
      var input = ev.inputBuffer.getChannelData(0);
      for (var i = 0; i < input.length; i++) mic.pending.push(input[i]);
      while (mic.pending.length >= 480) micSendFrame(mic.pending.splice(0, 480));
    };
    mic.src.connect(mic.proc);
    mic.proc.connect(mic.ctx.destination);
    mic.active = true;
    mic.starting = false;
    mic.pendingUnmute = true;
    C.micInit();
    updateMicButton();
  }, function(e) {
    mic.starting = false; // getUserMedia denied or no mic: button stays "Apagado"
  });
}
function micHudActivate() {
  if (!mic.active) { micStart(); return; }
  mic.muted = !mic.muted;
  C.micToggle(mic.muted ? 1 : 0);
  updateMicButton();
}
function stopMicCapture() {
  if (mic.proc) { mic.proc.disconnect(); mic.proc.onaudioprocess = null; mic.proc = null; }
  if (mic.src) { mic.src.disconnect(); mic.src = null; }
  if (mic.stream) { mic.stream.getTracks().forEach(function(t) { t.stop(); }); mic.stream = null; }
  if (mic.ctx) { mic.ctx.close(); mic.ctx = null; }
  mic.active = false;
  mic.muted = true;
  mic.starting = false;
  mic.pendingUnmute = false;
  mic.pending = [];
}

// ---------------------------------------------------------------------------
// Rumble: drive the Gamepad API vibration actuator from chiaki rumble events.
// This is the one DualSense output reachable on a TV-paired pad (haptics/
// adaptive triggers need raw HID, which Tizen's web sandbox doesn't expose).
// chiaki emits { left, right } 0-255: left = low-frequency (strong) motor,
// right = high-frequency (weak). The Web effect has a finite duration, so a
// held rumble is kept alive by re-issuing it until a zero update arrives.
// ---------------------------------------------------------------------------
var rumbleState = { strong: 0, weak: 0, timer: null };

function applyRumble() {
  var pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (var i = 0; i < pads.length; i++) {
    var gp = pads[i];
    if (!gp || !gp.vibrationActuator || !gp.vibrationActuator.playEffect) continue;
    try {
      gp.vibrationActuator.playEffect('dual-rumble', {
        duration: 1000, startDelay: 0,
        strongMagnitude: rumbleState.strong, weakMagnitude: rumbleState.weak
      });
    } catch (e) { /* actuator not available on this pad/platform */ }
  }
}

var hapticState = { explicit: false, last: 0, timer: null, sent: 0 };

function onRumble(left, right) {
  hapticState.explicit = (left || 0) > 0 || (right || 0) > 0;
  var k = rumbleScale();
  setRumble(Math.round((left || 0) * k), Math.round((right || 0) * k));
}

// The DualSense's fine haptics arrive as audio; here they are reduced to
// rumble. The game's explicit rumble takes precedence over them.
// Maximum intensity of the fine rumble according to the "Fine vibration" setting.
var HAPTIC_LEVELS = { off: 0, soft: 0.15, normal: 0.35, strong: 0.6 };
// Multiplier of the rumble requested by the game itself (explicit rumble).
var RUMBLE_SCALE = { off: 0, soft: 0.35, normal: 0.7, strong: 1 };
function rumbleScale() {
  var k = 'soft';
  try { k = localStorage.getItem('hapticsLevel') || 'soft'; } catch (e) {}
  return RUMBLE_SCALE.hasOwnProperty(k) ? RUMBLE_SCALE[k] : RUMBLE_SCALE.soft;
}
function hapticLevel() {
  var k = 'soft';
  try { k = localStorage.getItem('hapticsLevel') || 'soft'; } catch (e) {}
  return HAPTIC_LEVELS.hasOwnProperty(k) ? HAPTIC_LEVELS[k] : HAPTIC_LEVELS.soft;
}

function onHaptic(l, r) {
  if (!state.streaming || hapticState.explicit) return;
  var now = Date.now();
  hapticState.last = now;
  var peak = Math.max(l || 0, r || 0);
  var max = hapticLevel();
  var v = 0;
  if (max > 0 && peak > 20) {            // below 20: noise, no rumble
    var x = Math.min(1, (peak - 20) / 235);
    v = Math.round(255 * max * Math.pow(x, 1.6)); // soft curve: weak levels are barely felt
    if (v < 8) v = 0;
  }
  if (Math.abs(v - hapticState.sent) > 10 || (v === 0) !== (hapticState.sent === 0)) {
    hapticState.sent = v;
    setRumble(Math.round(v * 0.5), v);   // the light motor dominates: less "thump"
  }
  if (hapticState.timer) clearTimeout(hapticState.timer);
  hapticState.timer = setTimeout(function () {
    hapticState.timer = null;
    if (hapticState.sent > 0 && !hapticState.explicit) { hapticState.sent = 0; setRumble(0, 0); }
  }, 90);
}

function setRumble(left, right) {
  rumbleState.strong = Math.max(0, Math.min(1, (left || 0) / 255));
  rumbleState.weak = Math.max(0, Math.min(1, (right || 0) / 255));
  if (rumbleState.timer) { clearInterval(rumbleState.timer); rumbleState.timer = null; }
  applyRumble();
  if (rumbleState.strong > 0 || rumbleState.weak > 0)
    rumbleState.timer = setInterval(applyRumble, 900); // outlast the 1s effect
}

function stopRumble() {
  rumbleState.strong = 0; rumbleState.weak = 0;
  if (rumbleState.timer) { clearInterval(rumbleState.timer); rumbleState.timer = null; }
  var pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (var i = 0; i < pads.length; i++) {
    var gp = pads[i];
    if (!gp || !gp.vibrationActuator) continue;
    try {
      if (gp.vibrationActuator.reset) gp.vibrationActuator.reset();
      else if (gp.vibrationActuator.playEffect)
        gp.vibrationActuator.playEffect('dual-rumble',
          { duration: 0, strongMagnitude: 0, weakMagnitude: 0 });
    } catch (e) {}
  }
}

// TV remote → controller while streaming
var REMOTE_MAP = {};
REMOTE_MAP[KEY.UP] = BTN.DPAD_UP;
REMOTE_MAP[KEY.DOWN] = BTN.DPAD_DOWN;
REMOTE_MAP[KEY.LEFT] = BTN.DPAD_LEFT;
REMOTE_MAP[KEY.RIGHT] = BTN.DPAD_RIGHT;
REMOTE_MAP[KEY.ENTER] = BTN.CROSS;
REMOTE_MAP[KEY.PLAYPAUSE] = BTN.OPTIONS;
REMOTE_MAP[KEY.PLAY] = BTN.OPTIONS;

// ---------------------------------------------------------------------------
// Global key handling
// ---------------------------------------------------------------------------
// L1 / R1 (page up / page down from the gamepad map): next or previous tab in
// Settings, next or previous action on the main screen.
function shoulderStep(dir) {
  if (state.screen === 'settings') {
    var pages = ['general', 'pad', 'video', 'psn', 'maint', 'about'];
    var i = pages.indexOf(settingsPage) + dir;
    if (i < 0 || i >= pages.length) return;
    showSettingsPage(pages[i], false);
    focusById('btn-settings-' + pages[i] + '-tab');
  } else if (state.screen === 'consoles') {
    var ids = ['btn-add-manual', 'btn-settings'];
    var cur = ids.indexOf(document.activeElement && document.activeElement.id);
    var next = cur < 0 ? (dir > 0 ? 0 : ids.length - 1) : cur + dir;
    if (next >= 0 && next < ids.length) focusById(ids[next]);
  }
}

document.addEventListener('keydown', function(e) {
  var code = e.keyCode;

  // The technical report is full screen: the D-pad scrolls it, back closes it.
  var rep = document.getElementById('debug-report');
  if (state.screen === 'settings' && rep && !rep.classList.contains('hidden')) {
    e.preventDefault();
    if (code === KEY.UP || code === KEY.DOWN) rep.scrollTop += (code === KEY.DOWN ? 1 : -1) * 150;
    else if (code === 33 || code === 34) rep.scrollTop += (code === 34 ? 1 : -1) * Math.round(rep.clientHeight * 0.85);
    else if (code === KEY.BACK || code === KEY.ENTER || code === 27) {
      rep.classList.add('hidden');
      focusById('btn-psn-debug-report');
    }
    return;
  }

  if ((code === 33 || code === 34) && !openTvSelectId &&
      !(document.activeElement && document.activeElement.tagName === 'INPUT')) {
    e.preventDefault();
    shoulderStep(code === 34 ? 1 : -1);
    return;
  }

  if (state.screen === 'stream') {
    var pinDlg = document.getElementById('login-pin-dialog');
    if (!pinDlg.classList.contains('hidden')) return; // let the input take it

    // HUD open: the remote drives the overlay, not the game.
    if (state.hudOpen) {
      e.preventDefault();
      switch (code) {
        case KEY.LEFT: case KEY.UP: hudMoveFocus(-1); break;
        case KEY.RIGHT: case KEY.DOWN: hudMoveFocus(1); break;
        case KEY.ENTER: hudActivate(); break;
        case KEY.YELLOW: case KEY.BACK: case KEY.EXIT: closeHud(); break;
      }
      return;
    }

    // Keep Samsung color keys app-reserved while streaming too. They should not
    // silently become PlayStation face buttons.
    if (code === KEY.BLUE) {
      e.preventDefault();
      window.__ctToggleDebugLog && window.__ctToggleDebugLog();
      return;
    }
    if (code === KEY.YELLOW) {
      e.preventDefault();
      openHud();
      return;
    }
    if (code === KEY.RED || code === KEY.GREEN) {
      e.preventDefault();
      return;
    }
    if (code === KEY.BACK || code === KEY.EXIT || code === KEY.STOP) {
      e.preventDefault();
      stopStream();
      return;
    }
    if (REMOTE_MAP[code] !== undefined) {
      e.preventDefault();
      state.remoteButtons |= REMOTE_MAP[code];
      return;
    }
    return;
  }

  if (openTvSelectId && (code === KEY.BACK || code === KEY.EXIT)) {
    e.preventDefault();
    closeTvSelect(true);
    return;
  }

  if (handleSettingsDirectionalFocus(code)) {
    e.preventDefault();
    return;
  }

  switch (code) {
    case KEY.UP: e.preventDefault(); focusCardIfOnDelete(); moveFocus(-1); break;
    case KEY.DOWN: e.preventDefault(); focusCardIfOnDelete(); moveFocus(1); break;
    case KEY.LEFT: {
      var dl = document.activeElement;
      if (dl && dl.closest && dl.closest('.cc-actions')) {
        e.preventDefault();
        var prevBtn = dl.previousElementSibling;
        if (prevBtn) prevBtn.focus(); else dl.closest('.console-card').focus();
      }
      else if (dl && dl.classList.contains('cc-del')) {
        e.preventDefault();
        var rowLeft = dl.closest('.console-user-row');
        if (rowLeft) rowLeft.focus();
        else dl.closest('.console-card').focus();
      }
      else if (dl && dl.classList.contains('console-user-row')) {
        e.preventDefault();
        dl.closest('.console-card').focus();
      }
      else moveFocus(-1);
      break;
    }
    case KEY.RIGHT: {
      var dr = document.activeElement;
      var rowRight = dr && dr.classList.contains('console-card') && dr.dataset.multiProfile === '1'
        ? dr.querySelector('.console-user-row') : null;
      var del = dr && (dr.classList.contains('console-card') || dr.classList.contains('console-user-row'))
        ? dr.querySelector('.cc-del') : null;
      var firstAct = dr && dr.classList.contains('console-card') ? dr.querySelector('.cc-actions > .cc-btn') : null;
      if (dr && dr.closest && dr.closest('.cc-actions')) {
        e.preventDefault();
        if (dr.nextElementSibling) dr.nextElementSibling.focus();
      }
      else if (firstAct) { e.preventDefault(); firstAct.focus(); }
      else if (rowRight) { e.preventDefault(); rowRight.focus(); }
      else if (del) { e.preventDefault(); del.focus(); }
      else moveFocus(1);
      break;
    }
    case KEY.ENTER: {
      var el = document.activeElement;
      if (el && (el.classList.contains('console-card') || el.classList.contains('console-user-row'))) {
        e.preventDefault();
        activateConsole(el);
      }
      else if (el && el.classList.contains('cc-del')) { e.preventDefault(); if (!e.repeat) requestRemoveConsole(el); }
      else if (el && el.classList.contains('cc-btn')) { e.preventDefault(); if (!e.repeat) runCardAction(el); }
      break;
    }
    case KEY.GREEN: { // Triangle hint = wake
      var el2 = focusedConsoleTarget() || focusedConsoleCard();
      if (el2) wakeConsole(el2);
      break;
    }
    case KEY.YELLOW: { // Square hint = pair
      var el3 = focusedConsoleTarget() || focusedConsoleCard();
      if (el3) openRegist(el3.dataset.host, el3.dataset.ps5 === '1');
      break;
    }
    case KEY.BLUE: // TEMPORARY: toggle the debug log panel (see index.html)
      window.__ctToggleDebugLog && window.__ctToggleDebugLog();
      break;
    case KEY.CHANNEL_UP: // TEMPORARY: scroll #ct-debug-log
    case KEY.CHANNEL_DOWN: {
      var logEl = document.getElementById('ct-debug-log');
      if (logEl) {
        e.preventDefault();
        logEl.scrollTop += (code === KEY.CHANNEL_UP ? -1 : 1) * (logEl.clientHeight * 0.8);
      }
      break;
    }
    case KEY.BACK:
      e.preventDefault();
      if (state.screen === 'welcome') { if (welcome.step > 1) welcomeShowStep(welcome.step - 1); }
      else if (state.screen === 'padtest') closePadTest();
      else if (state.screen === 'regist' || state.screen === 'settings' || state.screen === 'pad') show('consoles');
      else if (window.tizen && tizen.application)
        tizen.application.getCurrentApplication().exit();
      break;
  }
});

document.addEventListener('keyup', function(e) {
  if (state.screen === 'stream' && REMOTE_MAP[e.keyCode] !== undefined)
    state.remoteButtons &= ~REMOTE_MAP[e.keyCode];
});

// If the TV takes the focus away (volume bar, system menu) while a remote button is held, the
// release never arrives and the console would keep seeing it pressed: let go of everything.
window.addEventListener('blur', function() {
  state.remoteButtons = 0;
});

// ---------------------------------------------------------------------------
// Wire up buttons + register TV keys
// ---------------------------------------------------------------------------
document.getElementById('btn-add-manual').addEventListener('click', function() {
  openRegist('', true); // blank IP; default to PS5
});
document.addEventListener('visibilitychange', function() {
  if (document.hidden) {
    // The TV turns off, the app is switched or minimised: the session cannot continue.
    // The console is remembered to reconnect on return (only once).
    if (state.streaming && state.lastEntry)
      state.resume = { entry: state.lastEntry, at: Date.now() };
    stopStream();
    return;
  }
  var r = state.resume;
  state.resume = null;
  if (r && state.screen === 'consoles' && Date.now() - r.at < 10 * 60 * 1000) {
    showToast('Recuperando la partida\u2026');
    setTimeout(function() { showToast(''); }, 3000);
    setTimeout(function() {
      if (state.screen === 'consoles' && !state.streaming) startStream(r.entry);
    }, 1500);
  }
});
document.getElementById('console-list').addEventListener('focusin', function(e) {
  var card = e.target.closest('.console-card');
  if (card) state.lastFocusedHost = card.dataset.host;
});
document.getElementById('btn-settings').addEventListener('click', function() {
  openSettings();
});
document.getElementById('btn-settings-general-tab').addEventListener('click', function() {
  showSettingsPage('general', true);
});
document.getElementById('btn-settings-pad-tab').addEventListener('click', function() {
  showSettingsPage('pad', true);
});
document.getElementById('btn-set-bluetooth').addEventListener('click', openBluetoothSettings);
document.getElementById('btn-set-phonepad').addEventListener('click', openPadScreen);
document.getElementById('btn-set-padtest').addEventListener('click', openPadTest);
document.getElementById('btn-padtest-back').addEventListener('click', closePadTest);
document.getElementById('btn-settings-video-tab').addEventListener('click', function() {
  showSettingsPage('video', true);
});
document.getElementById('btn-settings-psn-tab').addEventListener('click', function() {
  showSettingsPage('psn', true);
});
document.getElementById('btn-pad-bluetooth').addEventListener('click', openBluetoothSettings);
document.getElementById('btn-pad-disconnect').addEventListener('click', disconnectPhonePad);
document.getElementById('btn-pad-back').addEventListener('click', function() { show('consoles'); });
document.getElementById('btn-settings-maint-tab').addEventListener('click', function() {
  showSettingsPage('maint', true);
});
document.getElementById('btn-settings-about-tab').addEventListener('click', function() {
  showSettingsPage('about', true);
});
document.getElementById('btn-regist-login').addEventListener('click', function() {
  C && C.registStop && C.registStop();
  openSettings();
  showSettingsPage('psn', true);
});
document.getElementById('btn-regist-account-change').addEventListener('click', function() {
  state.registManualAccount = true;
  updateRegistAccountView();
  document.getElementById('regist-account').focus();
});
document.getElementById('btn-regist-go').addEventListener('click', submitRegist);
document.getElementById('btn-regist-auto').addEventListener('click', submitAutoRegist);
document.getElementById('btn-regist-cancel').addEventListener('click', function() {
  C && C.registStop();
  state.autoRegistActive = false;
  show('consoles');
});
document.getElementById('btn-settings-save').addEventListener('click', saveSettings);
document.getElementById('btn-settings-cancel').addEventListener('click', function() {
  show('consoles');
});
document.getElementById('btn-psn-debug-report').addEventListener('click', showDebugReport);
document.getElementById('btn-psn-reset-data').addEventListener('click', resetSavedData);
document.getElementById('btn-psn-advanced').addEventListener('click', function() {
  var adv = document.getElementById('psn-advanced');
  var open = adv.classList.contains('hidden');
  adv.classList.toggle('hidden', !open);
  this.textContent = open ? '¿Sin móvil a mano? Pegar la dirección aquí ▴' : '¿Sin móvil a mano? Pegar la dirección aquí ▾';
});
document.getElementById('setting-psn-profile').addEventListener('change', activateSelectedPsnProfile);
document.getElementById('btn-psn-show-link').addEventListener('click', togglePsnLoginLink);
document.getElementById('btn-psn-save').addEventListener('click', savePsnLogin);
document.getElementById('btn-psn-clear').addEventListener('click', clearPsnLogin);
document.getElementById('pin-pad').addEventListener('click', function(e) {
  var b = e.target.closest('button');
  if (b && b.id !== 'btn-login-pin') pinPress(b);
});
document.getElementById('btn-login-pin').addEventListener('click', function() {
  var input = document.getElementById('login-pin');
  var pin = input.value.replace(/\D/g, '');   // a phone keyboard may add spaces or other characters
  if (/^\d{4}$/.test(pin)) {
    C.setLoginPin(pin);
    document.getElementById('login-pin-dialog').classList.add('hidden');
  } else {
    input.select();
  }
});
document.getElementById('console-list').addEventListener('click', function(e) {
  var del = e.target.closest('.cc-del');
  if (del) { e.stopPropagation(); requestRemoveConsole(del); return; }
  var act = e.target.closest('.cc-btn');
  if (act) { e.stopPropagation(); runCardAction(act); return; }
  var row = e.target.closest('.console-user-row');
  if (row) { e.stopPropagation(); activateConsole(row); return; }
  var card = e.target.closest('.console-card');
  if (card) activateConsole(card);
});
document.getElementById('regist-account').addEventListener('input', updateAccountHint);
document.getElementById('regist-host').addEventListener('input', updateAutoRegistButton);
document.getElementById('hud-home').addEventListener('click', pulsePs);
document.getElementById('hud-close').addEventListener('click', closeHud);

// Register the non-default remote keys we rely on
if (window.tizen && tizen.tvinputdevice) {
  ['ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue',
   'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'Exit',
   'ChannelUp', 'ChannelDown' // TEMPORARY: scroll #ct-debug-log
  ].forEach(function(k) {
    try { tizen.tvinputdevice.registerKey(k); } catch (err) { /* optional */ }
  });
}

// ---------------------------------------------------------------------------
// Welcome: three short steps, only on the very first launch.
// ---------------------------------------------------------------------------
var welcome = { step: 1, quality: 'balanced', timer: null };
var WL_PRESETS = {
  fast: { resolution: 3, fps: 30, bitrateLocal: 8000, bitrateRemote: 5000, codec: 'h264' },
  balanced: { resolution: 4, fps: 60, bitrateLocal: 15000, bitrateRemote: 10000, codec: 'h265' },
  max: { resolution: 4, fps: 60, bitrateLocal: 35000, bitrateRemote: 20000, codec: 'h265' }
};

function welcomeShowStep(n) {
  welcome.step = n;
  var steps = document.querySelectorAll('#screen-welcome .wl-step');
  Array.prototype.forEach.call(steps, function(el) {
    var on = +el.dataset.step === n;
    el.classList.toggle('show', on);
    el.classList.remove('in');
    if (on) setTimeout(function() { el.classList.add('in'); }, 30);
  });
  Array.prototype.forEach.call(document.querySelectorAll('.wl-dots i'), function(d, i) {
    d.classList.toggle('on', i === n - 1);
  });
  var first = document.querySelector('#screen-welcome .wl-step.show .tv-btn.primary');
  if (first) first.focus();
  clearInterval(welcome.timer);
  if (n === 2) {
    welcome.timer = setInterval(welcomeUpdateFound, 1000);
    welcomeUpdateFound();
  }
}

function welcomeUpdateFound() {
  var el = document.getElementById('wl-found');
  var hosts = Object.keys(state.discovered || {});
  el.classList.toggle('ok', hosts.length > 0);
  el.textContent = hosts.length
    ? (hosts.length === 1 ? 'Consola encontrada en tu red.' : hosts.length + ' consolas encontradas en tu red.')
    : 'Buscando consolas en tu red\u2026';
}

function openWelcome() {
  var cur = (window.I18N && window.I18N.lang) || 'es';
  Array.prototype.forEach.call(document.querySelectorAll('#wl-lang .tv-btn'), function(b) {
    b.classList.toggle('on', b.dataset.lang === cur);
  });
  show('welcome');
  welcomeShowStep(1);
}

function closeWelcome(addConsole) {
  clearInterval(welcome.timer);
  var p = WL_PRESETS[welcome.quality];
  if (p) saveStreamSettings(p);
  try { localStorage.setItem('welcomeDone', '1'); localStorage.setItem('perfDefaultsV1', '1'); } catch (e) {}
  show('consoles');
  renderConsoleList();
  if (addConsole) document.getElementById('btn-add-manual').click();
}

function welcomeAction(btn) {
  if (btn.dataset.lang) {
    if (window.I18N && window.I18N.lang !== btn.dataset.lang) window.I18N.set(btn.dataset.lang);
    return;
  }
  if (btn.dataset.q) {
    welcome.quality = btn.dataset.q;
    Array.prototype.forEach.call(document.querySelectorAll('#wl-presets .tv-btn'), function(b) {
      b.classList.toggle('on', b === btn);
    });
    return;
  }
  switch (btn.dataset.wl) {
    case 'next': welcomeShowStep(welcome.step + 1); break;
    case 'back': welcomeShowStep(welcome.step - 1); break;
    case 'skip': welcome.quality = 'balanced'; closeWelcome(false); break;
    case 'finish': closeWelcome(false); break;
    case 'finish-add': closeWelcome(true); break;
  }
}

document.getElementById('screen-welcome').addEventListener('click', function(e) {
  var btn = e.target.closest ? e.target.closest('.tv-btn') : null;
  if (btn) welcomeAction(btn);
});

function bootApp() {
  initTvSelects();
  updateLocalNetworkChip();
  updatePsnStatusChip();
  updateNatStatusChip();

  // Restore remembered local-pairing Account ID. PSN Remote login uses separate
  // storage so it cannot overwrite this field.
  var savedAccount = localStorage.getItem(LOCAL_PAIRING_ACCOUNT_KEY) || '';
  document.getElementById('regist-account').value = savedAccount;

  setModuleStatus(state.moduleStatus, false);
  setTimeout(function() {
    if (!state.moduleReady) {
      // TEMPORARY: used to dump the full pipe-joined diagnosticTrail() here,
      // which duplicated (and visually fought with) the persistent
      // #ct-debug-log panel in index.html now that it shows the same history
      // continuously. Keep this short — the full trail is already on screen.
      // Was gated at 12s, which turned out to be a false-alarm deadline: spawning
      // PTHREAD_POOL_SIZE=16 workers (each importing a ~740KB script) plus real
      // init can legitimately take longer than that on TV-class hardware, so this
      // fired and left stale "still loading" text sitting around even on runs
      // that went on to boot successfully a few seconds later. Bumped to 30s.
      var message = state.moduleFailed ? state.moduleStatus :
        'Still loading Chiaki core after 30s — see debug log below.';
      setModuleStatus(message, false);
      document.getElementById('console-list').innerHTML =
        '<p class="empty-hint">' + escapeHtml(message) + '</p>';
      hideSplash();
    }
  }, 30000);

  // First launch = nothing saved yet. People who update from an older version
  // already have settings or consoles, so they never see the welcome.
  var firstRun = !localStorage.getItem('welcomeDone') && !localStorage.getItem('perfDefaultsV1') &&
    !loadConsoles().length;
  if (!firstRun) localStorage.setItem('welcomeDone', '1');
  if (!localStorage.getItem('perfDefaultsV1')) {
    saveStreamSettings({ resolution: 4, fps: 60, bitrateLocal: 30000,
      bitrateRemote: 15000, codec: 'h265' });
    if (!firstRun) localStorage.setItem('perfDefaultsV1', '1'); // the welcome sets it when finished
  }
  applyPrefill();
  schedulePersistentBackup();
  show('consoles');
  renderConsoleList();
  if (firstRun) openWelcome();

  if (window.Module && Module.runtimeReady)
    window.ChiakiTizen._onModuleReady();
}

restorePersistentBackup(bootApp);

})();
