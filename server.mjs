// Servidor alternativo API Banco Inter - CA FINANCEIRO
// Roda em qualquer host Node (Render/Railway/VPS). Segredos SOMENTE em variaveis de ambiente do host.
// Variaveis: INTER_CLIENT_ID, INTER_CLIENT_SECRET, INTER_CERT (PEM), INTER_KEY (PEM), API_TOKEN (senha p/ chamar este servidor)
import https from 'node:https';
import http from 'node:http';
import jsQR from 'jsqr';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const { INTER_CLIENT_ID, INTER_CLIENT_SECRET, INTER_CERT, INTER_KEY, API_TOKEN, DROPBOX_TOKEN, PORT=3000 } = process.env;
const unesc = s => (s||'').replace(/\\n/g,'\n');
let tokenCache = null;

function interRequest(path, method='GET', body=null, headers={}) {
  return new Promise((resolve,reject)=>{
    const data = body ? (typeof body==='string'?body:JSON.stringify(body)) : null;
    const req = https.request({
      hostname:'cdpj.partners.bancointer.com.br', path, method,
      cert: unesc(INTER_CERT), key: unesc(INTER_KEY),
      headers:{...headers, ...(data?{'Content-Length':Buffer.byteLength(data)}:{})}
    }, res=>{ let b=''; res.on('data',c=>b+=c); res.on('end',()=>resolve({status:res.statusCode, body:b})); });
    req.on('error',reject); if(data) req.write(data); req.end();
  });
}

async function getToken(scope='extrato.read') {
  if (tokenCache && tokenCache.exp > Date.now()+60000) return tokenCache.value;
  const form = new URLSearchParams({client_id:INTER_CLIENT_ID, client_secret:INTER_CLIENT_SECRET, grant_type:'client_credentials', scope});
  const r = await interRequest('/oauth/v2/token','POST',form.toString(),{'Content-Type':'application/x-www-form-urlencoded'});
  if (r.status!==200) throw new Error(`token ${r.status} ${r.body.slice(0,300)}`);
  const j = JSON.parse(r.body);
  tokenCache = { value:j.access_token, exp:Date.now()+(j.expires_in||3600)*1000 };
  return j.access_token;
}

const PASTAS = { pendentes:['IPTU','Condominio','Bombeiros'], pagos:['IPTU','Condominio','Bombeiros'] };
async function dropboxListar(path){
  const r = await fetch('https://api.dropboxapi.com/2/files/list_folder',{method:'POST',
    headers:{Authorization:`Bearer ${DROPBOX_TOKEN}`,'Content-Type':'application/json'},
    body:JSON.stringify({path})});
  if(!r.ok) throw new Error(`dropbox ${r.status} ${(await r.text()).slice(0,200)}`);
  const j = await r.json();
  return (j.entries||[]).filter(e=>e['.tag']==='file' && e.name!=='LEIA.txt')
    .map(e=>({nome:e.name, id:e.id, tamanho:e.size, modificado:e.server_modified}));
}
http.createServer(async (req,res)=>{
  const send=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'x-api-token, content-type'});res.end(JSON.stringify(obj));};
  if (req.method==='OPTIONS') return send(200,{ok:true});
  if (req.url==='/health') return send(200,{ok:true});
  if (!API_TOKEN || req.headers['x-api-token']!==API_TOKEN) return send(401,{ok:false,erro:'nao autorizado'});
  try{
    if (req.url==='/saldo') {
      const t = await getToken('extrato.read');
      const r = await interRequest('/banking/v2/saldo','GET',null,{Authorization:`Bearer ${t}`});
      return send(r.status===200?200:502,{ok:r.status===200,status:r.status,resultado:r.body.slice(0,2000)});
    }
    if (req.url==='/pastas') {
      const base='/Sistema CA IMÓVEIS-PE/Processamento_PDFs';
      const out={};
      for (const [lado,cats] of Object.entries(PASTAS)) { out[lado]={};
        for (const c of cats) out[lado][c.toLowerCase()]=await dropboxListar(`${base}/${lado==='pendentes'?'Pendentes':'Pagos'}/${c}`); }
      return send(200,{ok:true,pastas:out});
    }
    if (req.url.startsWith('/preparar')) {
      const u = new URL(req.url,'http://x');
      const path = u.searchParams.get('id') || u.searchParams.get('path');
      const r = await fetch('https://content.dropboxapi.com/2/files/download',{method:'POST',
        headers:{Authorization:`Bearer ${DROPBOX_TOKEN}`,'Dropbox-API-Arg':JSON.stringify({path}).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))}});
      if(!r.ok) return send(502,{ok:false,erro:'download '+r.status+' '+(await r.text()).slice(0,200)});
      const buf = Buffer.from(await r.arrayBuffer());
      const doc = await pdfjs.getDocument({data:new Uint8Array(buf)}).promise;
      let copiaCola = null, valor = null;
      for (let n=1;n<=doc.numPages && !copiaCola;n++) {
        const page = await doc.getPage(n);
        const tc = await page.getTextContent();
        const mv = tc.items.map(i=>i.str).join(' ').match(/R\$\s*([\d.]+,\d{2})/);
        if (mv && valor===null) valor = parseFloat(mv[1].replace(/\./g,'').replace(',','.'));
        const ops = await page.getOperatorList();
        const names = [...new Set(ops.fnArray.map((f,i)=>f===pdfjs.OPS.paintImageXObject?ops.argsArray[i][0]:null).filter(Boolean))];
        for (const nome of names) {
          const img = await new Promise(r=>page.objs.get(nome,r));
          if (!img?.data) continue;
          const rgba = new Uint8ClampedArray(img.width*img.height*4);
          const canais = img.data.length/(img.width*img.height);
          for (let i=0;i<img.width*img.height;i++){
            rgba[i*4]=img.data[i*canais]; rgba[i*4+1]=canais>1?img.data[i*canais+1]:img.data[i*canais];
            rgba[i*4+2]=canais>2?img.data[i*canais+2]:img.data[i*canais]; rgba[i*4+3]=255;
          }
          const code = jsQR(rgba,img.width,img.height);
          if (code) { copiaCola = code.data; break; }
        }
      }
      return send(200,{ok:!!copiaCola, copiaCola, valor, bytes: buf.length});
    }
    if (req.url==='/pagar-pix' && req.method==='POST') {
      let raw=''; for await (const c of req) raw+=c;
      const { copiaCola, descricao, valor } = JSON.parse(raw||'{}');
      if (!copiaCola) return send(400,{ok:false,erro:'copiaCola obrigatorio'});
      const t = await getToken('pagamento-pix.write');
      const r = await interRequest('/banking/v2/pix','POST',
        { valor: Number(valor)||0, dataPagamento: new Date().toISOString().slice(0,10),
          descricao: (descricao||'').slice(0,140), destinatario: { tipo:'PIX_COPIA_E_COLA', pixCopiaECola: copiaCola } },
        { Authorization:`Bearer ${t}`, 'Content-Type':'application/json' });
      return send(r.status>=200&&r.status<300?200:502,{ok:r.status>=200&&r.status<300,status:r.status,resultado:r.body.slice(0,2000)});
    }
    if (req.url==='/token-teste') { await getToken('extrato.read'); return send(200,{ok:true,token:'obtido'}); }
    return send(404,{ok:false,erro:'rota nao existe'});
  }catch(e){ return send(502,{ok:false,erro:String(e).slice(0,500)}); }
}).listen(PORT,()=>console.log('inter-server na porta',PORT));
