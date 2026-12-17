// PDF-lib may retain superseded indirect objects from incrementally updated PDFs.
// Two generations of the same object number cannot coexist in a single xref table.
// Move superseded objects to fresh numbers, preserving every direct reference.
export function normalizeIndirectReferences(doc, lib) {
  const {PDFDict, PDFArray, PDFStream, PDFRef}=lib;
  const ctx=doc.context;
  const entries=ctx.enumerateIndirectObjects();
  const byNumber=new Map();
  for(const [ref,obj] of entries){
    if(!byNumber.has(ref.objectNumber))byNumber.set(ref.objectNumber,[]);
    byNumber.get(ref.objectNumber).push([ref,obj]);
  }
  const moves=new Map();
  for(const group of byNumber.values()){
    if(group.length<2)continue;
    group.sort((a,b)=>b[0].generationNumber-a[0].generationNumber);
    for(const [old,obj] of group.slice(1)){
      const fresh=ctx.nextRef();
      moves.set(old.toString(),fresh);
      ctx.delete(old);
      ctx.assign(fresh,obj);
    }
  }
  if(!moves.size)return 0;
  const visited=new WeakSet();
  const relocate=ref=>ref instanceof PDFRef?(moves.get(ref.toString())??ref):ref;
  const walk=obj=>{
    if(!obj||typeof obj!=='object'||obj instanceof PDFRef||visited.has(obj))return;
    visited.add(obj);
    if(obj instanceof PDFStream){walk(obj.dict);return;}
    if(obj instanceof PDFDict){
      for(const [key,value] of obj.entries()){
        const next=relocate(value);
        if(next!==value)obj.set(key,next);
        else walk(value);
      }
    }else if(obj instanceof PDFArray){
      for(let i=0;i<obj.size();i++){
        const value=obj.get(i),next=relocate(value);
        if(next!==value)obj.set(i,next);
        else walk(value);
      }
    }
  };
  for(const [,obj] of ctx.enumerateIndirectObjects())walk(obj);
  for(const key of Object.keys(ctx.trailerInfo)){
    const value=ctx.trailerInfo[key],next=relocate(value);
    if(next!==value)ctx.trailerInfo[key]=next;
    else walk(value);
  }
  return moves.size;
}

// Validate the actual classic cross-reference table, not merely whether a
// tolerant PDF viewer can repair it. Reject duplicated records, wrong offsets,
// wrong generations, truncated output and absent mandatory trailer keys.
export function validateClassicPdf(bytes) {
  if(!(bytes instanceof Uint8Array)||bytes.length<100)throw new Error('El PDF generado está incompleto.');
  const ascii=(start,end)=>new TextDecoder('latin1').decode(bytes.subarray(start,end));
  if(!ascii(0,8).startsWith('%PDF-'))throw new Error('La cabecera del PDF no es válida.');
  const tail=ascii(Math.max(0,bytes.length-1024),bytes.length);
  const end=tail.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  if(!end)throw new Error('Falta el cierre del PDF.');
  const xrefOffset=Number(end[1]);
  if(!Number.isSafeInteger(xrefOffset)||xrefOffset<8||xrefOffset>=bytes.length)throw new Error('La referencia final del PDF no es válida.');
  const section=ascii(xrefOffset,bytes.length);
  if(!section.startsWith('xref\n')&&!section.startsWith('xref\r\n'))throw new Error('No se creó una tabla PDF compatible.');
  const lines=section.split(/\r?\n/);
  let cursor=1;const seen=new Set();let max=0,used=0;
  while(cursor<lines.length&&lines[cursor].trim()!=='trailer'){
    if(!lines[cursor].trim()){cursor++;continue;}
    const head=lines[cursor++].trim().match(/^(\d+)\s+(\d+)$/);
    if(!head)throw new Error('La tabla de referencias del PDF está incompleta.');
    const first=Number(head[1]),count=Number(head[2]);
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(count)||first<0||count<1||count>lines.length-cursor)throw new Error('La tabla PDF tiene un intervalo incorrecto.');
    for(let i=0;i<count;i++){
      const rec=lines[cursor++].trim().match(/^(\d{10})\s+(\d{5})\s+([nf])$/);
      const num=first+i;
      if(!rec||seen.has(num))throw new Error('El PDF contiene referencias duplicadas.');
      seen.add(num);max=Math.max(max,num);
      if(rec[3]==='n'){
        const offset=Number(rec[1]),gen=Number(rec[2]);
        if(offset<8||offset>=xrefOffset||!ascii(offset,Math.min(offset+80,xrefOffset)).match(new RegExp('^'+num+'\\s+'+gen+'\\s+obj(?:\\s|$)')))throw new Error('El PDF contiene una referencia interna incorrecta.');
        used++;
      }
    }
  }
  const trailer=lines.slice(cursor+1).join('\n');const size=trailer.match(/\/Size\s+(\d+)/);
  if(lines[cursor]?.trim()!=='trailer'||!size||Number(size[1])<max+1||!used||!(/\/Root\s+\d+\s+\d+\s+R\b/.test(trailer)))throw new Error('La tabla y el índice del PDF no coinciden.');
  return bytes;
}

export async function saveCompatiblePdf(doc,lib) {
  // Embed all pending resources before normalizing and generating the xref.
  await doc.flush();
  normalizeIndirectReferences(doc,lib);
  const bytes=await doc.save({useObjectStreams:false,addDefaultPage:false,updateFieldAppearances:false});
  validateClassicPdf(bytes);
  return bytes;
}
