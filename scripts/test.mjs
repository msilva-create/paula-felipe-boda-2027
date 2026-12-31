import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
const db=new DatabaseSync(':memory:');
const prepared=(sql,vals=[])=>({bind:(...v)=>prepared(sql,v),first:async()=>db.prepare(sql).get(...vals)||null,all:async()=>({results:db.prepare(sql).all(...vals)}),run:async()=>({meta:{changes:Number(db.prepare(sql).run(...vals).changes)}})});
const origin='https://boda.example.test';
const env={ADMIN_PASSWORD:'Example-only-password-for-tests-924',SHEETS_SYNC_KEY:'Example-only-sheet-key-for-tests-012345',DB:{prepare:prepared,batch:async items=>Promise.all(items.map(x=>x.run()))},ASSETS:{fetch:async req=>{
  const path=new URL(req.url).pathname;
  const bytes=readFileSync('dist/assets'+path);
  return new Response(req.method==='HEAD'?null:bytes,{headers:{'Content-Length':String(bytes.length)}})
}}};
function call(path,{method='GET',body,cookie,headers={}}={}){
  const h={...headers,...(cookie?{Cookie:cookie}:{}),...(method==='POST'||method==='PUT'?{Origin:origin}:{}),...(body&&typeof body!=='string'?{'Content-Type':'application/json'}:{})};
  return worker.fetch(new Request(origin+path,{method,headers:h,body:body?(typeof body==='string'?body:JSON.stringify(body)):undefined}),env);
}
test('Private administration, PDF, invite side, guest media, RSVP and read-only sheet synchronization',async()=>{
  assert.equal((await call('/api/admin/invitations')).status,403);
  assert.equal((await call('/media/ring-sunset.webp')).status,403);
  assert.equal((await call('/api/sheets/invitations')).status,403);
  // The previous host's trusted identity header must not work on this independent host.
  assert.equal((await call('/api/admin/invitations',{headers:{'oai-authenticated-user-email':'fake@example.test'}})).status,403);
  const form=await call('/admin');assert.match(await form.text(),/Contraseña/);
  const bad=await call('/admin/login',{method:'POST',body:'password=wrong',headers:{'Content-Type':'application/x-www-form-urlencoded'}});assert.equal(bad.status,401);
  const logged=await call('/admin/login',{method:'POST',body:'password='+encodeURIComponent(env.ADMIN_PASSWORD),headers:{'Content-Type':'application/x-www-form-urlencoded'}});assert.equal(logged.status,303);
  assert.match(logged.headers.get('set-cookie'),/HttpOnly/);
  const admin=logged.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/admin/invitations',{cookie:admin})).status,200);
  assert.equal((await call('/api/admin/invitations',{cookie:admin+'bad'})).status,403);
  const created=await call('/api/admin/invitations',{method:'POST',cookie:admin,body:{invitations:[{name:'Familia García',seats:3,side:'Paula'}]}});
  assert.equal(created.status,201);
  const {token}= (await created.json()).invitations[0];
  const page=await call('/i/'+token);assert.equal(page.status,200);
  const markup=await page.text();assert.match(markup,/Familia García/);assert.match(markup,/3 lugares reservados/);assert.match(markup,/Agradecemos evitar el blanco en mujeres/);assert.doesNotMatch(markup,/href="\/admin"/);
  const guest=page.headers.get('set-cookie').split(';')[0];
  const media=await call('/media/ring-sunset.webp',{cookie:guest});assert.equal(media.status,200);assert.equal(media.headers.get('content-type'),'image/webp');
  assert.equal((await call('/api/admin/invitations',{cookie:guest})).status,403);
  assert.equal((await call('/api/admin/invitations/'+token+'/pdf')).status,403);
  const pdf=await call('/api/admin/invitations/'+token+'/pdf',{cookie:admin});assert.equal(pdf.status,200);assert.equal(pdf.headers.get('content-type'),'application/pdf');const raw=Buffer.from(await pdf.arrayBuffer()).toString('latin1');assert.ok(raw.startsWith('%PDF-1.4'));assert.ok(raw.includes(Buffer.from(origin+'/i/'+token).toString('hex')));
  assert.equal((await call('/api/rsvp/'+token,{method:'POST',body:{count:4}})).status,400);
  assert.equal((await call('/api/rsvp/'+token,{method:'POST',body:{count:2}})).status,200);
  const sheet=await call('/api/sheets/invitations',{headers:{Authorization:'Bearer '+env.SHEETS_SYNC_KEY}});assert.equal(sheet.status,200);
  const rows=(await sheet.json()).invitations;assert.equal(rows.length,1);assert.equal(rows[0].rsvp_count,2);assert.equal(rows[0].side,'Paula');
  assert.equal((await call('/api/admin/invitations',{headers:{Authorization:'Bearer '+env.SHEETS_SYNC_KEY}})).status,403);
  assert.equal((await call('/api/admin/invitations/'+token,{method:'PUT',cookie:admin,body:{name:'Familia García Núñez',seats:4,side:'Felipe'}})).status,200);
  assert.match(await (await call('/i/'+token)).text(),/Familia García Núñez/);
  const revised=(await (await call('/api/sheets/invitations',{headers:{Authorization:'Bearer '+env.SHEETS_SYNC_KEY}})).json()).invitations[0];assert.equal(revised.side,'Felipe');assert.equal(revised.rsvp_count,2);assert.equal(revised.seats,4);
  assert.equal((await call('/api/rsvp/'+token,{method:'POST',body:{count:0}})).status,200);
  const declined=(await (await call('/api/sheets/invitations',{headers:{Authorization:'Bearer '+env.SHEETS_SYNC_KEY}})).json()).invitations[0];assert.equal(declined.rsvp_count,0);
  assert.equal((await call('/api/admin/invitations/'+token,{method:'DELETE',cookie:admin})).status,200);
  assert.equal((await call('/i/'+token)).status,404);
  assert.equal((await call('/admin/logout',{method:'POST',cookie:admin})).status,303);
});
