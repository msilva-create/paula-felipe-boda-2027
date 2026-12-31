const enc=new TextEncoder();
const ownerCookie='__Host-boda_admin',guestCookie='__Host-boda_guest';
const adminConfigured=env=>typeof env.ADMIN_PASSWORD==='string'&&env.ADMIN_PASSWORD.length>=16;
const toHex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');

function equal(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
  let diff=0;
  for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}

async function sign(secret,data){
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return toHex(await crypto.subtle.sign('HMAC',key,enc.encode(data)));
}

function cookieValue(request,name){
  return (request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||'';
}

function cookie(name,value,maxAge){
  return name+'='+value+'; Path=/; Max-Age='+maxAge+'; Secure; HttpOnly; SameSite=Lax';
}

async function newSession(env,scope,age){
  const body=String(Math.floor(Date.now()/1000)+age)+'.'+crypto.randomUUID();
  return body+'.'+await sign(env.ADMIN_PASSWORD,scope+':'+body);
}

async function hasSession(request,env,name,scope){
  if(!adminConfigured(env))return false;
  const val=cookieValue(request,name);
  const m=/^(\d{10})\.([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(val);
  if(!m||Number(m[1])<Math.floor(Date.now()/1000))return false;
  return equal(m[3],await sign(env.ADMIN_PASSWORD,scope+':'+m[1]+'.'+m[2]));
}

const owner=(request,env)=>hasSession(request,env,ownerCookie,'ADMIN');
const guestMedia=(request,env)=>hasSession(request,env,guestCookie,'GUEST');

async function guestPage(guest,env){
  if(!adminConfigured(env))return html('<h1>Invitación en preparación</h1><p>Vuelve a intentarlo más tarde.</p>',503);
  const page=invitation(guest);
  page.headers.append('Set-Cookie',cookie(guestCookie,await newSession(env,'GUEST',86400),86400));
  return page;
}

const go=(url,setCookie)=>new Response(null,{
  status:303,
  headers:{...headers,'Location':url,...(setCookie?{'Set-Cookie':setCookie}:{})}
});

function loginPage(error='',status=200,env){
  const ready=adminConfigured(env);
  return html('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paula & Felipe · Panel privado</title><style>body{margin:0;background:#fff7f3;color:#493139;min-height:100vh;display:grid;place-items:center;font:16px/1.55 Arial,sans-serif}main{width:min(370px,calc(100vw - 64px));padding:36px;background:#fffdf8;border:1px solid #e4c8d1;border-radius:140px 140px 24px 24px;text-align:center}h1{font:italic 36px Georgia;color:#773e4d}input,button{font:inherit;width:100%;box-sizing:border-box;padding:13px;border:1px solid #d8b7c2;border-radius:8px;margin:8px 0}button{background:#773e4d;color:white;cursor:pointer}label{display:block;text-align:left}.error{color:#a52641}</style></head><body><main><h1>Paula &amp; Felipe</h1><p>Panel privado de invitados</p>'+(!ready?'<p>La organización todavía debe configurar su clave de acceso en Cloudflare.</p>':'<form method="post" action="/admin/login"><label for="password">Contraseña</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="300"><button type="submit">Entrar al panel</button></form>')+(error?'<p role="alert" class="error">'+safe(error)+'</p>':'')+'</main></body></html>',status);
}

let schemaReady;

async function ensureDb(env){
  if(!env.DB)throw new Error('Falta configurar DB en Cloudflare');
  if(!schemaReady)schemaReady=(async()=>{
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS invitations (token TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),seats INTEGER NOT NULL CHECK(seats BETWEEN 1 AND 50),side TEXT NOT NULL DEFAULT 'Sin asignar' CHECK(side IN ('Paula','Felipe','Sin asignar')),rsvp_count INTEGER CHECK(rsvp_count BETWEEN 0 AND seats),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,responded_at TEXT)").run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS login_attempts (address TEXT PRIMARY KEY,bucket INTEGER NOT NULL,attempts INTEGER NOT NULL)").run();
  })().catch(e=>{
    schemaReady=undefined;
    throw e;
  });
  await schemaReady;
}

async function login(request,env){
  if(!adminConfigured(env))return loginPage('',503,env);
  await ensureDb(env);

  const bucket=Math.floor(Date.now()/900000);
  const address=await sign(env.ADMIN_PASSWORD,'IP:'+(request.headers.get('CF-Connecting-IP')||'unknown'));

  await env.DB.prepare('DELETE FROM login_attempts WHERE bucket<?').bind(bucket-2).run();

  const attempt=await env.DB.prepare('INSERT INTO login_attempts(address,bucket,attempts) VALUES(?,?,1) ON CONFLICT(address) DO UPDATE SET attempts=CASE WHEN bucket=excluded.bucket THEN attempts+1 ELSE 1 END,bucket=excluded.bucket RETURNING attempts').bind(address,bucket).first();

  if(attempt.attempts>8)return loginPage('Demasiados intentos. Intenta de nuevo en unos minutos.',429,env);

  const data=await request.formData();
  const password=data.get('password');

  if(typeof password!=='string'||password.length>300)return loginPage('Contraseña incorrecta.',401,env);

  const provided=await sign(env.ADMIN_PASSWORD,'VERIFY:'+password);
  const expected=await sign(env.ADMIN_PASSWORD,'VERIFY:'+env.ADMIN_PASSWORD);

  if(!equal(provided,expected))return loginPage('Contraseña incorrecta.',401,env);

  await env.DB.prepare('DELETE FROM login_attempts WHERE address=?').bind(address).run();

  const age=43200;
  return go('/admin',cookie(ownerCookie,await newSession(env,'ADMIN',age),age));
}

async function sheetsAuthorized(request,env){
  const supplied=request.headers.get('Authorization')||'';
  if(!supplied.startsWith('Bearer ')||supplied.length>512)return false;
  const token=supplied.slice(7);
  const linked=/^sheets-v1\.([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(token);

  if(linked){
    if(!adminConfigured(env))return false;
    return equal(linked[2],await sign(env.ADMIN_PASSWORD,'SHEETS_CONNECT_V1:'+linked[1]));
  }

  if(typeof env.SHEETS_SYNC_KEY!=='string'||env.SHEETS_SYNC_KEY.length<24)return false;
  return equal(await sign(env.SHEETS_SYNC_KEY,token),await sign(env.SHEETS_SYNC_KEY,env.SHEETS_SYNC_KEY));
}
