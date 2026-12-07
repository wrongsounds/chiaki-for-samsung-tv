// Phone page served by the TV on the local network (see httpd.cc).
// Plain ES5-friendly HTML so any phone browser can run it.
#pragma once
static const char kPhonePage[] = R"HTML(<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark">
<title>Chiaki for Samsung TV</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;min-height:100vh;color:#f4f7ff;font:16px/1.5 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;
background:radial-gradient(900px 600px at 100% -10%,rgba(0,112,209,.45),transparent 60%),#04060c}
main{max-width:520px;margin:0 auto;padding:18px 16px 48px}
header{display:flex;align-items:center;gap:12px;font-size:22px;font-weight:300;margin:6px 0 18px}
header b{font-weight:700;color:#53a8ff}
.logo{width:40px;height:40px;border-radius:11px;background:linear-gradient(180deg,#2a8cf0,#0070d1);display:flex;align-items:center;justify-content:center}
.card{background:rgba(255,255,255,.08);border-radius:26px;padding:22px;margin-bottom:16px}
h2{margin:0 0 12px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#53a8ff;font-weight:600}
p{margin:0 0 10px;color:#c3cae0;font-weight:300}
ol{margin:0 0 14px;padding-left:20px;color:#c3cae0;font-weight:300}li{margin-bottom:6px}
input,textarea{width:100%;border:0;border-radius:16px;background:rgba(255,255,255,.1);color:#f4f7ff;font:inherit;padding:14px}
input.code{text-align:center;font-size:34px;letter-spacing:.4em;padding:12px 0 12px .4em}
textarea{min-height:110px;resize:vertical;font-size:14px;word-break:break-all}
.btn{display:block;width:100%;min-height:52px;border:0;border-radius:999px;font:inherit;font-weight:600;color:#fff;text-align:center;text-decoration:none;line-height:52px;margin-top:12px;
background:linear-gradient(180deg,#2a8cf0,#0070d1)}
.btn.ghost{background:rgba(255,255,255,.12)}.btn:disabled{opacity:.45}
.msg{margin-top:12px;font-size:15px;text-align:center}.msg:empty{display:none}.err{color:#ffb3c4}.ok{color:#35c78f}
.step{display:flex;gap:12px;margin-top:22px;color:#e4e9f7}.step:first-of-type{margin-top:0}.step i{flex:0 0 28px;height:28px;border-radius:50%;background:#0070d1;font-style:normal;font-weight:600;font-size:15px;display:flex;align-items:center;justify-content:center}.step span{padding-top:2px}
textarea{margin-top:12px}.foot{margin:16px 4px 0;font-size:13px;text-align:center;color:#8f98b5}
</style></head><body><main>
<header><div class="logo"><svg width="24" height="24" viewBox="0 0 24 24" fill="#fff"><path d="M7 8h10a4 4 0 0 1 4 4v3a2.5 2.5 0 0 1-4.5 1.5L15 14.5H9L7.500 16.500A2.500 2.500 0 0 1 3 15v-3a4 4 0 0 1 4-4z"/></svg></div><span>Chiaki <b>for Samsung TV</b></span></header>

<section class="card" id="s-code">
<h2 id="t-code"></h2><p id="p-code"></p>
<input class="code" id="code" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="····">
<div class="msg err" id="e-code"></div>
</section>

<section id="s-main" hidden>
<div class="card" id="s-done" hidden><h2 id="t-done"></h2><p id="p-done"></p></div>
<div id="s-steps">
<div class="card">
<h2 id="t-psn"></h2>
<div class="step"><i>1</i><span id="l1"></span></div>
<a class="btn" id="sony" target="_blank" rel="noopener"></a>
<div class="step"><i>2</i><span id="l2"></span></div>
<div class="step"><i>3</i><span id="l3"></span></div>
<textarea id="red" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="https://…redirect?code=…"></textarea>
<button class="btn" id="send"></button>
<div class="msg" id="m"></div>
</div>
<p class="foot" id="p-note"></p>
</div>
</section>
</main>
<script>
var L=/^es/i.test(navigator.language||'')?'es':'en';
var T={es:{tc:'Conectar con la tele',pc:'Escribe el código de cuatro cifras que ves en la tele.',bad:'Código incorrecto.',lock:'Demasiados intentos. Espera un minuto.',lost:'No se encuentra la tele.',
psn:'Sesión PSN',note:'Tu contraseña solo la ve Sony.',l1:'Inicia sesión en la página de Sony.',l2:'Al terminar sale una página en blanco: copia su dirección.',l3:'Pégala aquí y envíala.',
sony:'Abrir Sony',send:'Enviar a la tele',need:'Pega primero la dirección.',sending:'Enviando…',td:'Listo',pd:'La tele ya tiene tu sesión. Puedes cerrar esta página.'},
en:{tc:'Connect to the TV',pc:'Enter the four-digit code you see on the TV.',bad:'Wrong code.',lock:'Too many attempts. Wait a minute.',lost:'Cannot reach the TV.',
psn:'PSN session',note:'Only Sony sees your password.',l1:'Sign in on the Sony page.',l2:'A blank page opens when you finish: copy its address.',l3:'Paste it here and send it.',
sony:'Open Sony',send:'Send to the TV',need:'Paste the address first.',sending:'Sending…',td:'Done',pd:'The TV has your session. You can close this page.'}}[L];
document.documentElement.lang=L;
function $(i){return document.getElementById(i)}
$('t-code').textContent=T.tc;$('p-code').textContent=T.pc;$('p-note').textContent=T.note;$('l1').textContent=T.l1;$('l2').textContent=T.l2;$('l3').textContent=T.l3;
$('sony').textContent=T.sony;$('send').textContent=T.send;$('t-psn').textContent=T.psn;$('t-done').textContent=T.td;$('p-done').textContent=T.pd;
var code=sessionStorage.getItem('ct-code')||'',seq=-1,poll=null;
function api(path,body){var o={method:body==null?'GET':'POST',headers:{'X-Code':code},cache:'no-store'};if(body!=null)o.body=body;return fetch(path,o).then(function(r){return r.json()})}
function enter(){api('/api/status').then(function(j){
 if(!j.ok){if(j.error==='locked'){$('e-code').textContent=T.lock}else if(code){$('e-code').textContent=T.bad}sessionStorage.removeItem('ct-code');return}
 sessionStorage.setItem('ct-code',code);$('s-code').hidden=true;$('s-main').hidden=false;apply(j.info||{});if(!poll)poll=setInterval(tick,1500);
}).catch(function(){$('e-code').textContent=T.lost})}
function apply(i){$('s-done').hidden=!i.loggedIn;$('s-steps').hidden=!!i.loggedIn;if(i.psnUrl)$('sony').href=i.psnUrl;
 if(i.seq>seq&&seq>=0&&i.result){$('send').disabled=false;$('m').className='msg '+(i.result.ok?'ok':'err');$('m').textContent=i.result.ok?'':(i.result.msg||'Error');if(i.result.ok)$('red').value=''}
 seq=i.seq==null?0:i.seq}
function tick(){api('/api/status').then(function(j){if(j.ok)apply(j.info||{})}).catch(function(){})}
$('code').addEventListener('input',function(){var v=this.value.replace(/\D/g,'');this.value=v;$('e-code').textContent='';if(v.length===4){code=v;enter()}});
$('send').addEventListener('click',function(){var v=$('red').value.trim();if(!v){$('m').className='msg err';$('m').textContent=T.need;return}
 $('send').disabled=true;$('m').className='msg';$('m').textContent=T.sending;
 api('/api/psn',v).then(function(j){if(!j.ok){$('send').disabled=false;$('m').className='msg err';$('m').textContent=j.error==='locked'?T.lock:T.bad}}).catch(function(){$('send').disabled=false;$('m').className='msg err';$('m').textContent=T.lost})});
if(code){enter()}else{$('code').focus()}
</script></body></html>)HTML";
