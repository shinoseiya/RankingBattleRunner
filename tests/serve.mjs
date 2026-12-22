import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const port = process.env.PORT || 4173;
const mount = (process.argv[2] ?? '/').replace(/\/?$/,'/');
const mime = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript',
  '.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.webp':'image/webp' };
createServer(async (req,res)=>{
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (!pathname.startsWith(mount)) { res.writeHead(404).end(); return; }
    const subpath = pathname.slice(mount.length);
    const file = resolve(root,subpath || 'index.html');
    const rel = relative(root,file);
    if (isAbsolute(rel) || rel.startsWith('..') || !mime[extname(file)]) { res.writeHead(404).end(); return; }
    const contents = await readFile(file);
    res.writeHead(200,{'Content-Type':mime[extname(file)],'Cache-Control':'no-cache'}).end(contents);
  } catch { res.writeHead(404).end(); }
}).listen(Number(port),'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+mount));

