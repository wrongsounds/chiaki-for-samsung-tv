/* Tizen Sockets host-binding shim.
 *
 * How Samsung's glue actually wires sockets (from createWasm() in the
 * generated chiaki-tizen.js): the wasm import table references bare globals
 * (__wasm_accept ... __wasm_socket), and createWasm() post-processes every
 * STRING-valued import entry by treating it as a dotted path (e.g.
 * "tizentvwasm.SocketsHostBindings.create"), resolving it against the
 * current global scope, and installing the resolved NATIVE function object
 * directly as the wasm import. Socket calls then run wasm -> native with no
 * JS frame — which matters because invoking a host-binding function from a
 * JS frame throws "Cannot call host binding function from JS" on every
 * thread. If any path fails to resolve, the glue stubs that import and
 * disables host bindings (USE_HOST_BINDINGS=false), falling back to
 * emscripten's in-wasm socket emulation.
 *
 * So these globals must be defined as STRING PATHS before the glue
 * evaluates. Two previous versions of this shim defined them as plain JS
 * wrapper functions — createWasm() skips non-string entries, so the
 * wrappers themselves became the wasm imports and every socket call died
 * at Samsung's from-JS restriction. That was this app's entire pairing
 * failure.
 *
 * Defined guarded (only if not already present) so a second copy of this
 * shim in the same scope (build.sh prepends it to both the worker script
 * and the main glue, and index.html loads it standalone too) is a no-op.
 */
(function(global) {
  'use strict';

  function report(detail) {
    if (typeof __ctReport === 'function') {
      __ctReport('socket', detail);
      return;
    }
    try { // pthread worker: route through the printErr message channel
      global.postMessage({ cmd: 'printErr', text: '[socket] ' + detail });
      return;
    } catch (e) { /* main page without __ctReport, or clone failure */ }
    if (global.console && console.error)
      console.error('[socket] ' + detail);
  }

  var BINDINGS = {
    __wasm_accept: 'tizentvwasm.SocketsHostBindings.accept',
    __wasm_bind: 'tizentvwasm.SocketsHostBindings.bind',
    __wasm_close: 'tizentvwasm.SocketsHostBindings.close',
    __wasm_connect: 'tizentvwasm.SocketsHostBindings.connect',
    __wasm_getpeername: 'tizentvwasm.SocketsHostBindings.getPeerName',
    __wasm_getsockname: 'tizentvwasm.SocketsHostBindings.getSockName',
    __wasm_getsockopt: 'tizentvwasm.SocketsHostBindings.getSockOpt',
    __wasm_listen: 'tizentvwasm.SocketsHostBindings.listen',
    __wasm_poll: 'tizentvwasm.SocketsHostBindings.poll',
    __wasm_recv: 'tizentvwasm.SocketsHostBindings.recv',
    __wasm_recvfrom: 'tizentvwasm.SocketsHostBindings.recvFrom',
    __wasm_recvmsg: 'tizentvwasm.SocketsHostBindings.recvMsg',
    __wasm_select: 'tizentvwasm.SocketsHostBindings.select',
    __wasm_send: 'tizentvwasm.SocketsHostBindings.send',
    __wasm_sendmsg: 'tizentvwasm.SocketsHostBindings.sendMsg',
    __wasm_sendto: 'tizentvwasm.SocketsHostBindings.sendTo',
    __wasm_setsockopt: 'tizentvwasm.SocketsHostBindings.setSockOpt',
    __wasm_shutdown: 'tizentvwasm.SocketsHostBindings.shutdown',
    __wasm_socket: 'tizentvwasm.SocketsHostBindings.create'
  };

  // Pre-check which paths resolve in THIS scope, purely for diagnostics —
  // the glue does the real resolution itself. If any are listed missing in
  // the debug log, the glue will run with USE_HOST_BINDINGS=false in that
  // scope (emulated sockets), and that's the next thing to chase.
  function resolves(path) {
    var component = global;
    var parts = path.split('.');
    for (var i = 0; i < parts.length; i++) {
      if (typeof component[parts[i]] === 'undefined') return false;
      component = component[parts[i]];
    }
    return true;
  }

  var defined = 0, kept = 0, missing = [];
  Object.keys(BINDINGS).forEach(function(name) {
    var path = BINDINGS[name];
    if (!resolves(path)) missing.push(path.split('.').pop());
    if (typeof global[name] === 'undefined') {
      global[name] = path; // string path — createWasm() resolves it natively
      defined++;
    } else {
      kept++;
    }
  });

  report('shim: ' + defined + ' path(s) defined, ' + kept + ' pre-existing' +
    (missing.length ? '; UNRESOLVABLE here: ' + missing.join(',') : '; all resolvable'));
})(typeof self !== 'undefined' ? self : this);

(function(global) {
  'use strict';

  function send(text) {
    try {
      global.postMessage({ cmd: 'printErr', text: text });
    } catch (e) {
      if (global.console && console.error)
        console.error(text);
    }
  }

  send('worker bootstrap started');

  global.onerror = function(message, source, lineno, colno, error) {
    var file = source ? String(source).split('/').pop() : 'worker';
    var text = 'worker global error ' + file + ':' + (lineno || 0) + ':' +
      (colno || 0) + ' ' + message;
    if (error && error.stack)
      text += ' | ' + String(error.stack).split('\n')[0];
    send(text);
    return false;
  };

  global.onunhandledrejection = function(ev) {
    var reason = ev && ev.reason;
    send('worker promise error ' + (reason && reason.message ? reason.message : String(reason)));
  };

  if (typeof global.importScripts === 'function') {
    var originalImportScripts = global.importScripts;
    global.importScripts = function() {
      send('worker importScripts begin ' +
        Array.prototype.slice.call(arguments).map(function(arg) {
          return String(arg).split('/').pop();
        }).join(','));
      try {
        var result = originalImportScripts.apply(global, arguments);
        send('worker importScripts complete');
        return result;
      } catch (e) {
        send('worker importScripts threw ' + (e && e.stack ? String(e.stack).split('\n')[0] : String(e)));
        throw e;
      }
    };
  } else {
    send('worker importScripts missing');
  }
})(typeof self !== 'undefined' ? self : this);

// Copyright 2015 The Emscripten Authors.  All rights reserved.
// Emscripten is available under two separate licenses, the MIT license and the
// University of Illinois/NCSA Open Source License.  Both these licenses can be
// found in the LICENSE file.

// Pthread Web Worker startup routine:
// This is the entry point file that is loaded first by each Web Worker
// that executes pthreads on the Emscripten application.

// Thread-local:
var threadInfoStruct = 0; // Info area for this thread in Emscripten HEAP (shared). If zero, this worker is not currently hosting an executing pthread.
var selfThreadId = 0; // The ID of this thread. 0 if not hosting a pthread.
var parentThreadId = 0; // The ID of the parent pthread that launched this thread.

var noExitRuntime;

// performance.now() is specced to return a wallclock time in msecs since that Web Worker/main thread launched. However for pthreads this can cause
// subtle problems in emscripten_get_now() as this essentially would measure time from pthread_create(), meaning that the clocks between each threads
// would be wildly out of sync. Therefore sync all pthreads to the clock on the main browser thread, so that different threads see a somewhat
// coherent clock across each of them (+/- 0.1msecs in testing)
var __performance_now_clock_drift = 0;

// Cannot use console.log or console.error in a web worker, since that would risk a browser deadlock! https://bugzilla.mozilla.org/show_bug.cgi?id=1049091
// Therefore implement custom logging facility for threads running in a worker, which queue the messages to main thread to print.
var Module = {};

// These modes need to assign to these variables because of how scoping works in them.


function threadPrintErr() {
  var text = Array.prototype.slice.call(arguments).join(' ');
  console.error(text);
  console.error(new Error().stack);
}
function threadAlert() {
  var text = Array.prototype.slice.call(arguments).join(' ');
  postMessage({cmd: 'alert', text: text, threadId: selfThreadId});
}
var err = threadPrintErr;
this.alert = threadAlert;

// When using postMessage to send an object, it is processed by the structured clone algorithm.
// The prototype, and hence methods, on that object is then lost. This function adds back the lost prototype.
// This does not work with nested objects that has prototypes, but it suffices for WasmSourceMap and WasmOffsetConverter.
function resetPrototype(constructor, attrs) {
  var object = Object.create(constructor.prototype);
  for (var key in attrs) {
    if (attrs.hasOwnProperty(key)) {
      object[key] = attrs[key];
    }
  }
  return object;
}

Module['instantiateWasm'] = function(info, receiveInstance) {
  // Instantiate from the module posted from the main thread.
  // We can just use sync instantiation in the worker.
  var instance = new WebAssembly.Instance(Module['wasmModule'], info);
  // We don't need the module anymore; new threads will be spawned from the main thread.
  Module['wasmModule'] = null;
  receiveInstance(instance); // The second 'module' parameter is intentionally null here, we don't need to keep a ref to the Module object from here.
  return instance.exports;
};


this.onmessage = function(e) {
  try {
    if (e.data.cmd === 'load') { // Preload command that is called once per worker to parse and load the Emscripten code.

      // Initialize the global "process"-wide fields:
      Module['DYNAMIC_BASE'] = e.data.DYNAMIC_BASE;
      Module['DYNAMICTOP_PTR'] = e.data.DYNAMICTOP_PTR;

      // Module and memory were sent from main thread
      Module['wasmModule'] = e.data.wasmModule;
      Module['wasmMemory'] = e.data.wasmMemory;
      Module['buffer'] = Module['wasmMemory'].buffer;

      Module['ENVIRONMENT_IS_PTHREAD'] = true;

      if (typeof e.data.urlOrBlob === 'string') {
        importScripts(e.data.urlOrBlob);
      } else {
        var objectUrl = URL.createObjectURL(e.data.urlOrBlob);
        importScripts(objectUrl);
        URL.revokeObjectURL(objectUrl);
      }
      PThread = Module['PThread'];
      HEAPU32 = Module['HEAPU32'];
      postMessage({ cmd: 'loaded' });
    } else if (e.data.cmd === 'objectTransfer') {
      PThread.receiveObjectTransfer(e.data);
    } else if (e.data.cmd === 'run') { // This worker was idle, and now should start executing its pthread entry point.
      __performance_now_clock_drift = performance.now() - e.data.time; // Sync up to the clock of the main thread.
      threadInfoStruct = e.data.threadInfoStruct;
      Module['__register_pthread_ptr'](threadInfoStruct, /*isMainBrowserThread=*/0, /*isMainRuntimeThread=*/0); // Pass the thread address inside the asm.js scope to store it for fast access that avoids the need for a FFI out.
      selfThreadId = e.data.selfThreadId;
      parentThreadId = e.data.parentThreadId;
      // Establish the stack frame for this thread in global scope
      // The stack grows downwards
      var max = e.data.stackBase;
      var top = e.data.stackBase + e.data.stackSize;
      // Also call inside JS module to set up the stack frame for this pthread in JS module scope
      Module['establishStackSpaceInJsModule'](top, max);
      Module['_emscripten_tls_init']();
      PThread.receiveObjectTransfer(e.data);
      PThread.setThreadStatus(Module['_pthread_self'](), 1/*EM_THREAD_STATUS_RUNNING*/);

      if (!USE_HOST_BINDINGS) {
        // Close all socket streams opened by the previous thread.
        for (let i = 3; i < FS.streams.length; i++) {
          // No `if` as only socket streams can be opened on side threads.
          FS.closeStream(i);
        }
      }

      try {
        // pthread entry points are always of signature 'void *ThreadMain(void *arg)'
        // Native codebases sometimes spawn threads with other thread entry point signatures,
        // such as void ThreadMain(void *arg), void *ThreadMain(), or void ThreadMain().
        // That is not acceptable per C/C++ specification, but x86 compiler ABI extensions
        // enable that to work. If you find the following line to crash, either change the signature
        // to "proper" void *ThreadMain(void *arg) form, or try linking with the Emscripten linker
        // flag -s EMULATE_FUNCTION_POINTER_CASTS=1 to add in emulation for this x86 ABI extension.
        var result = Module['dynCall_ii'](e.data.start_routine, e.data.arg);


      } catch(e) {
        if (e === 'Canceled!') {
          PThread.threadCancel();
          return;
        } else if (e == 'unwind') {
          return;
        } else {
          // If below two conditions are false then thread will be properly
          // marked as exited by PThread.threadExit(result) without race condition
          // with thread which may wait on futex (e.g. calling pthread_join()).
          if (noExitRuntime || !(e instanceof Module['ExitStatus'])) {
            Atomics.store(HEAPU32, (threadInfoStruct + 4 /*C_STRUCTS.pthread.threadExitCode*/ ) >> 2, (e instanceof Module['ExitStatus']) ? e.status : -2 /*A custom entry specific to Emscripten denoting that the thread crashed.*/);
            Atomics.store(HEAPU32, (threadInfoStruct + 0 /*C_STRUCTS.pthread.threadStatus*/ ) >> 2, 1); // Mark the thread as no longer running.
            Module['_emscripten_futex_wake'](threadInfoStruct + 0 /*C_STRUCTS.pthread.threadStatus*/, 0x7FFFFFFF/*INT_MAX*/); // Wake all threads waiting on this thread to finish.
            if (!(e instanceof Module['ExitStatus'])) throw e;
          } else {
            // as we cought exception result is 'undefined'
            result = e.status;
          }
        }
      }
      // The thread might have finished without calling pthread_exit(). If so, then perform the exit operation ourselves.
      // (This is a no-op if explicit pthread_exit() had been called prior.)
      if (!noExitRuntime) PThread.threadExit(result);
    } else if (e.data.cmd === 'cancel') { // Main thread is asking for a pthread_cancel() on this thread.
      if (threadInfoStruct) {
        PThread.threadCancel();
      }
    } else if (e.data.target === 'setimmediate') {
      // no-op
    } else if (e.data.cmd === 'processThreadQueue') {
      if (threadInfoStruct) { // If this thread is actually running?
        Module['_emscripten_current_thread_process_queued_calls']();
      }
    } else {
      err('worker.js received unknown command ' + e.data.cmd);
      console.error(e.data);
    }
  } catch(e) {
    console.error('worker.js onmessage() captured an uncaught exception: ' + e);
    console.error(e.stack);
    throw e;
  }
};

// Node.js support
if (typeof process === 'object' && typeof process.versions === 'object' && typeof process.versions.node === 'string') {
  // Create as web-worker-like an environment as we can.
  self = {
    location: {
      href: __filename
    }
  };

  var onmessage = this.onmessage;

  var nodeWorkerThreads = require('worker_threads');

  Worker = nodeWorkerThreads.Worker;

  var parentPort = nodeWorkerThreads.parentPort;

  parentPort.on('message', function(data) {
    onmessage({ data: data });
  });

  var nodeFS = require('fs');

  var nodeRead = function(filename) {
    return nodeFS.readFileSync(filename, 'utf8');
  };

  function globalEval(x) {
    global.require = require;
    global.Module = Module;
    eval.call(null, x);
  }

  importScripts = function(f) {
    globalEval(nodeRead(f));
  };

  postMessage = function(msg) {
    parentPort.postMessage(msg);
  };

  if (typeof performance === 'undefined') {
    performance = {
      now: function() {
        return Date.now();
      }
    };
  }
}


