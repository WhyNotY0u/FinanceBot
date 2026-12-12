// Local, isolated visual review. Never contacts Telegram or reads private files.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {previewFixture} from '../mini-app/preview/fixture.mjs';

const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const root=path.join(workspace,'mini-app','dist');
const port=Number(process.env.PREVIEW_PORT||4186);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid PREVIEW_PORT');
const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const payload=JSON.stringify(previewFixture(day)),id=crypto.randomUUID();
const parts=[];for(let index=0;index<payload.length;index+=3900)parts.push(payload.slice(index,index+3900));
const seed={mf1_head:JSON.stringify({current:{id,version:1,chunks:parts.length,hash:crypto.createHash('sha256').update(payload).digest('hex')},previous:null})};
parts.forEach((value,index)=>seed['mf1_rev_'+id+'_'+index]=value);
function installPreview(seed){
  const prefix='wonderland-preview-cloud-';
  if(new URLSearchParams(location.search).get('reset')==='1'){
    Object.keys(localStorage).filter(key=>key.startsWith(prefix)).forEach(key=>localStorage.removeItem(key));
    localStorage.removeItem('mf-christmas-appearance-v1');localStorage.removeItem('mf-hide');
  }
  if(!localStorage.getItem(prefix+'initialized')){
    for(const [key,value] of Object.entries(seed))localStorage.setItem(prefix+key,value);
    localStorage.setItem(prefix+'initialized','true');
  }
  const handlers={};let failure=false,delay=0;
  window.__wonderlandPreview={
    setFailure(value){failure=Boolean(value);},
    setDelay(value){delay=Math.max(0,Math.min(2000,Number(value)||0));},
    trigger(event){for(const handler of handlers[event]||[])handler();},
    getLedger(){
      const head=JSON.parse(localStorage.getItem(prefix+'mf1_head')),revision=head.current;
      let value='';for(let i=0;i<revision.chunks;i++)value+=localStorage.getItem(prefix+'mf1_rev_'+revision.id+'_'+i);
      return JSON.parse(value);
    }
  };
  window.Telegram={WebApp:{initData:'isolated-synthetic-preview',colorScheme:'dark',isActive:true,ready(){},expand(){},
    onEvent(event,handler){(handlers[event]??=new Set()).add(handler);},
    offEvent(event,handler){handlers[event]?.delete(handler);},
    HapticFeedback:{impactOccurred(){},notificationOccurred(){}},
    CloudStorage:{
      getItem(key,callback){callback(null,localStorage.getItem(prefix+key)||'');},
      getItems(keys,callback){callback(null,Object.fromEntries(keys.map(key=>[key,localStorage.getItem(prefix+key)||''])));},
      setItem(key,value,callback){setTimeout(()=>{if(failure){callback('Synthetic storage rejection',false);return;}localStorage.setItem(prefix+key,value);callback(null,true);},delay);},
      getKeys(callback){callback(null,Object.keys(localStorage).filter(key=>key.startsWith(prefix+'mf1_')).map(key=>key.slice(prefix.length)));},
      removeItems(keys,callback){keys.forEach(key=>localStorage.removeItem(prefix+key));callback(null,true);}
    }
  }};
}
const mock='('+installPreview.toString()+')('+JSON.stringify(seed)+');';
const mime={'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp','.avif':'image/avif','.png':'image/png','.json':'application/json','.html':'text/html; charset=utf-8'};
const server=http.createServer((request,response)=>{
  try{
    const pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);
    if(pathname==='/__preview-fixture.js'){response.writeHead(200,{'Content-Type':mime['.js'],'Cache-Control':'no-store'});response.end(mock);return;}
    const target=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    if(!target.startsWith(root+path.sep)){response.writeHead(403).end();return;}
    let data=fs.readFileSync(target);
    if(target.endsWith('index.html')){
      let html=data.toString('utf8').replace(/<script src="https:\/\/telegram\.org\/js\/telegram-web-app\.js[^\"]*"><\/script>/,'<script src="/__preview-fixture.js"></script>');
      html=html.replace('<body>','<body><div class="preview-notice" style="position:relative;z-index:5;padding:7px;text-align:center;color:#ede2ff;background:#171c38;font:10px system-ui;letter-spacing:.08em">ПРЕДПРОСМОТР · ТОЛЬКО СИНТЕТИЧЕСКИЕ ДАННЫЕ</div>');
      data=Buffer.from(html);
    }
    response.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});response.end(data);
  }catch{response.writeHead(404).end('Not found');}
});
server.listen(port,'127.0.0.1',()=>console.log('Christmas Wonderland preview: http://127.0.0.1:'+port+'/ (synthetic data only)'));
