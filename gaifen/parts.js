const parts = [["data/00.bin",4194304,"7835232bc68922616e29aec8ad7d7e4d31b7b393505c5508ccf2cc322be0a6eb"],["data/01.bin",4194304,"9a3a63928f57c9a1effced121855763ec6b08d31c3879d8de0ef8d9f20d284a1"],["data/02.bin",4194304,"bf4129d1fc3ea32ab2e185a21d0ff8f3c7e0ce172ed1afa56ae6855eb3ce1dfc"],["data/03.bin",4194304,"82e645c3fba912c40288ebc4c68d38a203cb7d7990b546cabffbf04659fa17bb"],["data/04.bin",4194304,"feaf9d470cafe0ad72253b2143f49980e3383c33a2f3c9aa95a9cad375c7c54c"],["data/05.bin",4194304,"853c08c4498cd1e414d86d587fde5a913ad49ec502a126c53a01483403f11db0"],["data/06.bin",4194304,"c5fe2d2e19a5dacecdffe666e5238e1d628f47ca35268371b020d3278160f0e9"],["data/07.bin",4194304,"81f8650c3d360b23679f72586900b4b6bd1389c873c93779e50156064c58d88f"],["data/08.bin",4194304,"4e9fcea90d671c09ca0cc94e32a7480f36a0820d52f11f3e074871c9d01270fe"],["data/09.bin",4194304,"fbbb6f3204d6ea6c3c04fdef66836b186a8365aca0840f5dd17ca5f327474059"],["data/10.bin",4194304,"3d3086d83bfbd21cd3ad5825c532657983499b0cfdc89814cce201abd520cda7"],["data/11.bin",4194304,"9a5d8a1db572b8993a3be351c4655603d628e1edf85d566cca3d19804d7a0192"],["data/12.bin",4194304,"31611929901a6229730addc6282536106f34d501ca86edbd925c5b991451bce9"],["data/13.bin",4194304,"761ef54cab92fdff3bace1ca477b5e8a0ac3b1c19a6891eeccdc0966a4af92a0"],["data/14.bin",4194304,"f53abbe912aab7017663b7de9767631b10308b96e2464d166fa8f3c338ac71b7"],["data/15.bin",4194304,"f7a9219cb73d65fcfb014f69ae299edb17f936f776ab2111ce9ac62a80d08d6d"],["data/16.bin",4194304,"e07b9b2767efbd45a40f9fa30f9b1f74a6402e128fc6d7be32b06e57c9bdea2a"],["data/17.bin",4194304,"8f77687105cef8d05f2f7c83ff76ea2ca3f50741f35ecfe3124b7e5383d8f977"],["data/18.bin",4194304,"fd2bb9cbb529b79ce116f6a462849aa3af00ee32781ba5d26171ffaa087bc86c"],["data/19.bin",4194304,"205a6847d6a5f761f0d87fdababad035135b2a7768eb75e39e3281dc00627e56"],["data/20.bin",4194304,"785a3ec7524ba7fa6ebe17245b218bac88417843ad288bd92968d3fea3124c06"],["data/21.bin",4194304,"efea2ff409f7015ce148a2a664100ff3da301744a2c4850a73bdda5d005a7026"],["data/22.bin",4194304,"9e6e9e711e772a2c1a1264d2d5fc437b39b4de3ea41fd1fcaefda15b461523ac"],["data/23.bin",4194304,"dfd36850aa843ad7a62f303091bbf452ed0867e8b15eb1faa1b5ceec3b3cd6dc"],["data/24.bin",4194304,"2d0482aa92e94d920aabe4ee1247e5ba3560a936fdbe9481a73126c39df7b459"],["data/25.bin",4194304,"21f47cf9f215ab3e0ab7a0b10e42e08d72f8a1dc9a7ccce0b45f57b8f3e03439"],["data/26.bin",4194304,"3e7b8ab4f3d116442a0db7f04663d3a6e37346f8b0311c97e161f0b0c8bbb1d8"],["data/27.bin",4194304,"fd711d127a18b0c2102533aef3a9efa2c48b94a7fec9a9216c949e724db3785d"],["data/28.bin",4194304,"e81c8f1531695492e87909975b29a556ab0eaf21e1b6d7703bea1b82c579183a"],["data/29.bin",4194304,"1be4c734c290de1d0131296c04458b46c9034e88ed6ad3686fb4a8bed2156131"],["data/30.bin",4194304,"a0f2b4b70a7e88c6a8aaddd79e746c2e9f78c05ae6ee376f7ad9b018122a2136"],["data/31.bin",4194304,"3cd0dde7364f228f81f0850892c75161dd612c2ff9f35cdd2d50cfe16280c333"],["data/32.bin",4194304,"b2e2ccec671b602cea32d78ade4dfe2fdf8c409c59e03d01b7ecf1c0cb5bc8fa"],["data/33.bin",4194304,"abcaefcfb3e5495ff6c055ec15a4635cb4acdb6110203a88e9b4e1f3f8b4cd9b"],["data/34.bin",4194304,"f00b1edc1eb13a0726403c3d2c39e11977633e1d49dd599f43efc119fda5da60"],["data/35.bin",4194304,"959f692b6a969ef4eabcc7b5369a5569f574fa61aa2ad2b71626171a2461e330"],["data/36.bin",4194304,"3727d7b3746ddcb4932cc4b40ba7e0d23bcb23f08a0019544e4a626d16428380"],["data/37.bin",2327797,"68ccb121ff2805541e35e79ee51a9d6ab40f05b81a4582d7ef02855d05b73c4d"]];
const total = 157517045;
const fileName = 'First_Tracks_v2.mp4';
const inflight = new Map();
async function getPart(i) {
  if (inflight.has(i)) return inflight.get(i);
  const job = (async()=>{
    const [name,size,digest] = parts[i];
    const url = new URL(name, self.location.href).href;
    let cache;
    try {cache = await caches.open("gaifen-dc81da9c-v2")} catch {}
    let last;
    for(let attempt=0;attempt<4;attempt++){
      try{
        const saved=attempt===0 && cache && await cache.match(url);
        const r=saved || await fetch(url,{cache:attempt?'reload':'default'});
        if (!r.ok) throw Error('HTTP '+r.status);
        const data=await r.arrayBuffer();
        if(data.byteLength!==size) throw Error('Size mismatch');
        const hash=await crypto.subtle.digest('SHA-256',data);
        if(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==digest)
          throw Error('SHA-256 mismatch');
        if(!saved && cache) try {await cache.put(url,new Response(data))}catch{}
        return new Blob([data]);
      }catch(e){
        last=e;
        await new Promise(r=>setTimeout(r,450*(attempt+1)));
      }
    }
    throw last;
  })();
  inflight.set(i,job);
  try {return await job}finally{inflight.delete(i)}
}
