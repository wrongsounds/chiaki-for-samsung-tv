/* Chiaki for Samsung TV - automatic quality per session.
 *
 * Each session is scored from the streamStats event the module sends every
 * second: a second is "bad" when video packets were lost (lost >= 3) or the
 * frame rate fell under 80 % of the target. The score picks the quality of the
 * NEXT session for that console (nothing changes mid-game, which would mean a
 * reconnect):
 *   - more than 5 % bad seconds, or the stream dropped with an error: one step down
 *   - two clean sessions in a row (under 1 % bad, at least 3 minutes each): one step up
 *   - otherwise: stay
 * Step 0 is the user's own settings; lower steps only ever lower them.
 * Off by default: Settings > Video > Auto quality (localStorage 'autoQuality' = '1').
 * The per-console state is kept in localStorage 'autoQualityState'.
 */
(function() {
  'use strict';

  // Resolution presets used by the app: 3 = 720p, 4 = 1080p.
  var DEFAULT_KBPS = { 3: 10000, 4: 15000 };
  var STEPS = [
    { label: 'your settings' },
    { maxRes: 4, maxKbps: 12000 },
    { maxRes: 3, maxKbps: 10000 },
    { maxRes: 3, maxKbps: 6000 }
  ];
  var BAD_DOWN = 0.05, CLEAN_UP = 0.01, MIN_SECONDS = 60, MIN_CLEAN_SECONDS = 180, WARMUP_MS = 10000;

  var cur = null;   // the session being scored

  function log(s) { console.log('[autoq] ' + s); }
  function off() { try { return localStorage.getItem('autoQuality') !== '1'; } catch (e) { return true; } }
  function loadAll() { try { return JSON.parse(localStorage.getItem('autoQualityState') || '{}') || {}; } catch (e) { return {}; } }
  function saveAll(o) { try { localStorage.setItem('autoQualityState', JSON.stringify(o)); } catch (e) {} }
  function rec(host) {
    var all = loadAll();
    var r = all[host] || { step: 0, clean: 0, history: [] };
    if (typeof r.step !== 'number' || r.step < 0 || r.step >= STEPS.length) r.step = 0;
    return r;
  }
  function store(host, r) { var all = loadAll(); all[host] = r; saveAll(all); }
  function resName(res) { return res === 4 ? '1080p' : '720p'; }

  // Called by startStream before the session starts; lowers settings in place.
  function apply(host, ps5, settings, profile, isRetry) {
    cur = null;
    if (off() || !host) return;
    var r = rec(host);
    var step = STEPS[r.step];
    var userRes = settings.resolution, userKbps = profile.bitrate || DEFAULT_KBPS[userRes] || 15000;
    var res = userRes, kbps = userKbps;
    if (step.maxRes && res > step.maxRes) res = step.maxRes;
    if (step.maxKbps && kbps > step.maxKbps) kbps = step.maxKbps;
    if (res !== userRes) kbps = Math.min(kbps, DEFAULT_KBPS[res]);
    settings.resolution = res;
    if (kbps !== userKbps) profile.bitrate = kbps;
    cur = { host: host, step: r.step, started: Date.now(), seconds: 0, bad: 0, lostTotal: 0,
            res: res, kbps: kbps, fps: settings.fps };
    var what = resName(res) + ' ' + settings.fps + 'fps ' + Math.round(kbps / 100) / 10 + ' Mb/s';
    log('session start: step ' + r.step + ' -> ' + what + (isRetry ? ' (retry)' : ''));
    if (r.step > 0 && !isRetry && typeof showToast === 'function') {
      // Spanish source text; i18n.js translates it with a rule.
      showToast('Calidad automática: ' + what + ' (las últimas sesiones tuvieron mala conexión)');
      setTimeout(function() { showToast(''); }, 5000);
    }
  }

  // Called for every streamStats event (about once a second).
  function sample(ev) {
    if (!cur || !ev || !ev.fps) return;
    if (Date.now() - cur.started < WARMUP_MS) return;
    cur.seconds++;
    cur.lostTotal += ev.lost || 0;
    if ((ev.lost || 0) >= 3 || ev.fps < cur.fps * 0.8) cur.bad++;
  }

  // Called when the session ends. dropped = it ended with an error.
  function finish(dropped, reason) {
    if (!cur) return;
    var s = cur; cur = null;
    var r = rec(s.host);
    var ratio = s.seconds ? s.bad / s.seconds : 0;
    var verdict = 'too short to judge';
    // A frozen picture (see the watchdog in app.js) is a TV-side fault, not the network.
    if (/frozen/i.test(reason || '')) dropped = false;
    if (dropped && s.seconds >= 20) {
      verdict = 'dropped';
    } else if (s.seconds >= MIN_SECONDS) {
      if (ratio > BAD_DOWN) verdict = 'weak';
      else if (ratio < CLEAN_UP && s.seconds >= MIN_CLEAN_SECONDS) verdict = 'clean';
      else verdict = 'ok';
    }
    var before = r.step;
    if (verdict === 'dropped' || verdict === 'weak') {
      r.step = Math.min(STEPS.length - 1, r.step + 1);
      r.clean = 0;
    } else if (verdict === 'clean') {
      r.clean = (r.clean || 0) + 1;
      if (r.clean >= 2 && r.step > 0) { r.step--; r.clean = 0; }
    } else if (verdict === 'ok') {
      r.clean = 0;
    }
    r.history = (r.history || []).concat([{ at: new Date().toISOString().slice(0, 16), step: s.step,
      seconds: s.seconds, bad: s.bad, verdict: verdict }]).slice(-10);
    store(s.host, r);
    log('session end: ' + s.seconds + ' s scored, ' + s.bad + ' bad (' + Math.round(ratio * 1000) / 10 + '%), lost=' + s.lostTotal +
      ', ' + verdict + (reason ? ' [' + reason + ']' : '') + '; next session step ' + before + ' -> ' + r.step);
  }

  function status(host) {
    var r = rec(host);
    return { off: off(), step: r.step, clean: r.clean || 0, history: r.history || [] };
  }
  function reset(host) { var all = loadAll(); delete all[host]; saveAll(all); }

  window.ChiakiAutoQuality = { apply: apply, sample: sample, finish: finish, status: status, reset: reset };
})();
