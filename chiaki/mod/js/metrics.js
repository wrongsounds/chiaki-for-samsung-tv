/* Chiaki for Samsung TV — real session measurements (read-only, does not touch the stream).
  * Every second (with the streamStats event) it compares what arrives over the network with what
  * the TV actually presents, according to <video>.getVideoPlaybackQuality().
  * It keeps a summary of the last session in localStorage ('lastSessionMetrics')
  * and offers it to the debug report. */
(function() {
  'use strict';
  var prev = null, rows = [], t0 = 0, startedAt = '';

  function video() { return document.getElementById('stream-video'); }

  function setHud(id, text) {
    var e = document.getElementById(id);
    if (e) e.textContent = text;
  }

  function summary() {
    if (!rows.length) return null;
    function agg(key) {
      var min = Infinity, max = -Infinity, sum = 0;
      rows.forEach(function(r) { var v = r[key]; if (v < min) min = v; if (v > max) max = v; sum += v; });
      return { min: min, avg: Math.round(sum / rows.length * 10) / 10, max: max };
    }
    var dropped = 0, corrupted = 0, lost = 0, recov = 0, resend = 0, fec = 0, idr = 0, gapStd = 0, gapMax = 0;
    var gaps = [];
    rows.forEach(function(r) {
      dropped += r.dropped; corrupted += r.corrupted;
      lost += r.lost; recov += r.recovered; resend += r.resend; fec += r.fec; idr += r.idr;
      gapStd += r.gapStd; if (r.gapMax > gapMax) gapMax = r.gapMax; gaps.push(r.gapMax);
    });
    gaps.sort(function(a, b) { return a - b; });
    var gapP95 = gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.95))] : 0;
    return {
      seconds: rows.length, recv: agg('recv'), shown: agg('shown'), kbps: agg('kbps'),
      droppedTotal: dropped, corruptedTotal: corrupted,
      // Network: gaps between received frames (ms), losses and recovery.
      gapMaxMs: gapMax, gapP95Ms: gapP95, gapStdAvgMs: Math.round(gapStd / rows.length * 10) / 10,
      // A/V sync: start offset and drift of the audio and video clocks.
      // skew = video clock minus audio clock (ms); audioWall = audio clock minus wall clock.
      avStartMs: rows[0].avStart, skewFirstMs: Math.round(rows[0].vaSkew * 10) / 10,
      skewLastMs: Math.round(rows[rows.length - 1].vaSkew * 10) / 10,
      skewMaxAbsMs: Math.round(rows.reduce(function(m, r) { return Math.max(m, Math.abs(r.vaSkew)); }, 0) * 10) / 10,
      audioWallLastMs: Math.round(rows[rows.length - 1].aWall * 10) / 10,
      // Audio: gaps between frames (ms), number of gaps >40 ms, reconstructed frames (loss), player rejections.
      audioGapMaxMs: rows.reduce(function(m, r) { return Math.max(m, r.aGapMax); }, 0),
      audioGaps40: rows.reduce(function(a, r) { return a + r.aGaps40; }, 0),
      audioPlc: rows.reduce(function(a, r) { return a + r.aPlc; }, 0),
      audioAppendFails: rows[rows.length - 1].aFail,
      secondsGap50: rows.filter(function(r) { return r.gapMax > 50; }).length,
      framesLost: lost, framesRecovered: recov, resends: resend, fecFailures: fec, keyframeRequests: idr,
      secondsBelow55: rows.filter(function(r) { return r.shown < 55; }).length,
      startedAt: startedAt, when: new Date().toISOString()
    };
  }

  function save() {
    var s = summary();
    if (!s) return;
    try {
      localStorage.setItem('lastSessionMetrics', JSON.stringify(s));
      // History: the last 10 sessions (one entry per session start).
      var h = history().filter(function(x) { return x.startedAt !== s.startedAt; });
      h.push(s);
      localStorage.setItem('sessionHistory', JSON.stringify(h.slice(-10)));
    } catch (e) {}
  }

  function history() {
    try { return JSON.parse(localStorage.getItem('sessionHistory')) || []; } catch (e) { return []; }
  }

  function sample(ev) {
    var v = video();
    if (!v || !v.getVideoPlaybackQuality) return;
    var q = v.getVideoPlaybackQuality();
    var now = Date.now();
    if (!prev || q.totalVideoFrames < prev.total) { // new session
      if (rows.length) save();
      rows = []; prev = null; startedAt = new Date().toISOString();
    }
    if (prev) {
      var dt = (now - prev.t) / 1000;
      if (dt > 0.3) {
        var shown = (q.totalVideoFrames - prev.total - (q.droppedVideoFrames - prev.dropped)) / dt;
        var droppedNow = q.droppedVideoFrames - prev.dropped;
        var corruptedNow = (q.corruptedVideoFrames || 0) - prev.corrupted;
        var row = { recv: ev.fps, shown: Math.round(shown), kbps: ev.kbps,
                    dropped: droppedNow, corrupted: corruptedNow,
                    gapMax: ev.gapMax || 0, gapStd: ev.gapStd || 0, lost: ev.lost || 0,
                    recovered: ev.recovered || 0, aGapMax: ev.aGapMax || 0, aGaps40: ev.aGaps40 || 0, aPlc: ev.aPlc || 0, aFail: ev.aFail || 0, vaSkew: ev.vaSkew || 0, aWall: ev.aWall || 0, avStart: ev.avStart || 0, resend: ev.resend || 0, fec: ev.fec || 0, idr: ev.idr || 0 };
        rows.push(row);
        if (rows.length > 7200) rows.shift();
        setHud('hud-presented', row.shown + ' fps');
        setHud('hud-dropped', q.droppedVideoFrames + ' (+' + droppedNow + '/s)');
        if (rows.length % 30 === 0) save();
      }
    }
    prev = { t: now, total: q.totalVideoFrames, dropped: q.droppedVideoFrames,
             corrupted: q.corruptedVideoFrames || 0 };
  }

  window.ChiakiMetrics = {
    sample: sample,
    summary: summary,
    save: save,
    history: history,
    last: function() { try { return JSON.parse(localStorage.getItem('lastSessionMetrics')); } catch (e) { return null; } }
  };
})();
