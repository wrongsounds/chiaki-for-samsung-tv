// On-screen controller served at /pad (see httpd.cc). Plain ES5, multitouch.
#pragma once
static const char kPadPage[] = R"HTML(<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="color-scheme" content="dark"><meta name="apple-mobile-web-app-capable" content="yes">
<title>Chiaki · Mando</title>
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
[hidden]{display:none!important}
html,body{height:100%;overflow:hidden;background:#04060c;color:#f4f7ff;font:16px/1.4 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif}
#gate{height:100%;overflow:auto;padding:18px 16px;background:radial-gradient(900px 600px at 100% -10%,rgba(0,112,209,.45),transparent 60%)}
#gate .in{max-width:520px;margin:0 auto}
#gate header{display:flex;align-items:center;font-size:22px;font-weight:300;margin:6px 0 18px}#gate header b{font-weight:700;color:#53a8ff;margin-left:6px}
.logo{width:40px;height:40px;border-radius:11px;background:linear-gradient(180deg,#2a8cf0,#0070d1);display:flex;align-items:center;justify-content:center;margin-right:12px}
.card{background:rgba(255,255,255,.08);border-radius:26px;padding:22px}
#gate h1{margin-bottom:12px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#53a8ff;font-weight:600}#gate p{color:#c3cae0;font-weight:300;margin-bottom:14px}
#code{width:100%;border:0;border-radius:16px;background:rgba(255,255,255,.1);color:#fff;font-size:34px;letter-spacing:.4em;text-align:center;padding:12px 0 12px .4em;-webkit-user-select:text;user-select:text}
#err{color:#ffb3c4;margin-top:12px;font-size:15px;text-align:center}#err:empty{display:none}
#pad{position:fixed;top:env(safe-area-inset-top);left:env(safe-area-inset-left);right:env(safe-area-inset-right);bottom:env(safe-area-inset-bottom);touch-action:none}
.b{position:absolute;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.11);border-radius:999px;font-weight:600;font-size:4.4vmin}
.b.on{background:#0070d1}
.sh{top:3%;height:14%;width:13%;border-radius:3.5vmin}
.sm{top:4%;height:11%;width:10%;font-size:3.2vmin;font-weight:500}
.grp{position:absolute;width:40vmin;height:40vmin}
.grp .b{width:14vmin;height:14vmin;font-size:6.5vmin}
.n{left:13vmin;top:0}.s{left:13vmin;bottom:0}.w{left:0;top:13vmin}.e{right:0;top:13vmin}
.st{position:absolute;width:30vmin;height:30vmin;border-radius:50%;background:rgba(255,255,255,.07)}
.st i{position:absolute;left:8vmin;top:8vmin;width:14vmin;height:14vmin;border-radius:50%;background:rgba(255,255,255,.24)}
#status{position:absolute;left:0;right:0;top:19%;text-align:center;font-size:3.6vmin;color:#a4adc4;pointer-events:none}
#status.ok{color:#35c78f}
#rotate{display:none;position:fixed;top:0;left:0;right:0;bottom:0;background:#04060c;align-items:center;justify-content:center;text-align:center;padding:32px;font-size:20px;font-weight:300;z-index:9}
@media (orientation:portrait){body.playing #rotate{display:flex}}
#kbd{position:fixed;top:0;left:0;right:0;bottom:0;z-index:10;overflow:auto;padding:calc(env(safe-area-inset-top) + 16px) 16px 16px;background:#04060c}
#kbd .card{max-width:520px;margin:0 auto}
#text{width:100%;border:0;border-radius:16px;background:rgba(255,255,255,.1);color:#fff;font-size:20px;padding:14px 16px;-webkit-user-select:text;user-select:text}
#kbd .row{display:flex;margin-top:12px}
#kbd button{flex:1;border:0;border-radius:999px;min-height:48px;font:600 16px/1 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;color:#fff;background:rgba(255,255,255,.12)}
#kbd button+button{margin-left:10px}#kbd #k-ok{background:#0070d1}
</style></head><body>
<div id="gate"><div class="in"><header><div class="logo"><svg width="24" height="24" viewBox="0 0 24 24" fill="#fff"><path d="M7 8h10a4 4 0 0 1 4 4v3a2.5 2.5 0 0 1-4.5 1.5L15 14.5H9L7.500 16.500A2.500 2.500 0 0 1 3 15v-3a4 4 0 0 1 4-4z"/></svg></div><span>Chiaki<b>for Samsung TV</b></span></header>
<div class="card"><h1 id="g-t"></h1><p id="g-p"></p><input id="code" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="····"><div id="err"></div></div></div></div>
<div id="rotate"></div>
<form id="kbd" hidden><div class="card"><input id="text" type="text" autocomplete="off" maxlength="500" enterkeyhint="done"><div class="row"><button type="button" id="k-no"></button><button type="submit" id="k-ok"></button></div></div></form>
<div id="pad" hidden>
 <div id="status"></div>
 <div class="b sh" data-t="l2" style="left:2%">L2</div><div class="b sh" data-b="256" style="left:16%">L1</div>
 <div class="b sh" data-b="512" style="right:16%">R1</div><div class="b sh" data-t="r2" style="right:2%">R2</div>
 <div class="b sm" data-b="8192" style="left:31%">Create</div><div class="b sm" data-b="16384" style="left:45%">Touchpad</div><div class="b sm" data-b="4096" style="right:31%">Options</div>
 <div class="b" data-b="32768" style="left:50%;margin-left:-6vmin;bottom:6%;width:12vmin;height:12vmin">PS</div>
 <div class="grp" style="left:3%;top:26%"><div class="b n" data-b="64">▲</div><div class="b s" data-b="128">▼</div><div class="b w" data-b="16">◀</div><div class="b e" data-b="32">▶</div></div>
 <div class="grp" style="right:3%;top:26%"><div class="b n" data-b="8" style="color:#6ee7b7">△</div><div class="b s" data-b="1" style="color:#93c5fd">✕</div><div class="b w" data-b="4" style="color:#f9a8d4">□</div><div class="b e" data-b="2" style="color:#fca5a5">○</div></div>
 <div class="st" id="ls" style="left:25%;bottom:4%"><i></i></div><div class="st" id="rs" style="right:25%;bottom:4%"><i></i></div>
 <div class="b" data-b="1024" style="left:2%;bottom:5%;width:12vmin;height:12vmin">L3</div><div class="b" data-b="2048" style="right:2%;bottom:5%;width:12vmin;height:12vmin">R3</div>
</div>
<script>
var L=/^es/i.test(navigator.language||'')?'es':'en';
var T={es:{t:'Mando en el móvil',p:'Escribe el código de cuatro cifras que ves en la tele.',bad:'No se pudo conectar. Revisa el código.',on:'Conectado',off:'Reconectando…',rot:'Pon el móvil en horizontal',kt:'Escribe aquí',ok:'Listo',no:'Cancelar'},
en:{t:'Phone controller',p:'Enter the four-digit code you see on the TV.',bad:'Could not connect. Check the code.',on:'Connected',off:'Reconnecting…',rot:'Turn your phone sideways',kt:'Type here',ok:'Done',no:'Cancel'}}[L];
function $(i){return document.getElementById(i)}
$('k-ok').textContent=T.ok;$('k-no').textContent=T.no;$('text').placeholder=T.kt;$('text').setAttribute('aria-label',T.kt);
var typing=0;
function kbd(open,text){clearTimeout(typing);
 if(!open){$('text').blur();$('kbd').hidden=true;return}
 reset();send(true);$('text').value=text||'';$('kbd').hidden=false;$('text').focus()}
function say(m){if(ws&&ws.readyState===1)ws.send(m)}
$('text').addEventListener('input',function(){clearTimeout(typing);typing=setTimeout(function(){say('kt'+$('text').value)},250)});
$('kbd').addEventListener('submit',function(e){e.preventDefault();var v=$('text').value;kbd(false);say('ka'+v)});
$('k-no').addEventListener('click',function(){kbd(false);say('kr')});
$('g-t').textContent=T.t;$('g-p').textContent=T.p;$('rotate').textContent=T.rot;
var code='',ws=null,everOpen=false,last='',lastAt=0,state={b:0,l2:0,r2:0,lx:0,ly:0,rx:0,ry:0};
try{code=sessionStorage.getItem('ct-code')||''}catch(e){}
function msg(){return [state.b,state.l2,state.r2,state.lx,state.ly,state.rx,state.ry].join(',')}
function send(force){if(!ws||ws.readyState!==1)return;var m=msg(),now=Date.now();if(!force&&m===last)return;last=m;lastAt=now;ws.send(m)}
function connect(){
 var s=new WebSocket('ws://'+location.host+'/ws?code='+code);ws=s;
 s.onopen=function(){everOpen=true;try{sessionStorage.setItem('ct-code',code)}catch(e){}$('gate').hidden=true;$('pad').hidden=false;document.body.className='playing';$('status').textContent=T.on;$('status').className='ok';send(true)};
 s.onmessage=function(e){var m;try{m=JSON.parse(e.data)}catch(x){return}if(m&&typeof m.k==='boolean')kbd(m.k,m.t)};
 s.onclose=function(){if(ws!==s)return;ws=null;kbd(false);
  if(!everOpen){$('err').textContent=T.bad;try{sessionStorage.removeItem('ct-code')}catch(e){}$('code').value='';return}
  $('status').textContent=T.off;$('status').className='';setTimeout(function(){if(!ws&&!document.hidden)connect()},1500)};
}
setInterval(function(){if(Date.now()-lastAt>=150)send(true)},100);
$('code').addEventListener('input',function(){var v=this.value.replace(/\D/g,'');this.value=v;$('err').textContent='';if(v.length===4){code=v;this.blur();connect()}});
document.addEventListener('visibilitychange',function(){if(document.hidden){reset();send(true)}else if(everOpen&&!ws)connect()});

var sticks={},held=[];
function reset(){sticks={};state={b:0,l2:0,r2:0,lx:0,ly:0,rx:0,ry:0};paint([]);knob('ls',0,0);knob('rs',0,0)}
function paint(list){held.forEach(function(e){if(list.indexOf(e)<0)e.classList.remove('on')});list.forEach(function(e){e.classList.add('on')});
 if(list.length>held.length&&navigator.vibrate)navigator.vibrate(12);held=list}
function knob(id,x,y){var k=$(id).firstChild;k.style.transform='translate('+(x*45)+'%,'+(y*45)+'%)'}
function stick(id,t){var r=$(id).getBoundingClientRect(),h=r.width/2;var x=(t.clientX-r.left-h)/(h*.8),y=(t.clientY-r.top-h)/(h*.8),d=Math.sqrt(x*x+y*y);if(d>1){x/=d;y/=d}
 knob(id,x,y);var p=id==='ls'?'l':'r';state[p+'x']=Math.round(x*32767);state[p+'y']=Math.round(y*32767)}
function touch(ev){
 ev.preventDefault();
 var alive={},on=[],b=0,l2=0,r2=0,i,t,el;
 if(ev.type==='touchstart')for(i=0;i<ev.changedTouches.length;i++){t=ev.changedTouches[i];el=t.target.closest?t.target.closest('.st'):null;if(el)sticks[t.identifier]=el.id}
 for(i=0;i<ev.touches.length;i++){t=ev.touches[i];
  if(sticks[t.identifier]){alive[sticks[t.identifier]]=1;stick(sticks[t.identifier],t);continue}
  el=document.elementFromPoint(t.clientX,t.clientY);el=el&&el.closest?el.closest('.b'):null;if(!el)continue;on.push(el);
  if(el.getAttribute('data-b'))b|=+el.getAttribute('data-b');else if(el.getAttribute('data-t')==='l2')l2=255;else r2=255}
 if(!alive.ls){state.lx=0;state.ly=0;knob('ls',0,0)}
 if(!alive.rs){state.rx=0;state.ry=0;knob('rs',0,0)}
 if(ev.type==='touchend'||ev.type==='touchcancel')for(i=0;i<ev.changedTouches.length;i++)delete sticks[ev.changedTouches[i].identifier];
 state.b=b;state.l2=l2;state.r2=r2;paint(on);send(false)
}
['touchstart','touchmove','touchend','touchcancel'].forEach(function(n){$('pad').addEventListener(n,touch,{passive:false})});
if(code.length===4){connect()}else{$('code').focus()}
</script></body></html>)HTML";
