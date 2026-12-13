import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import selects from '../src/lib/studio/selects.json';

// Local, opt-in proof bundle. Only these twelve reviewed assets can be served.
export function redlineSelects(folder:string){
  const root=path.join(folder,'.artifacts/music-video/prepared');
  const files=new Map(selects.map(item=>['/redline-selects/'+item.name,item]));
  const available=selects.every(asset=>existsSync(path.join(root,asset.name)));
  return (server:Pick<ViteDevServer,'middlewares'>)=>{
    server.middlewares.use((req,res,next)=>{
      const url=req.url?.split('?')[0]??'';
      if(url==='/redline-selects/available'){
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify(available));return;
      }
      const asset=files.get(url);
      if(!asset||!available||!['GET','HEAD'].includes(req.method??''))return next();
      res.setHeader('Content-Type','video/mp4');
      res.setHeader('Content-Length',asset.size);
      res.setHeader('Cache-Control','private, max-age=3600');
      if(req.method==='HEAD'){res.end();return;}
      const stream=createReadStream(path.join(root,asset.name));
      stream.on('error',()=>res.destroy());
      res.on('close',()=>stream.destroy());
      stream.pipe(res);
    });
  };
}
