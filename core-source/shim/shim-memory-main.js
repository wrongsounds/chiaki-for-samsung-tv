/* Chiaki for Samsung TV — shared memory with retry.
  * The TV sometimes refuses to reserve WebAssembly shared memory (RangeError:
  * "could not allocate memory"), because the MAXIMUM (512 MB) is reserved all at once.
  * If it fails, it is retried with smaller maximums (the initial size does not change). If it still fails,
  * the page is reloaded (up to 3 times, waiting a bit longer each time) in case memory from the previous run was not yet freed. */
(function(g) {
  'use strict';
  var WA = g.WebAssembly;
  if (!WA || !WA.Memory || WA.Memory.__ctWrapped) return;
  var Orig = WA.Memory;
  function note(obj) {
    try { g.localStorage.setItem('wasmMemFallback', JSON.stringify(obj)); } catch (e) {}
  }
  function Wrapped(desc) {
    try { return new Orig(desc); }
    catch (e) {
      if (!desc || !desc.shared || !(e instanceof RangeError)) throw e;
      var init = desc.initial, tried = [Math.round(desc.maximum * 65536 / 1048576)];
      var steps = [384, 320, 256, 192, 160, 128];
      for (var i = 0; i < steps.length; i++) {
        var pages = steps[i] * 16;
        if (pages >= desc.maximum || pages < init) continue;
        tried.push(steps[i]);
        try {
          var m = new Orig({ initial: init, maximum: pages, shared: true });
          note({ at: new Date().toISOString(), ok: true, maxMB: steps[i], tried: tried });
          return m;
        } catch (e2) { /* siguiente */ }
      }
      note({ at: new Date().toISOString(), ok: false, tried: tried });
      // If the TV has not yet freed the memory of the previous run, the page is
      // reloaded up to 3 times, waiting a bit longer each time.
      try {
        var ss = g.sessionStorage, last = parseInt(ss.getItem('ctMemReload') || '0', 10);
        var n = parseInt(ss.getItem('ctMemTries') || '0', 10);
        if (Date.now() - last > 60000) n = 0;
        if (n < 3) {
          ss.setItem('ctMemReload', String(Date.now()));
          ss.setItem('ctMemTries', String(n + 1));
          setTimeout(function() { g.location.reload(); }, [1500, 4000, 8000][n]);
        }
      } catch (e3) {}
      throw e;
    }
  }
  Wrapped.prototype = Orig.prototype;
  Wrapped.__ctWrapped = true;
  WA.Memory = Wrapped;
})(typeof self !== 'undefined' ? self : this);
