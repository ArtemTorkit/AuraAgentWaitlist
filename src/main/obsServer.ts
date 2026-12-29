import { createServer, type Server } from 'node:http';

export interface ObsSnapshot { character: string; state: string; reply: string; }
export interface ObsServer { url: string; close(): Promise<void>; }

const overlayHtml = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden;background:transparent}
body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#f5f3ff}
#companion{width:100vw;height:100vh;padding:2.4vh 1.1vw 1.6vh;display:flex;flex-direction:column;align-items:center}
#character{position:relative;flex:1;min-height:0;width:100%;display:flex;align-items:center;justify-content:center}
#character img{width:100%;height:100%;object-fit:contain;object-position:center center}
#reply{flex:0 0 auto;width:100%;max-height:16vh;overflow:hidden;margin:0 0 .7vh;padding:1.2vh 1vw;border:1px solid rgba(255,255,255,.1);border-radius:1vw;background:rgba(8,9,16,.76);font-size:clamp(14px,1.1vw,22px);line-height:1.45;white-space:pre-wrap;text-shadow:0 1px 3px #000}
#state{position:absolute;bottom:.6vh;left:50%;transform:translateX(-50%);padding:.6vh .8vw;border-radius:20px;background:rgba(10,11,20,.75);font-size:clamp(11px,.8vw,16px);color:#eeeaff;white-space:nowrap}
</style></head><body>
<main id="companion"><section id="character"><img id="character-image" alt="Aura character"><div id="state"></div></section><div id="reply"></div></main>
<script>
const img=document.getElementById('character-image'),reply=document.getElementById('reply'),state=document.getElementById('state');let lastAsset='';
async function update(){try{const response=await fetch('/snapshot',{cache:'no-store'});const data=await response.json();const key=data.character+'/'+data.state;if(key!==lastAsset){img.src='/asset?state='+encodeURIComponent(data.state)+'&v='+encodeURIComponent(data.character);lastAsset=key}reply.textContent=data.reply||'';reply.style.display=data.reply?'block':'none';state.textContent=data.state==='waiting'?'':data.state[0].toUpperCase()+data.state.slice(1)}catch{}}
update();setInterval(update,500);
</script></body></html>`;

export async function startObsServer(getSnapshot: () => ObsSnapshot, getAsset: (state: string) => Buffer | null, preferredPort: number): Promise<ObsServer> {
  let server: Server | null = null;
  let boundPort = 0;
  let lastError: Error | null = null;
  for (let offset = 0; offset < 100; offset += 1) {
    const port = 43000 + ((preferredPort - 43000 + offset) % 2000);
    const candidate = createServer((request, response) => {
      const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Cache-Control', 'no-store');
      if (request.method !== 'GET') { response.writeHead(405).end(); return; }
      if (requestUrl.pathname === '/' || requestUrl.pathname === '/overlay') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(overlayHtml);
        return;
      }
      if (requestUrl.pathname === '/snapshot') {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(getSnapshot()));
        return;
      }
      if (requestUrl.pathname === '/asset') {
        const state = requestUrl.searchParams.get('state') ?? '';
        const data = getAsset(state);
        if (!data) { response.writeHead(404).end(); return; }
        response.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': data.length }).end(data);
        return;
      }
      response.writeHead(404).end();
    });
    try {
      await new Promise<void>((resolve, reject) => {
        candidate.once('error', reject);
        candidate.listen(port, '127.0.0.1', () => { candidate.removeAllListeners('error'); resolve(); });
      });
      server = candidate;
      boundPort = port;
      break;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw lastError;
    }
  }
  if (!server) throw lastError ?? new Error('Could not open a local OBS overlay endpoint.');
  return {
    url: `http://127.0.0.1:${boundPort}/overlay`,
    close: () => new Promise<void>((resolve, reject) => {
      if (!server?.listening) { resolve(); return; }
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}
