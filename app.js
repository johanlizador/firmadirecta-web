import {PeerSession,makeInvite,inviteHash,readInvite} from './peer-session.mjs?v=2.0.0';
import {downloadAndOpen,validRemote} from './temporary-storage.mjs?v=1.1.0';
import {saveCompatiblePdf} from './pdf-export.mjs?v=1.0.1';
import * as pdfjs from './vendor/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs',import.meta.url).href;
const $ = id => document.getElementById(id);
const {PDFDocument,StandardFonts,rgb,degrees} = window.PDFLib;
const MAX_FILE=30*1024*1024, MAX_PAGES=60, MAX_FIELDS=80, LONG_LINK_LIMIT=120000, EMBED_SOURCE_LIMIT=220000, UNPACK_LIMIT=350000;
const LOCAL_TEST=['localhost','127.0.0.1'].includes(location.hostname);
const TYPES={signature:'Firma',name:'Nombre',id:'Cédula',date:'Fecha',text:'Texto'};
const SIZES={signature:[.33,.085],name:[.32,.040],id:[.26,.040],date:[.23,.040],text:[.33,.045]};
const state={kind:null,letter:null,bytes:null,pdf:null,filename:'Documento.pdf',fields:[],tool:null,selected:null,values:new Map(),request:null,signed:null,activeField:null,strokes:[]};
let timer, renderRun=0;
const screens=['home','letter','editor','live-host','live-guest','signer','done','fatal'];
let live=null,liveInvite=null,liveOriginal=null,liveResult=null,liveSending=false,guestConnecting=false;
function show(screen){screens.forEach(id=>$(id).hidden=id!==screen);window.scrollTo(0,0)}
function toast(msg){const dialog=document.querySelector('dialog[open]');const target=dialog?.querySelector('.dialog-status')||$('toast');target.textContent=msg;target.hidden=false;clearTimeout(timer);timer=setTimeout(()=>target.hidden=true,4800)}
function busy(msg){$('busy-text').textContent=msg;$('busy').hidden=false}
function unbusy(){$('busy').hidden=true}
function clamp(x,a,b){return Math.min(b,Math.max(a,x))}
function localDate(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function prettyDate(s){if(!s)return ''; const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString('es-VE',{year:'numeric',month:'long',day:'numeric'})}
function safeFilename(s){return (s||'Documento').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,110)}
function signedName(){return safeFilename(state.filename.replace(/\.pdf$/i,''))+'_firmado.pdf'}
function download(bytes,name){const blob=new Blob([bytes],{type:'application/pdf'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
function resetValues(){state.values=new Map();state.signed=null;$('consent').checked=false}
function pageBase(){return location.href.split('#')[0].split('?')[0]}
function newField(type,page,x,y,w,h){const [sw,sh]=SIZES[type];w=w??sw;h=h??sh;return {id:crypto.randomUUID?.()??Math.random().toString(36).slice(2),type,page,x:clamp(x,0,1-w),y:clamp(y,0,1-h),w,h}}
function setTool(type){state.tool=type;document.querySelectorAll('[data-tool]').forEach(el=>el.classList.toggle('active',el.dataset.tool===type));document.querySelectorAll('#editor-doc .paper').forEach(el=>el.classList.toggle('placing',!!type));$('tool-status').textContent=type?`Pulsa sobre la página para colocar: ${TYPES[type]}.`:'Selecciona un campo para comenzar.'}
function escapeUnsupported(text,font){for(const c of text){if(c==='\n'||c==='\r'||c==='\t')continue;try{font.encodeText(c)}catch{throw new Error('La carta contiene caracteres no compatibles con la fuente PDF: '+c+'. Puedes quitarlos o cargar un PDF ya preparado.')}}}
function wrapLines(text,font,size,width){const lines=[];for(const para of text.replace(/\r/g,'').replace(/\t/g,' ').split('\n')){if(!para.trim()){lines.push('');continue}let line='';for(const word of para.trim().split(/\s+/)){const next=line?line+' '+word:word;if(font.widthOfTextAtSize(next,size)<=width){line=next;continue}if(line){lines.push(line);line=''}let rest='';for(const ch of word){if(rest&&font.widthOfTextAtSize(rest+ch,size)>width){lines.push(rest);rest=''}rest+=ch}line=rest}lines.push(line)}return lines}
async function makeLetter(letter){
 const doc=await PDFDocument.create();const font=await doc.embedFont(StandardFonts.TimesRoman);const bold=await doc.embedFont(StandardFonts.TimesRomanBold);
 const W=595.28,H=841.89,M=66, body=12.5, lead=18;let p=doc.addPage([W,H]),y=H-M;
 const title=letter.title.trim(), date=[letter.city.trim(),prettyDate(letter.date)].filter(Boolean).join(', ');
 escapeUnsupported([title,date,letter.body,letter.person].join('\n'),font);
 const dark=rgb(.12,.16,.15);
 function next(){p=doc.addPage([W,H]);y=H-M}
 for(const line of wrapLines(date,font,11,W-2*M)){p.drawText(line,{x:W-M-font.widthOfTextAtSize(line,11),y,size:11,font,color:dark});y-=15}
 y-=34;
 for(const line of wrapLines(title,bold,15,W-2*M)){p.drawText(line,{x:(W-bold.widthOfTextAtSize(line,15))/2,y,size:15,font:bold,color:dark});y-=21}
 y-=21;
 for(const line of wrapLines(letter.body,font,body,W-2*M)){if(y<M+lead)next();if(line)p.drawText(line,{x:M,y,size:body,font,color:dark});y-=lead}
 y-=26;if(y<M+120)next();
 p.drawText('Atentamente,',{x:M,y,size:body,font,color:dark});y-=17;
 const boxHeight=63,boxBottom=y-boxHeight;
 p.drawLine({start:{x:M,y:boxBottom-3},end:{x:M+220,y:boxBottom-3},thickness:.5,color:rgb(.3,.35,.32)});
 if(letter.person){let yy=boxBottom-20;for(const line of wrapLines(letter.person,font,11,300)){p.drawText(line,{x:M,y:yy,size:11,font,color:dark});yy-=14}}
 const field=newField('signature',doc.getPageCount()-1,M/W,(H-y)/H,220/W,boxHeight/H);
 doc.setTitle(title);doc.setCreator('FirmaDirecta');
 // Fixed metadata makes the same letter render identically when recreated.
 doc.setCreationDate(new Date('2000-01-01T00:00:00Z'));doc.setModificationDate(new Date('2000-01-01T00:00:00Z'));
 return {bytes:await saveCompatiblePdf(doc,window.PDFLib),field};
}
async function openPDF(bytes){
 if(bytes.length>MAX_FILE)throw new Error('El PDF supera el límite de 30 MB.');
 const task=pdfjs.getDocument({data:bytes.slice(),cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,isEvalSupported:false,useSystemFonts:true,enableXfa:false});
 let pdf;try{pdf=await task.promise}catch(e){throw new Error('No se pudo abrir el PDF. Comprueba que no esté dañado ni protegido por contraseña.')}
 if(pdf.numPages>MAX_PAGES){await pdf.destroy();throw new Error('El documento supera el límite de 60 páginas.')}
 // Reject encrypted files and ones that cannot be rewritten before the signer begins.
 try{await PDFDocument.load(bytes)}catch(e){await pdf.destroy();throw new Error('Este PDF está protegido o no puede modificarse. Usa una copia sin protección.')}
 if(state.pdf)await state.pdf.destroy();state.pdf=pdf;state.bytes=bytes;
}
async function readFile(file){if(!file)throw new Error('Selecciona un PDF.');if(file.size>MAX_FILE)throw new Error('El PDF supera el límite de 30 MB.');return new Uint8Array(await file.arrayBuffer())}
// Use a real touchend for signing controls: this also avoids browsers that
// suppress the compatibility click immediately after a canvas drawing gesture.
function touchButton(el){
 let start=null;
 el.addEventListener('touchstart',e=>{const t=e.changedTouches[0];start={x:t.clientX,y:t.clientY,id:t.identifier}},{passive:true});
 el.addEventListener('touchcancel',()=>start=null,{passive:true});
 el.addEventListener('touchend',e=>{const t=[...e.changedTouches].find(t=>t.identifier===start?.id);if(t&&Math.hypot(t.clientX-start.x,t.clientY-start.y)<15&&!el.disabled){e.preventDefault();el.click()}start=null},{passive:false});
}
function applyFieldRect(el,f){Object.assign(el.style,{left:(f.x*100)+'%',top:(f.y*100)+'%',width:(f.w*100)+'%',height:(f.h*100)+'%'})}
function fieldEl(f,mode){
 const el=document.createElement('button');el.type='button';el.className='field';el.dataset.field=f.id;el.setAttribute('aria-label',TYPES[f.type]+' · página '+(f.page+1));applyFieldRect(el,f);
 const val=state.values.get(f.id);
 if(mode==='sign'&&val){el.classList.add('completed');if(f.type==='signature'){const img=document.createElement('img');img.src=val;img.alt='Firma dibujada';el.append(img)}else{const s=document.createElement('span');s.className='value';s.textContent=val;el.append(s)}}
 else{const label=document.createElement('span');label.textContent=(f.type==='signature'?'✒ ':'')+(mode==='sign'?(f.type==='signature'?'Toca para firmar':'Toca: '+TYPES[f.type]):TYPES[f.type]);el.append(label)}
 if(mode==='editor'){
  if(state.selected===f.id)el.classList.add('selected');
  const handle=document.createElement('span');handle.className='resize';handle.setAttribute('aria-hidden','true');el.append(handle);
  el.addEventListener('pointerdown',e=>dragField(e,el,f,e.target===handle));
  el.addEventListener('click',e=>e.stopPropagation());
  el.addEventListener('keydown',e=>{const delta={ArrowLeft:[-.008,0],ArrowRight:[.008,0],ArrowUp:[0,-.008],ArrowDown:[0,.008]}[e.key];if(!delta)return;e.preventDefault();if(e.shiftKey){f.w=clamp(f.w+delta[0],.09,1-f.x);f.h=clamp(f.h+delta[1],.026,1-f.y)}else{f.x=clamp(f.x+delta[0],0,1-f.w);f.y=clamp(f.y+delta[1],0,1-f.h)}applyFieldRect(el,f)});
 }else{el.addEventListener('click',()=>openValue(f));touchButton(el)}
 return el;
}
function selectField(f){state.selected=f.id;document.querySelectorAll('#editor-doc .field').forEach(el=>el.classList.toggle('selected',el.dataset.field===f.id));updateFieldList()}
function dragField(e,el,f,resize){
 if(e.button!==0&&e.pointerType==='mouse')return;e.preventDefault();e.stopPropagation();selectField(f);setTool(null);
 const rect=el.parentElement.getBoundingClientRect(),start=[e.clientX,e.clientY,f.x,f.y,f.w,f.h];el.setPointerCapture(e.pointerId);
 function move(ev){const dx=(ev.clientX-start[0])/rect.width,dy=(ev.clientY-start[1])/rect.height;if(resize){f.w=clamp(start[4]+dx,.09,1-f.x);f.h=clamp(start[5]+dy,.026,1-f.y)}else{f.x=clamp(start[2]+dx,0,1-f.w);f.y=clamp(start[3]+dy,0,1-f.h)}applyFieldRect(el,f)}
 function end(){el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',end);el.removeEventListener('pointercancel',end)}
 el.addEventListener('pointermove',move);el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end)
}
function paintFields(mode){const target=$(mode==='editor'?'editor-doc':'sign-doc');target.querySelectorAll('.field').forEach(e=>e.remove());for(const f of state.fields){const paper=target.querySelector(`.paper[data-page="${f.page}"]`);if(paper)paper.append(fieldEl(f,mode))}}
function updateFieldList(){
 $('field-count').textContent=state.fields.length;const list=$('field-list');list.replaceChildren();
 if(!state.fields.length){const p=document.createElement('p');p.className='muted small';p.textContent='Todavía no hay campos.';list.append(p)}
 for(const f of state.fields){const row=document.createElement('div');row.className='field-row'+(state.selected===f.id?' selected':'');const btn=document.createElement('button');btn.textContent=TYPES[f.type];const sm=document.createElement('small');sm.textContent='Página '+(f.page+1);btn.append(sm);btn.onclick=()=>{selectField(f);$('editor-doc').querySelector(`[data-field="${f.id}"]`)?.scrollIntoView({behavior:'smooth',block:'center'})};const del=document.createElement('button');del.className='icon-button';del.textContent='×';del.setAttribute('aria-label','Eliminar '+TYPES[f.type]);del.onclick=()=>{state.fields=state.fields.filter(x=>x.id!==f.id);if(state.selected===f.id)state.selected=null;updateFieldList();paintFields('editor')};row.append(btn,del);list.append(row)}
}
async function renderDoc(mode){
 const run=++renderRun,target=$(mode==='editor'?'editor-doc':'sign-doc');target.replaceChildren();target.hidden=false;
 for(let i=0;i<state.pdf.numPages;i++){
  if(run!==renderRun)return;const page=await state.pdf.getPage(i+1);const viewport=page.getViewport({scale:1});const block=document.createElement('div');block.className='paper-block';const pager=document.createElement('div');pager.className='page-label';pager.textContent=`Página ${i+1} de ${state.pdf.numPages}`;const paper=document.createElement('div');paper.className='paper';paper.dataset.page=i;paper.style.aspectRatio=viewport.width+'/'+viewport.height;
  const canvas=document.createElement('canvas');const pixelBudget=Math.min(1920000,16000000/state.pdf.numPages);const scale=Math.min(2,1200/viewport.width,1600/viewport.height,Math.sqrt(pixelBudget/(viewport.width*viewport.height)));const view=page.getViewport({scale});canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);canvas.setAttribute('aria-label','Documento, página '+(i+1));paper.append(canvas);block.append(pager,paper);target.append(block);
  if(mode==='editor'){paper.classList.toggle('placing',!!state.tool);paper.addEventListener('click',e=>{if(!state.tool||e.target.closest('.field'))return;if(state.fields.length>=MAX_FIELDS){toast('Límite de 80 campos.');return}const r=paper.getBoundingClientRect();const [w,h]=SIZES[state.tool];const f=newField(state.tool,i,(e.clientX-r.left)/r.width-w/2,(e.clientY-r.top)/r.height-h/2);state.fields.push(f);state.selected=f.id;setTool(null);updateFieldList();paintFields('editor')})}
  for(const f of state.fields.filter(f=>f.page===i))paper.append(fieldEl(f,mode));
  await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
 }
}
async function editorStart(kind,bytes,name,fields=[]){
 busy('Preparando el PDF…');try{await openPDF(bytes);state.kind=kind;state.filename=name;state.fields=fields;state.selected=null;resetValues();$('editor-name').textContent=name;show('editor');setTool(null);updateFieldList();await renderDoc('editor')}finally{unbusy()}
}
function from64(s){if(!/^[A-Za-z0-9_-]+$/.test(s))throw new Error('El enlace no es válido.');const raw=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(raw,c=>c.charCodeAt(0))}
async function unpack(token){if(token.length>LONG_LINK_LIMIT)throw new Error('El enlace es demasiado largo.');let bytes=from64(token.slice(2));if(token.startsWith('g.')){if(typeof DecompressionStream!=='function')throw new Error('Actualiza tu navegador para abrir este enlace.');const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();const chunks=[];let n=0;while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>UNPACK_LIMIT){await reader.cancel();throw new Error('El enlace contiene demasiados datos.')}chunks.push(value)}bytes=new Uint8Array(n);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.length}}else if(!token.startsWith('j.'))throw new Error('Formato de enlace no compatible.');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
async function hash(bytes){if(!crypto.subtle)throw new Error('Abre la aplicación desde HTTPS o localhost.');const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')}
function validRequest(r){
 if(!r||r.v!==1||!['letter','pdf','embedded','remote'].includes(r.kind)||typeof r.filename!=='string'||r.filename.length>130||!Array.isArray(r.fields)||!r.fields.length||r.fields.length>MAX_FIELDS)throw new Error('La solicitud de firma es inválida.');
 const ids=new Set();for(const f of r.fields){if(!f||typeof f.id!=='string'||!/^[-a-zA-Z0-9]{1,80}$/.test(f.id)||ids.has(f.id)||!Object.hasOwn(TYPES,f.type)||!Number.isInteger(f.page)||f.page<0||f.page>=MAX_PAGES||![f.x,f.y,f.w,f.h].every(Number.isFinite)||f.x<0||f.y<0||f.w<.01||f.h<.01||f.x+f.w>1.000001||f.y+f.h>1.000001)throw new Error('Hay campos inválidos en la solicitud.');ids.add(f.id)}
 if(!r.fields.some(f=>f.type==='signature'))throw new Error('No hay un campo de firma.');
 if(r.kind!=='letter'&&!/^[a-f0-9]{64}$/.test(r.sha||''))throw new Error('Falta la huella del PDF.');
 if(r.kind==='letter'){const l=r.letter;if(!l||!['title','city','date','body','person'].every(k=>typeof l[k]==='string')||l.body.length>10000||l.title.length>120||l.city.length>70||l.person.length>100||!(l.date===''||/^\d{4}-\d{2}-\d{2}$/.test(l.date))||!l.title.trim()||!l.body.trim())throw new Error('La carta no es válida.')}
 if(r.kind==='embedded'&&(typeof r.payload!=='string'||r.payload.length>Math.ceil(EMBED_SOURCE_LIMIT*4/3)+4||!/^[-A-Za-z0-9_]+$/.test(r.payload)))throw new Error('El PDF incluido en el enlace es inválido.');
 if(r.kind==='remote')validRemote(r.remote,LOCAL_TEST);
 return r;
}
async function requestLink(){
 if(!state.fields.some(f=>f.type==='signature')){toast('Coloca al menos un campo de firma.');return}
 if(liveSending)return;
 busy('Conectando con el servicio de salas…');
 let session;
 try{
  live?.close();live=null;liveResult=null;
  liveOriginal={meta:{v:1,kind:'pdf',filename:state.filename,fields:state.fields.map(f=>({...f}))},bytes:state.bytes.slice()};
  const invite=makeInvite(),url=pageBase()+inviteHash(invite);
  $('live-host-file').textContent=state.filename;$('live-link').textContent=url;
  $('live-host-transfer').hidden=true;$('live-result').hidden=true;$('live-invite').hidden=false;$('live-retry-original').hidden=true;
  $('live-host-status').textContent='Esperando al firmante…';$('live-host-reconnect').hidden=true;
  $('live-copy').onclick=async()=>{try{await navigator.clipboard.writeText(url);toast('Enlace copiado.')}catch{toast('Selecciona y copia el enlace manualmente.')}};
  $('live-wa').onclick=()=>window.open('https://wa.me/?text='+encodeURIComponent('Hola, abre este enlace para revisar y firmar el documento desde tu teléfono.\n\n'+url),'_blank','noopener,noreferrer');
  session=new PeerSession('host',invite,{
   status:liveHostStatus,
   progress:p=>liveProgress('live-host',p),
   connected:({hasOriginal})=>{
    $('live-host-reconnect').hidden=true;$('live-retry-original').hidden=true;
    if(liveResult)return;
    if(hasOriginal){liveHostStatus('Documento recibido. Esperando la firma…');return}
    liveHostStatus('Firmante conectado. Enviando PDF…');if(!liveSending)sendOriginal();
   },
   disconnected:()=>{if(!liveResult){liveHostStatus('Firmante desconectado. Esperando que vuelva a abrir el enlace…');$('live-retry-original').hidden=true;}},
   error:m=>{liveHostStatus(m);if(!liveResult&&!session.ready)$('live-host-reconnect').hidden=false},
   file:async(direction,metadata,bytes)=>{
    if(direction!=='signed')throw Error('El documento recibido no es el esperado.');
    const doc=await PDFDocument.load(bytes);if(doc.getPageCount()!==state.pdf.numPages)throw Error('El número de páginas del PDF firmado no coincide.');
    const check=await pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false}).promise;try{if(check.numPages!==state.pdf.numPages)throw Error('PDF firmado inválido.')}finally{await check.destroy()}
    liveResult=bytes;$('live-host-status').textContent='Documento firmado recibido.';$('live-result').hidden=false;$('live-invite').hidden=true;$('live-retry-original').hidden=true;$('live-host-reconnect').hidden=true;
    toast('Documento firmado recibido. Descárgalo para guardarlo.');
   },
   ack:direction=>{if(direction==='original'&&!liveResult){liveHostStatus('Documento recibido. Esperando la firma…');$('live-retry-original').hidden=true}}
  });
  live=session;await session.start();
  show('live-host');
  if(LOCAL_TEST)toast('Esta URL local solo funciona en esta computadora. Publica el sitio para compartirlo.');
 }catch(e){session?.close();if(live===session)live=null;toast(e.message)}finally{unbusy()}
}
function liveProgress(which,p){
 const percent=Math.min(100,Math.floor(p.done/p.total*100));
 $(which+'-transfer').hidden=false;$(which+'-progress').value=percent;
 $(which+'-progress-label').textContent=(p.direction==='original'?(which==='live-guest'?'Recibiendo PDF':'Enviando PDF'):(which==='live-host'?'Recibiendo PDF firmado':'Enviando PDF firmado'))+' · '+percent+'%';
}
function liveHostStatus(s){if(!liveResult)$('live-host-status').textContent=s;}
function liveGuestStatus(s){$('live-guest-status').textContent=s;if(!$('signer').hidden)$('live-sign-status').textContent=s;}
async function sendOriginal(){
 if(!live||!liveOriginal||liveSending||liveResult)return;
 liveSending=true;$('live-retry-original').hidden=true;
 try{await live.sendFile('original',liveOriginal.meta,liveOriginal.bytes);if(!liveResult)liveHostStatus('Documento recibido. Esperando la firma…')}
 catch(e){if(!liveResult){liveHostStatus(live?.ready?e.message:'Conexión interrumpida. Esperando que el firmante vuelva a conectarse…');$('live-retry-original').hidden=!live?.ready;}}
 finally{liveSending=false}
}
$('live-retry-original').onclick=sendOriginal;
$('live-host-reconnect').onclick=async()=>{const b=$('live-host-reconnect');b.disabled=true;try{await live.start();liveHostStatus('Esperando al firmante…');b.hidden=true}catch(e){liveHostStatus(e.message)}finally{b.disabled=false}};
$('live-download').onclick=()=>{if(liveResult)download(liveResult,signedName())};
$('live-close').onclick=()=>{if(!liveResult&&!confirm('¿Cerrar esta sala? El firmante perderá el acceso.'))return;live?.close();live=null;liveOriginal=null;liveResult=null;liveSending=false;show('editor')};
async function connectGuest(){
 if(guestConnecting||!live?.running)return;
 guestConnecting=true;$('live-guest-retry').hidden=true;
 try{await live.connect();if(!live.received.has('original'))liveGuestStatus('Conectado. Esperando el documento…')}
 catch(e){liveGuestStatus(e.message);if(!state.bytes)$('live-guest-retry').hidden=false}
 finally{guestConnecting=false}
}
function startLiveGuest(){
 try{
  liveInvite=readInvite(location.hash);show('live-guest');$('live-guest-transfer').hidden=true;$('live-guest-retry').hidden=true;
  live=new PeerSession('guest',liveInvite,{
   status:liveGuestStatus,progress:p=>liveProgress(p.direction==='signed'?'live-done':'live-guest',p),
   connected:()=>{if(!state.bytes)liveGuestStatus('Conectado. Recibiendo el documento…');else if(!state.signed)liveGuestStatus('Conexión recuperada. Puedes firmar.');},
   disconnected:()=>{if(state.signed){if(!sentToHost){$('done-message').textContent='Conexión interrumpida. Puedes descargar tu copia o volver a intentar el envío.';$('live-retry-signed').hidden=false;}}else if(state.bytes)liveGuestStatus('Conexión interrumpida. Puedes firmar y descargar tu copia igualmente.');else{liveGuestStatus('El remitente se desconectó. Pídele que mantenga la sala abierta.');$('live-guest-retry').hidden=false;}},
   error:m=>{liveGuestStatus(m);if(!state.bytes)$('live-guest-retry').hidden=false;},
   file:async(direction,metadata,bytes)=>{
    if(direction!=='original')throw Error('Paquete inesperado.');
    const req=validRequest({...metadata,kind:'pdf',v:1});
    await openPDF(bytes);state.request=req;state.fields=req.fields;state.filename=safeFilename(req.filename).replace(/\.pdf$/i,'')+'.pdf';state.kind='live';resetValues();
    $('sign-name').textContent=state.filename;$('sign-progress').textContent='0 de '+state.fields.length+' campos';$('sign-bottom').hidden=true;$('sign-file-needed').hidden=true;$('sign-doc').hidden=true;$('live-sign-banner').hidden=false;
    $('live-sign-status').textContent='Al confirmar, el PDF firmado se enviará al remitente.';show('signer');await signerReady();
   }
  });
  connectGuest();
 }catch(e){$('fatal-text').textContent=e.message;show('fatal')}
}
$('live-guest-retry').onclick=connectGuest;
$('live-guest-leave').onclick=()=>{live?.close();goHome()};
async function sendLiveSigned(){
 if(!live||!state.signed||liveSending)return;
 liveSending=true;$('live-retry-signed').hidden=true;$('done-message').textContent='Enviando automáticamente el PDF firmado…';$('done-note').textContent='Mantén esta página abierta durante el envío.';$('return-sign').hidden=true;
 try{await live.sendFile('signed',{filename:signedName()},state.signed);$('done-message').textContent='El remitente recibió tu documento firmado.';$('done-note').textContent='Puedes descargar también tu copia. No necesitas enviarla por WhatsApp.';sentToHost=true}
 catch(e){$('done-message').textContent=e.message;$('done-note').textContent='Descarga tu copia. Puedes reintentar si el remitente sigue conectado.';$('live-retry-signed').hidden=false}
 finally{liveSending=false}
}
let sentToHost=false;
$('live-retry-signed').onclick=sendLiveSigned;
async function startRequest(){
 busy('Abriendo solicitud…');try{const req=validRequest(await unpack(location.hash.slice('#firmar='.length)));state.request=req;state.fields=req.fields;state.filename=safeFilename(req.filename).replace(/\.pdf$/i,'')+'.pdf';state.kind=req.kind;resetValues();$('sign-name').textContent=state.filename;show('signer');$('sign-progress').textContent='0 de '+state.fields.length+' campos';$('sign-bottom').hidden=true;$('sign-doc').hidden=true;
 if(req.kind==='letter'){const made=await makeLetter(req.letter);await openPDF(made.bytes);await signerReady()}
 else if(req.kind==='embedded'||req.kind==='remote'){
  $('busy-text').textContent=req.kind==='remote'?'Recuperando el documento cifrado…':'Abriendo el PDF incluido…';
  const bytes=req.kind==='embedded'?from64(req.payload):await downloadAndOpen(req.remote,LOCAL_TEST);
  if(await hash(bytes)!==req.sha)throw new Error('El documento no coincide con la huella del remitente. Solicita un nuevo enlace.');
  await openPDF(bytes);await signerReady();
 }else{$('sign-file-needed').hidden=false}
 }catch(e){$('fatal-text').textContent=e.message;show('fatal')}finally{unbusy()}
}
async function signerReady(){if(state.fields.some(f=>f.page>=state.pdf.numPages))throw new Error('Los campos no coinciden con las páginas del PDF.');$('sign-file-needed').hidden=true;await renderDoc('sign');$('sign-bottom').hidden=false;updateProgress()}
function updateProgress(){const n=state.values.size,total=state.fields.length;const complete=n===total;$('sign-progress').textContent=`${n} de ${total} campos`;$('sign-bottom-text').textContent=complete?'Todos los campos están completos.':'Firma en los recuadros señalados.';$('sign-hint').textContent=complete?'Confirma para generar tu documento.':'Toca un campo para completarlo.';$('next-field').hidden=complete;$('confirm-wrap').hidden=!complete;$('finish-sign').disabled=!complete||!$('consent').checked}
function nextField(){const f=state.fields.find(x=>!state.values.has(x.id));if(f){const el=$('sign-doc').querySelector(`[data-field="${f.id}"]`);el?.scrollIntoView({behavior:'smooth',block:'center'});el?.focus({preventScroll:true})}}
const canvas=$('signature-pad'),ctx=canvas.getContext('2d');
const valueDialog=$('value-dialog'),padWrap=canvas.parentElement;
let activeContact=null;
const signing=()=>valueDialog.open&&!$('signature-area').hidden;
const preventNative=e=>{if(e.cancelable)e.preventDefault()};
function inkStyle(){
 ctx.strokeStyle=ctx.fillStyle='#142c45';ctx.lineCap='round';ctx.lineJoin='round';ctx.lineWidth=Math.max(2,canvas.height*.014)
}
function inkDot(p){
 ctx.beginPath();ctx.arc(p.x*canvas.width,p.y*canvas.height,ctx.lineWidth/2,0,Math.PI*2);ctx.fill()
}
function inkLine(from,points){
 if(!points.length)return;ctx.beginPath();ctx.moveTo(from.x*canvas.width,from.y*canvas.height);
 for(const p of points)ctx.lineTo(p.x*canvas.width,p.y*canvas.height);ctx.stroke()
}
function drawPad(){
 ctx.clearRect(0,0,canvas.width,canvas.height);inkStyle();
 for(const stroke of state.strokes){if(!stroke.length)continue;if(stroke.length===1)inkDot(stroke[0]);else inkLine(stroke[0],stroke.slice(1))}
 $('pad-placeholder').hidden=state.strokes.length>0
}
function fitPad(force=false){
 const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;
 const ratio=Math.min(devicePixelRatio||1,3),w=Math.round(r.width*ratio),h=Math.round(r.height*ratio);
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;force=true}
 if(activeContact)activeContact.rect=r;
 if(force)drawPad()
}
function padPoint(e,r){
 return {x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1)}
}
function beginContact(source,id,type,event){
 const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
 // Keep one continuous stroke per contact. No timer or deferred reset.
 const stroke=[padPoint(event,rect)];
 activeContact={source,id,type,stroke,rect};
 state.strokes.push(stroke);inkStyle();inkDot(stroke[0]);$('pad-placeholder').hidden=true;
}
function extendContact(events){
 const contact=activeContact;if(!contact)return;
 const stroke=contact.stroke,from=stroke[stroke.length-1],points=[];let last=from;
 for(const event of events){
  if(!Number.isFinite(event.clientX)||!Number.isFinite(event.clientY))continue;
  const p=padPoint(event,contact.rect);
  if(p.x===last.x&&p.y===last.y)continue;
  points.push(p);last=p;
 }
 if(points.length){stroke.push(...points);inkLine(from,points)}
}
function endContact(event=null){
 const contact=activeContact;if(!contact)return;
 if(event)extendContact([event]);
 // Reset before releasePointerCapture, because lostpointercapture may fire
 // as the next stroke is starting.
 activeContact=null;
 if(contact.source==='pointer'){
  try{if(canvas.hasPointerCapture(contact.id))canvas.releasePointerCapture(contact.id)}catch{}
 }
}
canvas.addEventListener('pointerdown',e=>{
 if(!signing()||e.button!==0)return;preventNative(e);
 if(activeContact){
  // Some mobile browsers omit a release/cancel when a native gesture takes over.
  // A fresh primary contact of the same input type must never wait for it.
  if(activeContact.source!=='pointer'||(activeContact.id!==e.pointerId&&!(e.isPrimary&&activeContact.type===e.pointerType)))return;
  endContact();
 }
 beginContact('pointer',e.pointerId,e.pointerType,e);
 try{canvas.setPointerCapture(e.pointerId)}catch{}
},{passive:false});
canvas.addEventListener('pointermove',e=>{
 if(activeContact?.source!=='pointer'||activeContact.id!==e.pointerId)return;
 preventNative(e);if(e.pointerType==='mouse'&&e.buttons===0){endContact();return}
 let events=[];try{events=e.getCoalescedEvents?.()||[]}catch{}
 // Safari can return an empty list; include the dispatched event in either case.
 extendContact([...events,e])
},{passive:false});
window.addEventListener('pointerup',e=>{
 if(activeContact?.source==='pointer'&&activeContact.id===e.pointerId){preventNative(e);endContact(e)}
},{capture:true,passive:false});
window.addEventListener('pointercancel',e=>{
 if(activeContact?.source==='pointer'&&activeContact.id===e.pointerId)endContact()
},true);
canvas.addEventListener('lostpointercapture',e=>{
 if(activeContact?.source==='pointer'&&activeContact.id===e.pointerId&&!canvas.hasPointerCapture(e.pointerId))endContact()
});
// Explicit non-passive native touch handlers suppress iOS text loupe,
// callout, scrolling, long-press and synthesized clicks over the canvas.
// Touch-only fallback is also used if the browser missed pointerdown.
padWrap.addEventListener('touchstart',e=>{
 if(!signing())return;preventNative(e);
 if(!activeContact&&e.changedTouches.length){const t=e.changedTouches[0];beginContact('touch',t.identifier,'touch',t)}
},{passive:false});
padWrap.addEventListener('touchmove',e=>{
 if(!signing())return;preventNative(e);
 if(activeContact?.source==='touch'){
  const t=[...e.changedTouches].find(t=>t.identifier===activeContact.id);if(t)extendContact([t])
 }
},{passive:false});
function finishTouch(e){
 if(!signing())return;preventNative(e);const contact=activeContact;if(!contact)return;
 if(contact.source==='touch'){
  const t=[...e.changedTouches].find(t=>t.identifier===contact.id);if(t)endContact(e.type==='touchend'?t:null)
 }else if(contact.type!=='mouse'&&e.touches.length===0){
  // Recovery if pointerup was omitted. Next touch starts immediately.
  const t=e.changedTouches[0];endContact(e.type==='touchend'&&t?t:null)
 }
}
padWrap.addEventListener('touchend',finishTouch,{passive:false});
padWrap.addEventListener('touchcancel',finishTouch,{passive:false});
for(const event of ['contextmenu','selectstart','dragstart','gesturestart','gesturechange']){
 valueDialog.addEventListener(event,e=>{if(signing())preventNative(e)},{capture:true,passive:false})
}
window.addEventListener('blur',()=>endContact());
document.addEventListener('visibilitychange',()=>{if(document.hidden)endContact()});
valueDialog.addEventListener('close',()=>{endContact();valueDialog.classList.remove('signature-mode')});
const resizePad=()=>{if(signing())fitPad()};
if(typeof ResizeObserver==='function')new ResizeObserver(resizePad).observe(canvas);
window.addEventListener('resize',resizePad);
function signatureImage(){if(!state.strokes.some(s=>s.length>1))throw new Error('Dibuja tu firma antes de confirmar.');const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;let left=canvas.width,right=0,top=canvas.height,bottom=0;for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){if(pixels[(y*canvas.width+x)*4+3]>10){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}}if(right-left<6||bottom-top<2)throw new Error('Dibuja una firma más amplia.');const pad=5;const c=document.createElement('canvas');c.width=right-left+1+pad*2;c.height=bottom-top+1+pad*2;c.getContext('2d').drawImage(canvas,left,top,right-left+1,bottom-top+1,pad,pad,right-left+1,bottom-top+1);return c.toDataURL('image/png')}
function openValue(f){state.activeField=f;const isSig=f.type==='signature';$('value-title').textContent=isSig?'Dibuja tu firma':TYPES[f.type];$('signature-area').hidden=!isSig;$('text-area').hidden=isSig;endContact();state.strokes=[];valueDialog.classList.toggle('signature-mode',isSig);
 if(!isSig){$('value-input').type=f.type==='date'?'date':'text';$('value-input').placeholder=f.type==='name'?'Nombre y apellido':f.type==='id'?'Número de cédula':'Escribe aquí';$('value-input').value=state.values.get(f.id)||(f.type==='date'?localDate():'')} 
 $('value-dialog').showModal();if(isSig){window.getSelection()?.removeAllRanges();fitPad(true);if(state.values.has(f.id))$('value-title').textContent='Redibujar firma'}else $('value-input').focus()
}
function fieldGeometry(f,viewport){const pt=(x,y)=>viewport.convertToPdfPoint(x*viewport.width,y*viewport.height);const a=pt(f.x,f.y+f.h),b=pt(f.x+f.w,f.y+f.h),c=pt(f.x,f.y);const w=Math.hypot(b[0]-a[0],b[1]-a[1]),h=Math.hypot(c[0]-a[0],c[1]-a[1]);return {a,w,h,u:[(b[0]-a[0])/w,(b[1]-a[1])/w],v:[(c[0]-a[0])/h,(c[1]-a[1])/h],angle:Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI}}
async function buildSigned(){
 const doc=await PDFDocument.load(state.bytes),font=await doc.embedFont(StandardFonts.Helvetica);
 for(const f of state.fields){const val=state.values.get(f.id);if(!val)throw new Error('Falta completar un campo.');const viewport=(await state.pdf.getPage(f.page+1)).getViewport({scale:1});const {a,w,h,u,v,angle}=fieldGeometry(f,viewport);const pos=(x,y)=>({x:a[0]+u[0]*x+v[0]*y,y:a[1]+u[1]*x+v[1]*y});const page=doc.getPage(f.page);if(f.type==='signature'){const img=await doc.embedPng(val);const scale=Math.min(w*.96/img.width,h*.96/img.height),iw=img.width*scale,ih=img.height*scale;page.drawImage(img,{...pos((w-iw)/2,(h-ih)/2),width:iw,height:ih,rotate:degrees(angle)})}else{const text=f.type==='date'?prettyDate(val):val;escapeUnsupported(text,font);let size=Math.min(14,h*.60);const tw=font.widthOfTextAtSize(text,size);if(tw>w*.94)size*=w*.94/tw;page.drawText(text,{...pos(w*.03,(h-size)/2+size*.12),size,font,color:rgb(.09,.13,.17),rotate:degrees(angle)})}}
 doc.setModificationDate(new Date());
 const result=await saveCompatiblePdf(doc,window.PDFLib);
 // Reopen a separate copy without changing the original PDF or signature.
 const check=pdfjs.getDocument({data:result.slice(),cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,isEvalSupported:false,stopAtErrors:true,enableXfa:false});
 try{const parsed=await check.promise;if(parsed.numPages!==state.pdf.numPages)throw new Error('El número de páginas del documento firmado no coincide.');for(let i=1;i<=parsed.numPages;i++)await parsed.getPage(i);}
 finally{await check.destroy();}
 return result;
}
function goHome(){location.href=pageBase()}
document.querySelectorAll('[data-home]').forEach(b=>b.onclick=goHome);
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(d=>d.addEventListener('close',()=>{const status=d.querySelector('.dialog-status');if(status)status.hidden=true}));
$('new-letter').onclick=()=>{if(!$('letter-date').value)$('letter-date').value=localDate();show('letter')};
$('new-pdf').onclick=()=>$('pdf-file').click();
$('letter-form').onsubmit=async e=>{e.preventDefault();const letter={title:$('letter-title').value,city:$('letter-city').value,date:$('letter-date').value,body:$('letter-body').value,person:$('letter-person').value};try{busy('Redactando el PDF…');const made=await makeLetter(letter);state.letter=letter;await editorStart('letter',made.bytes,safeFilename(letter.title)+'.pdf',[made.field])}catch(e){toast(e.message)}finally{unbusy()}};
$('pdf-file').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{busy('Leyendo el PDF…');state.letter=null;await editorStart('pdf',await readFile(f),safeFilename(f.name))}catch(e){toast(e.message)}finally{unbusy()}};
$('editor-back').onclick=()=>{if(state.kind==='letter')show('letter');else show('home')};
$('download-original').onclick=()=>download(state.bytes,state.filename);
$('share-request').onclick=requestLink;
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(state.tool===b.dataset.tool?null:b.dataset.tool));
$('select-received').onclick=()=>$('received-file').click();
$('received-file').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;busy('Comprobando el documento…');try{const bytes=await readFile(f);if(await hash(bytes)!==state.request.sha)throw new Error('Este PDF no coincide con el que preparó el remitente. Selecciona el archivo original sin cambios.');await openPDF(bytes);await signerReady()}catch(e){toast(e.message);$('sign-file-needed').hidden=false;$('sign-doc').hidden=true;$('sign-bottom').hidden=true}finally{unbusy()}};
$('next-field').onclick=nextField;$('consent').onchange=updateProgress;
$('pad-clear').onclick=()=>{endContact();state.strokes=[];drawPad()};$('pad-undo').onclick=()=>{endContact();state.strokes.pop();drawPad()};
$('save-value').onclick=()=>{try{const f=state.activeField;let val;if(f.type==='signature'){endContact();val=signatureImage();}else{val=$('value-input').value.trim();if(!val)throw new Error('Completa el campo.')}state.values.set(f.id,val);$('consent').checked=false;state.signed=null;$('value-dialog').close();paintFields('sign');updateProgress()}catch(e){toast(e.message)}};
$('finish-sign').onclick=async()=>{if(!$('consent').checked||state.values.size!==state.fields.length)return;busy('Incorporando firmas al PDF…');try{state.signed=await buildSigned();show('done');if(state.kind==='live')sendLiveSigned()}catch(e){toast(e.message)}finally{unbusy()}};
$('download-signed').onclick=()=>{if(state.signed)download(state.signed,signedName())};
$('share-signed').onclick=async()=>{if(!state.signed)return;const file=new File([state.signed],signedName(),{type:'application/pdf'});try{if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:'Documento firmado'})}else{download(state.signed,signedName());toast('PDF descargado. Adjunta el archivo desde WhatsApp.')}}catch(e){if(e.name!=='AbortError'){download(state.signed,signedName());toast('Adjunta el PDF descargado en WhatsApp.')}}};
$('return-sign').onclick=()=>show('signer');
document.querySelectorAll('#value-dialog button,#sign-bottom button,#done button,#select-received').forEach(touchButton);
window.addEventListener('pagehide',()=>live?.closeOnExit());
window.addEventListener('hashchange',()=>location.reload());
if(location.hash.startsWith('#firmar='))startRequest();else if(location.hash.startsWith('#firma='))startLiveGuest();else if(location.hash.startsWith('#live=')){$('fatal-text').textContent='Este enlace pertenece a una sesión anterior. Solicita un enlace nuevo.';show('fatal')} else show('home');
