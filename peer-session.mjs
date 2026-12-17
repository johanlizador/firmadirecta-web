// PeerServer only exchanges WebRTC signaling. All document frames travel over
// the ordered data channel, with AES-GCM encryption independent of WebRTC.
const MAX_PDF=30*1024*1024,MAX_PACKET=31*1024*1024,CHUNK=16*1024;
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const rng=n=>crypto.getRandomValues(new Uint8Array(n));
function b64(a){return btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function un64(s){if(typeof s!=='string'||!/^[-A-Za-z0-9_]+$/.test(s))throw Error('Invitación inválida.');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))}
function id(){return 'fd-'+Array.from(rng(18),n=>n.toString(16).padStart(2,'0')).join('')}
function token(n=24){return b64(rng(n))}
function valid(s,n){return typeof s==='string'&&s.length===n&&/^[-A-Za-z0-9_]+$/.test(s)}
async function sha(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')}
export function makeInvite(){return {v:2,room:id(),key:token(32)}}
export function inviteHash(i){return '#firma='+i.room+'.'+i.key}
export function readInvite(h){const m=/^#firma=(fd-[a-f0-9]{36})\.([-A-Za-z0-9_]{43})$/.exec(h);if(!m||un64(m[2]).length!==32)throw Error('El enlace de firma no es válido. Pide un enlace nuevo.');return {v:2,room:m[1],key:m[2]}}
const peerError=e=>({ 'peer-unavailable':'El remitente todavía no está conectado. Verifica que tenga abierta la sala.', 'unavailable-id':'No se pudo reservar esta sala. Crea otro enlace.', 'network':'No se pudo acceder al servicio de conexión.', 'server-error':'El servicio de conexión no respondió.', 'socket-error':'No se pudo conectar al servicio de conexión.', 'socket-closed':'Se perdió el servicio de conexión.', 'webrtc':'No se logró conectar ambos navegadores.'}[e?.type]||e?.message||'No se pudo establecer la conexión.');
export class PeerSession{
 constructor(role,invite,callbacks={}){
  if(!globalThis.Peer||!globalThis.RTCPeerConnection||!crypto.subtle)throw Error('Necesitas un navegador actualizado y abrir FirmaDirecta por HTTPS.');
  this.role=role;this.invite=invite;this.cb=callbacks;this.running=true;this.peer=null;this.conn=null;this.ready=false;this.sending=false;this.received=new Set();this.acks=new Set();this.incoming=null;this.accepting=null;this.remoteHasOriginal=false;this.connecting=null;this.queue=Promise.resolve();this.auth=null;
  const raw=un64(invite.key);
  const master=crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);
  const derive=async (name,info,usages)=>crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode(invite.room),info:enc.encode(info)},await master,name,false,usages);
  this.encryption=derive({name:'AES-GCM',length:256},'FD2 document',['encrypt','decrypt']);
  this.authentication=derive({name:'HMAC',hash:'SHA-256',length:256},'FD2 authentication',['sign','verify']);
 }
 status(m){this.cb.status?.(m)}
 progress(direction,done,total){this.cb.progress?.({direction,done,total,transport:'WebRTC'})}
 async proof(...parts){return b64(new Uint8Array(await crypto.subtle.sign('HMAC',await this.authentication,enc.encode(JSON.stringify(['FirmaDirecta/2',this.invite.room,...parts])))))}
 async verify(proof,...parts){if(!valid(proof,43))return false;return crypto.subtle.verify('HMAC',await this.authentication,un64(proof),enc.encode(JSON.stringify(['FirmaDirecta/2',this.invite.room,...parts])))}
 async start(){
  if(!this.running)throw Error('La sesión se cerró.');
  if(this.peer?.open&&!this.peer.destroyed)return;
  if(this.connecting)return this.connecting;
  if(this.peer&&!this.peer.destroyed){const old=this.peer;this.peer=null;try{old.destroy()}catch{}}
  const promise=new Promise((resolve,reject)=>{
   let settled=false,peer;const fail=e=>{if(settled)return;settled=true;clearTimeout(timeout);try{peer?.destroy()}catch{}if(this.peer===peer)this.peer=null;reject(Error(peerError(e)))};
   const timeout=setTimeout(()=>fail(Error('El servicio de conexión tardó demasiado. Inténtalo de nuevo.')),18000);
   try{
    // PeerJS's default ICE configuration includes STUN and its public TURN
    // service; the latter can relay encrypted WebRTC when direct ICE fails.
    peer=new Peer(this.role==='host'?this.invite.room:id(),{debug:0,secure:true});this.peer=peer;
    peer.on('open',()=>{if(!this.running||peer!==this.peer){peer.destroy();return}if(!settled){settled=true;clearTimeout(timeout);resolve()}});
    peer.on('connection',conn=>{if(this.peer!==peer||this.role!=='host'||!this.running||this.conn){conn.close();return}this.attach(conn)});
    peer.on('error',e=>{if(!settled){fail(e);return}if(this.peer!==peer||!this.running||this.ready)return;this.cb.error?.(peerError(e));if(this.role==='guest'&&this.conn)this.drop(this.conn)});
    peer.on('disconnected',()=>{if(!this.running||this.peer!==peer)return;if(!this.ready)this.status('Reconectando al servicio de conexión…');try{if(!peer.destroyed)peer.reconnect()}catch{}});
   }catch(e){fail(e)}
  });
  this.connecting=promise;try{await promise}finally{if(this.connecting===promise)this.connecting=null}
 }
 async connect(){
  if(this.role!=='guest')return this.start();
  if(this.ready)return;
  if(this.conn)return this.waitReady();
  this.status('Conectando con el remitente…');
  await this.start();if(!this.running)throw Error('Sesión cerrada.');
  if(!this.conn)this.attach(this.peer.connect(this.invite.room,{reliable:true,serialization:'raw',label:'firmadirecta-2'}));
  return this.waitReady();
 }
 async waitReady(){
  const end=Date.now()+30000;
  while(this.running&&this.conn&&Date.now()<end){if(this.ready)return;await sleep(120)}
  if(this.ready)return;
  if(this.conn)this.drop(this.conn);
  throw Error('No se pudo conectar. Comprueba que el remitente siga conectado e inténtalo otra vez.');
 }
 attach(conn){
  if(!conn)throw Error('No se pudo abrir la conexión.');
  if(conn.label!=='firmadirecta-2'||conn.serialization!=='raw'){conn.close();return}
  this.conn=conn;this.ready=false;this.incoming=null;this.auth=null;this.queue=Promise.resolve();
  const timer=setTimeout(()=>{if(this.conn===conn&&!this.ready){this.drop(conn);this.cb.error?.('No se pudo establecer una conexión segura. Intenta de nuevo.')}},30000);
  const open=async()=>{
   if(this.conn!==conn||!this.running)return;
   try{
    conn.dataChannel.binaryType='arraybuffer';
    if(this.role==='guest'){this.auth={g:token()};this.control({t:'hello',g:this.auth.g},conn)}
   }catch(e){this.cb.error?.(e.message);this.drop(conn)}
  };
  conn.on('open',open);
  conn.on('data',data=>{
   this.queue=this.queue.then(async()=>{if(this.conn===conn&&this.running)await this.message(data,conn)}).catch(e=>{if(this.conn===conn){this.cb.error?.(e.message||'Error al recibir datos.');this.drop(conn)}});
  });
  conn.on('close',()=>{clearTimeout(timer);if(this.conn===conn)this.drop(conn)});
  conn.on('error',()=>{clearTimeout(timer);if(this.conn===conn)this.drop(conn)});
  if(conn.open)open();
 }
 control(m,conn=this.conn){if(!conn?.open||this.conn!==conn)throw Error('La conexión se interrumpió.');conn.send(JSON.stringify(m))}
 async message(data,conn){
  if(typeof data==='string'){
   if(data.length>4096)throw Error('Mensaje inválido.');
   const m=JSON.parse(data);
   if(!this.ready){
    if(this.role==='host'&&!this.auth&&m.t==='hello'&&valid(m.g,32)){
     const h=token();this.auth={g:m.g,h};this.control({t:'challenge',h,p:await this.proof('host',m.g,h)},conn);return
    }
    if(this.role==='guest'&&this.auth&&!this.auth.h&&m.t==='challenge'&&valid(m.h,32)&&await this.verify(m.p,'host',this.auth.g,m.h)){
     this.auth.h=m.h;const has=this.received.has('original');this.control({t:'ready',has,p:await this.proof('guest',this.auth.g,m.h,has)},conn);return
    }
    if(this.role==='host'&&this.auth?.h&&m.t==='ready'&&typeof m.has==='boolean'&&await this.verify(m.p,'guest',this.auth.g,this.auth.h,m.has)){
     this.remoteHasOriginal=m.has;this.acks.delete('original');if(m.has)this.acks.add('original');
     this.control({t:'welcome',p:await this.proof('welcome',this.auth.g,this.auth.h)},conn);this.markReady();return
    }
    if(this.role==='guest'&&this.auth?.h&&m.t==='welcome'&&await this.verify(m.p,'welcome',this.auth.g,this.auth.h)){this.markReady();return}
    throw Error('No se pudo autenticar el enlace privado.');
   }
   const expected=this.role==='host'?'signed':'original',outgoing=this.role==='host'?'original':'signed';
   if(m.t==='begin'&&m.direction===expected&&Number.isSafeInteger(m.size)&&m.size>=32&&m.size<=MAX_PACKET){
    this.incoming={direction:m.direction,bytes:new Uint8Array(m.size),pos:0};this.status(expected==='original'?'Recibiendo documento…':'Recibiendo documento firmado…');this.progress(expected,0,m.size);return
   }
   if(m.t==='ack'&&m.direction===outgoing&&await this.verify(m.p,'ack',this.auth.g,this.auth.h,m.direction)){this.acks.add(m.direction);this.cb.ack?.(m.direction);return}
   throw Error('Mensaje de transferencia no válido.');
  }
  if(!this.ready||!this.incoming)throw Error('Paquete inesperado.');
  if(data instanceof Blob)data=await data.arrayBuffer();
  if(!(data instanceof ArrayBuffer)&&!ArrayBuffer.isView(data))throw Error('Formato de paquete inválido.');
  const bytes=data instanceof ArrayBuffer?new Uint8Array(data):new Uint8Array(data.buffer,data.byteOffset,data.byteLength),f=this.incoming;
  if(!bytes.length||bytes.length>CHUNK||f.pos+bytes.length>f.bytes.length)throw Error('Transferencia incompleta o inválida.');
  f.bytes.set(bytes,f.pos);f.pos+=bytes.length;this.progress(f.direction,f.pos,f.bytes.length);
  if(f.pos===f.bytes.length){this.incoming=null;await this.accept(f.direction,f.bytes,conn)}
 }
 markReady(){this.ready=true;this.status('Conexión segura establecida.');this.cb.connected?.({hasOriginal:this.remoteHasOriginal});}
 drop(conn){
  if(this.conn!==conn)return;
  this.conn=null;this.ready=false;this.incoming=null;this.auth=null;
  try{conn.close()}catch{}
  if(this.running)this.cb.disconnected?.();
 }
 aad(direction){return enc.encode('FirmaDirecta/2/'+this.invite.room+'/'+direction)}
 async encrypt(direction,meta,bytes){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX_PDF)throw Error('El PDF supera el límite de 30 MB.');
  const metadata=enc.encode(JSON.stringify({...meta,sha:await sha(bytes)}));
  if(metadata.length>100000)throw Error('Demasiados campos.');
  const plain=new Uint8Array(4+metadata.length+bytes.length);new DataView(plain.buffer).setUint32(0,metadata.length);plain.set(metadata,4);plain.set(bytes,4+metadata.length);
  const iv=rng(12),encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:this.aad(direction)},await this.encryption,plain));
  const packet=new Uint8Array(12+encrypted.length);packet.set(iv);packet.set(encrypted,12);return packet
 }
 async decrypt(direction,packet){
  let plain;try{plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.subarray(0,12),additionalData:this.aad(direction)},await this.encryption,packet.subarray(12)))}catch{throw Error('No se pudo comprobar la autenticidad del documento.')}
  if(plain.length<5)throw Error('Paquete incompleto.');
  const n=new DataView(plain.buffer).getUint32(0);if(n>100000||n+4>=plain.length)throw Error('Metadatos inválidos.');
  const meta=JSON.parse(dec.decode(plain.subarray(4,n+4))),bytes=plain.slice(n+4);
  if(bytes.length>MAX_PDF||dec.decode(bytes.subarray(0,5))!=='%PDF-'||await sha(bytes)!==meta.sha)throw Error('El PDF recibido no pasó la comprobación de integridad.');return {meta,bytes}
 }
 async accept(direction,packet,conn){
  const file=await this.decrypt(direction,packet);
  if(!this.received.has(direction)){
   if(!this.accepting){const job=(async()=>{await this.cb.file?.(direction,file.meta,file.bytes);this.received.add(direction)})();this.accepting=job;try{await job}finally{if(this.accepting===job)this.accepting=null}}
   else await this.accepting
  }
  if(this.conn===conn&&this.ready){const {g,h}=this.auth;this.control({t:'ack',direction,p:await this.proof('ack',g,h,direction)},conn)}
 }
 async sendFile(direction,meta,bytes){
  if(direction!==(this.role==='host'?'original':'signed'))throw Error('Dirección inválida.');
  if(this.sending)throw Error('Ya hay una transferencia.');
  if(!this.ready){if(this.role==='guest')await this.connect();else throw Error('El firmante todavía no está conectado.')}
  if(this.acks.has(direction))return;
  this.sending=true;const conn=this.conn;
  try{
   this.status(direction==='original'?'Enviando documento…':'Enviando documento firmado…');
   const packet=await this.encrypt(direction,meta,bytes);
   this.control({t:'begin',direction,size:packet.length},conn);this.progress(direction,0,packet.length);
   for(let p=0;p<packet.length;){
    const end=Date.now()+30000;while(conn.dataChannel?.bufferedAmount>256*1024){if(this.conn!==conn||!conn.open||Date.now()>end)throw Error('Transferencia interrumpida.');await sleep(20)}
    if(this.conn!==conn||!conn.open||!this.ready)throw Error('Transferencia interrumpida.');
    const next=Math.min(p+CHUNK,packet.length);conn.send(packet.subarray(p,next));p=next;this.progress(direction,p,packet.length);
   }
   const deadline=Date.now()+120000;while(this.running&&this.conn===conn&&!this.acks.has(direction)&&Date.now()<deadline)await sleep(150);
   if(!this.acks.has(direction))throw Error('No se confirmó la recepción. Puedes reintentar.');
  }finally{this.sending=false}
 }
 closeOnExit(){this.close()}
 close(){this.running=false;this.ready=false;const c=this.conn;this.conn=null;try{c?.close()}catch{}try{this.peer?.destroy()}catch{}this.peer=null;this.incoming=null;this.auth=null;}
}
