// Browser-only encrypted temporary document transport.
const MAX_BYTES=30*1024*1024;
export function encode64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
export function decode64(s){if(typeof s!=='string'||!/^[-A-Za-z0-9_]+$/.test(s))throw new Error('El enlace no es válido.');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))}
export function normalizeEndpoint(value,allowLocal=false){
 let u;try{u=new URL(value.trim())}catch{throw new Error('Escribe la URL completa de tu Worker, comenzando por https://.')}
 const local=allowLocal&&['localhost','127.0.0.1'].includes(u.hostname)&&['http:','https:'].includes(u.protocol);
 if(!local&&(u.protocol!=='https:'||!u.hostname.endsWith('.workers.dev')||u.port))throw new Error('Usa la dirección HTTPS de tu propio Worker de Cloudflare (workers.dev).');
 if(u.username||u.password||u.search||u.hash||!['','/','/v1/documents','/v1/documents/'].includes(u.pathname))throw new Error('Usa solo la dirección base del Worker, sin rutas extra ni credenciales.');
 return u.origin+'/v1/documents';
}
function secure(){if(!crypto.subtle)throw new Error('Abre FirmaDirecta mediante HTTPS o localhost.')}
async function fetchTimed(endpoint,options){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),90000);
 try{return await fetch(endpoint,{...options,signal:controller.signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'})}
 catch(e){throw new Error(e.name==='AbortError'?'El servidor tardó demasiado en responder.':'No se pudo conectar al servidor temporal. Comprueba su dirección, conexión y configuración CORS.')}
 finally{clearTimeout(timer)}
}
async function importKey(bytes){return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])}
export async function protectAndUpload(bytes,endpoint,adminSecret,allowLocal=false){
 secure();if(!bytes.length||bytes.length>MAX_BYTES)throw new Error('El PDF supera el límite de 30 MB.');
 if(typeof adminSecret!=='string'||adminSecret.length<24)throw new Error('Introduce la clave de administrador del Worker (mínimo 24 caracteres).');
 endpoint=normalizeEndpoint(endpoint,allowLocal);
 const raw=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12)),key=await importKey(raw);
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes);
 const reply=await fetchTimed(endpoint,{method:'POST',headers:{Authorization:'Bearer '+adminSecret,'Content-Type':'application/octet-stream'},body:encrypted});
 if(!reply.ok)throw new Error(reply.status===401?'Clave de administrador incorrecta.':reply.status===413?'El documento supera el tamaño permitido por el servidor.':'El servidor rechazó el documento temporal (HTTP '+reply.status+').');
 let info;try{info=await reply.json()}catch{throw new Error('El servidor devolvió una respuesta no válida.')}
 if(!/^[-A-Za-z0-9_]{43}$/.test(info.ticket||'')||!Number.isSafeInteger(info.expiresAt)||info.expiresAt<=Date.now()||info.expiresAt>Date.now()+49*3600*1000)throw new Error('El servidor no devolvió un acceso temporal válido.');
 return {endpoint,ticket:info.ticket,key:encode64(raw),iv:encode64(iv),expiresAt:info.expiresAt};
}
export function validRemote(info,allowLocal=false){
 if(!info||typeof info!=='object'||typeof info.endpoint!=='string'||!/^[-A-Za-z0-9_]{43}$/.test(info.ticket||'')||!/^[-A-Za-z0-9_]{43}$/.test(info.key||'')||!/^[-A-Za-z0-9_]{16}$/.test(info.iv||'')||!Number.isSafeInteger(info.expiresAt))throw new Error('El enlace temporal no es válido.');
 if(info.expiresAt<=Date.now())throw new Error('Este enlace temporal ha caducado. Pide al remitente que genere otro.');
 const endpoint=normalizeEndpoint(info.endpoint,allowLocal);
 if(endpoint!==info.endpoint)throw new Error('La dirección del documento temporal no es válida.');
 return info;
}
export async function downloadAndOpen(info,allowLocal=false){
 secure();validRemote(info,allowLocal);
 const reply=await fetchTimed(info.endpoint,{method:'GET',headers:{Authorization:'Bearer '+info.ticket}});
 if(!reply.ok)throw new Error((reply.status===404||reply.status===410)?'El documento temporal ya no está disponible. Pide un nuevo enlace.':'No se pudo recuperar el documento temporal (HTTP '+reply.status+').');
 const length=Number(reply.headers.get('Content-Length')||0);if(length>MAX_BYTES+16)throw new Error('El archivo recibido es demasiado grande.');
 if(!reply.body)throw new Error('El servidor no devolvió el documento.');
 const reader=reply.body.getReader(),chunks=[];let total=0;
 while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_BYTES+16){await reader.cancel();throw new Error('El archivo recibido es demasiado grande.')}chunks.push(value)}
 const encrypted=new Uint8Array(total);let pos=0;for(const c of chunks){encrypted.set(c,pos);pos+=c.length}
 try{const key=await importKey(decode64(info.key));return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode64(info.iv)},key,encrypted))}
 catch{throw new Error('El documento no pudo descifrarse. El enlace puede estar incompleto o el archivo ha cambiado.')}
}
