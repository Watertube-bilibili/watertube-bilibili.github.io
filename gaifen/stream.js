importScripts('./parts.js');
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(!['GET','HEAD'].includes(req.method) || new URL(req.url).pathname!==new URL(fileName,self.location.href).pathname) return;
  const range=req.headers.get('range');
  let start=0,end=total-1;
  if(range) {
    const m=/^bytes=(\d*)-(\d*)$/i.exec(range);
    if(m && m[1]) {start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]))}
    else if(m && m[2])start=Math.max(0,total-Number(m[2]));
    else start=total;
    if(start>end){
      e.respondWith(new Response(null,{status:416,headers:{'Content-Range':'bytes */'+total}}));
      return;
    }
  }
  const headers={'Content-Type':'video/mp4','Content-Length':String(end-start+1),'Accept-Ranges':'bytes','Cache-Control':'no-store'};
  if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+total;
  let pos=start,cancelled=false;
  const body=req.method==='HEAD'?null:new ReadableStream({
    async pull(c){
      const i=Math.floor(pos/parts[0][1]), offset=pos%parts[0][1];
      const part=await getPart(i);
      if(cancelled)return;
      const data=await part.slice(offset,offset+end-pos+1).arrayBuffer();
      if(cancelled)return;
      c.enqueue(new Uint8Array(data));
      pos+=data.byteLength;
      if(pos>end)c.close();
    },
    cancel(){cancelled=true}
  });
  e.respondWith(new Response(body,{status:range?206:200,headers}));
});
