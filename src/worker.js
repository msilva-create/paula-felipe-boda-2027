const safe=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive','Referrer-Policy':'same-origin','X-Content-Type-Options':'nosniff'};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
const html=(v,status=200)=>new Response(v,{status,headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
const fail=(error,status=400)=>json({error},status);
const validToken=t=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(t||'');

function seatLabel(n){
  return n===1?'1 lugar reservado para ti':n+' lugares reservados'
}

function invitation(guest){
  const state={
    token:guest.token||'',
    seats:guest.seats,
    rsvp_count:guest.rsvp_count,
    demo:!!guest.demo
  };

  const values={
    '%%GUEST_NAME%%':safe(guest.name),
    '%%SEATS_LABEL%%':safe(seatLabel(guest.seats)),
    '%%GUEST_JSON%%':JSON.stringify(state).replaceAll('<','\\u003c')
  };

  return html(invitationHTML.replace(/%%(?:GUEST_NAME|SEATS_LABEL|GUEST_JSON)%%/g,key=>values[key]))
}

function input(item){
  if(!item||typeof item.name!=='string')return null;
  const name=item.name.trim();
  const seats=item.seats;
  if(!name||name.length>120||!Number.isInteger(seats)||seats<1||seats>50)return null;
  const side=item.side||'Sin asignar';
  if(!['Paula','Felipe','Sin asignar'].includes(side))return null;
  return {name,seats,side}
}

async function find(env,token){
  return env.DB.prepare('SELECT token,name,seats,side,rsvp_count,created_at,responded_at FROM invitations WHERE token=?').bind(token).first()
}

const notFound=()=>html('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invitación no encontrada</title><body style="font:18px Georgia;padding:60px 25px;text-align:center;background:#f5f1e9;color:#302b28"><h1>Invitación no disponible</h1><p>Por favor, revisa el enlace que recibiste o contacta a Paula y Felipe.</p></body></html>',404);

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    const path=url.pathname;
    const method=request.method;

    if(method!=='GET'&&method!=='HEAD'){
      const origin=request.headers.get('origin');
      if(origin&&origin!==url.origin)return fail('Origen no permitido.',403);
    }

    try{

      // ARCHIVOS MULTIMEDIA COMPATIBLES CON IPHONE Y ANDROID

      if(path.startsWith('/media/')&&(method==='GET'||method==='HEAD')){
        const name=path.slice(7);

        if(!Object.hasOwn(MEDIA,name))
          return new Response(null,{status:404,headers});

        if(!(await owner(request,env))&&!(await guestMedia(request,env)))
          return new Response(null,{status:403,headers});

        const type=MEDIA[name].type;
        const playable=type.startsWith('video/')||type.startsWith('audio/');
        const range=playable&&method==='GET'?request.headers.get('Range'):null;

        let assetRequest=request;

        if(range){
          const requestHeaders=new Headers(request.headers);

          for(const key of ['Range','If-Range','If-None-Match','If-Modified-Since'])
            requestHeaders.delete(key);

          assetRequest=new Request(request,{headers:requestHeaders});
        }

        const asset=await env.ASSETS.fetch(assetRequest);
        const h=new Headers(asset.headers);

        for(const [k,v] of Object.entries(headers))h.set(k,v);

        h.set('Content-Type',type);

        if(playable&&asset.status===200){
          h.set('Accept-Ranges','bytes');

          if(range){
            const bytes=await asset.arrayBuffer();
            const size=bytes.byteLength;
            const match=/^bytes=(\d*)-(\d*)$/i.exec(range.trim());

            let start=0;
            let end=size-1;

            if(match&&(match[1]||match[2])){
              if(!match[1]){
                start=Math.max(0,size-Number(match[2]));
              }else{
                start=Number(match[1]);
                if(match[2])end=Math.min(end,Number(match[2]));
              }
            }else{
              start=size;
            }

            h.delete('Content-Encoding');
            h.delete('Content-Range');

            if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start){
              h.set('Content-Range','bytes */'+size);
              h.set('Content-Length','0');
              return new Response(null,{status:416,headers:h});
            }

            const partial=bytes.slice(start,end+1);

            h.set('Content-Range','bytes '+start+'-'+end+'/'+size);
            h.set('Content-Length',String(partial.byteLength));

            return new Response(partial,{status:206,headers:h});
          }
        }

        return new Response(method==='HEAD'?null:asset.body,{status:asset.status,headers:h});
      }

      // VISTA PREVIA DE BORRADORES

      if(path==='/preview'&&method==='GET'){
        if(!(await owner(request,env)))return go('/admin');

        const guest=input({
          name:url.searchParams.get('name'),
          seats:Number(url.searchParams.get('seats'))
        });

        if(!guest)return fail('Revisa el nombre y los cupos.');

        return guestPage({...guest,rsvp_count:null,demo:true},env);
      }

      if(path==='/'&&method==='GET'){
        if(!(await owner(request,env)))return notFound();

        return guestPage({
          name:'Invitación de ejemplo',
          seats:2,
          rsvp_count:null,
          demo:true
        },env);
      }

      // PANEL PRIVADO

      if(path==='/admin'&&method==='GET'){
        if(!(await owner(request,env)))return loginPage('',200,env);
        return html(adminHTML);
      }

      if(path==='/admin/login'&&method==='POST')
        return login(request,env);

      if(path==='/admin/logout'&&method==='POST')
        return go('/admin',cookie(ownerCookie,'',0));

      // CONEXIÓN CON GOOGLE SHEETS

      if(path==='/api/sheets/invitations'&&method==='GET'){
        if(!(await sheetsAuthorized(request,env)))
          return fail('Acceso no autorizado.',403);

        await ensureDb(env);

        const result=await env.DB.prepare('SELECT token,name,seats,side,rsvp_count,created_at,responded_at FROM invitations ORDER BY side,name COLLATE NOCASE').all();

        return json({invitations:result.results,origin:url.origin});
      }

      if(path==='/api/sheets/card'&&method==='POST'){
        if(!(await sheetsAuthorized(request,env)))
          return fail('Acceso no autorizado.',403);

        const body=await request.json();

        let guest;
        let draft=false;

        if(body?.mode==='draft'){
          guest=input(body);
          draft=true;

          if(!guest)return fail('Revisa el nombre y los cupos.');

        }else if(body?.mode==='final'&&validToken(body.token)){

          await ensureDb(env);
          guest=await find(env,body.token);

          if(!guest)return fail('Invitación no encontrada.',404);

          if(body.expected_name!==guest.name||body.expected_seats!==guest.seats)
            return fail('La invitación cambió; vuelve a sincronizar.',409);

        }else{
          return fail('Solicitud de tarjeta inválida.');
        }

        const bytes=pdfInvitation(guest,url.origin,draft);

        return new Response(bytes,{
          headers:{
            ...headers,
            'Content-Type':'application/pdf',
            'Content-Disposition':'attachment; filename="'+(draft?'BORRADOR_':'')+pdfFilename(guest)+'"',
            'Content-Length':String(bytes.length)
          }
        });
      }

      if(path==='/api/sheets/names'&&method==='POST'){
        if(!(await sheetsAuthorized(request,env)))
          return fail('Acceso no autorizado.',403);

        await ensureDb(env);

        const items=(await request.json())?.updates;

        if(!Array.isArray(items)||items.length>100)
          return fail('Actualización inválida.');

        const ids=new Set();

        for(const x of items){
          if(!x||!validToken(x.token)||ids.has(x.token)||typeof x.expected_name!=='string'||typeof x.name!=='string'||!x.name.trim()||x.name.trim().length>120)
            return fail('Nombre o invitación inválidos.');

          ids.add(x.token);
        }

        if(!items.length)return json({results:[]});

        const results=await env.DB.batch(
          items.map(x=>env.DB.prepare('UPDATE invitations SET name=? WHERE token=? AND name=?').bind(x.name.trim(),x.token,x.expected_name))
        );

        return json({
          results:items.map((x,i)=>({
            token:x.token,
            ok:!!results[i].meta.changes
          }))
        });
      }

      if(path==='/api/sheets/create'&&method==='POST'){
        if(!(await sheetsAuthorized(request,env)))
          return fail('Acceso no autorizado.',403);

        await ensureDb(env);

        const items=(await request.json())?.invitations;

        if(!Array.isArray(items)||!items.length||items.length>100)
          return fail('Selecciona de 1 a 100 invitados listos.');

        const ids=new Set();

        const validated=items.map(x=>{
          const v=input(x);

          if(!v||!['Paula','Felipe'].includes(v.side)||typeof x.source_id!=='string'||!(/^[A-Za-z0-9_-]{12,180}:(Paula|Felipe):[A-Za-z0-9_-]{1,80}$/).test(x.source_id)||!x.source_id.includes(':'+v.side+':')||ids.has(x.source_id))
            return null;

          ids.add(x.source_id);

          return {...v,source_id:x.source_id};
        });

        if(validated.some(x=>!x))
          return fail('Hay filas incorrectas. Revisa ID, nombre y cupos.');

        await env.DB.prepare('CREATE TABLE IF NOT EXISTS sheet_guest_links (source_id TEXT PRIMARY KEY NOT NULL, token TEXT UNIQUE NOT NULL)').run();

        const created=[];

        for(const x of validated){
          const token=crypto.randomUUID();

          await env.DB.batch([
            env.DB.prepare('INSERT INTO invitations(token,name,seats,side) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM sheet_guest_links WHERE source_id=?)').bind(token,x.name,x.seats,x.side,x.source_id),

            env.DB.prepare('INSERT OR IGNORE INTO sheet_guest_links(source_id,token) SELECT ?,? WHERE EXISTS (SELECT 1 FROM invitations WHERE token=?)').bind(x.source_id,token,token)
          ]);

          const mapped=await env.DB.prepare('SELECT token FROM sheet_guest_links WHERE source_id=?').bind(x.source_id).first();

          const guest=mapped&&await find(env,mapped.token);

          created.push({
            source_id:x.source_id,
            invitation:guest||null
          });
        }

        return json({results:created});
      }

      // INVITACIONES PERSONALIZADAS

      if(path.startsWith('/i/')&&method==='GET'){
        const token=path.slice(3);

        if(!validToken(token))return notFound();

        await ensureDb(env);

        const guest=await find(env,token);

        return guest?guestPage(guest,env):notFound();
      }

      // CONFIRMACIONES DE ASISTENCIA

      if(path.startsWith('/api/rsvp/')&&method==='POST'){
        const token=path.slice('/api/rsvp/'.length);

        if(!validToken(token))
          return fail('Invitación no encontrada.',404);

        await ensureDb(env);

        const guest=await find(env,token);

        if(!guest)return fail('Invitación no encontrada.',404);

        const body=await request.json();
        const n=body?.count;

        if(!Number.isInteger(n)||n<0||n>guest.seats)
          return fail('Selecciona una cantidad válida de asistentes.');

        const result=await env.DB.prepare('UPDATE invitations SET rsvp_count=?,responded_at=CURRENT_TIMESTAMP WHERE token=? AND seats>=?').bind(n,token,n).run();

        if(!result.meta.changes)
          return fail('La invitación cambió. Recarga la página.',409);

        return json({count:n});
      }

      // ADMINISTRACIÓN DE INVITADOS

      if(path==='/api/admin/invitations'||path.startsWith('/api/admin/invitations/')){

        if(!(await owner(request,env)))
          return fail('Acceso reservado a la organización.',403);

        await ensureDb(env);

        if(path==='/api/admin/invitations'&&method==='GET'){
          const result=await env.DB.prepare('SELECT token,name,seats,side,rsvp_count,created_at,responded_at FROM invitations ORDER BY created_at DESC,name COLLATE NOCASE').all();

          return json({invitations:result.results});
        }

        if(path==='/api/admin/invitations'&&method==='POST'){
          const body=await request.json();
          const items=body?.invitations;

          if(!Array.isArray(items)||items.length<1||items.length>100)
            return fail('Crea hasta 100 invitaciones por vez.');

          const validated=items.map(input);

          if(validated.some(x=>!x))
            return fail('Cada invitación requiere un nombre y entre 1 y 50 cupos.');

          const invites=validated.map(x=>({
            ...x,
            token:crypto.randomUUID(),
            rsvp_count:null
          }));

          await env.DB.batch(
            invites.map(x=>env.DB.prepare('INSERT INTO invitations (token,name,seats,side) VALUES (?,?,?,?)').bind(x.token,x.name,x.seats,x.side))
          );

          return json({invitations:invites},201);
        }

        const pdfMatch=/^\/api\/admin\/invitations\/([0-9a-f-]+)\/pdf$/.exec(path);

        if(pdfMatch&&method==='GET'){
          const token=pdfMatch[1];

          if(!validToken(token))
            return fail('Invitación no encontrada.',404);

          const guest=await find(env,token);

          if(!guest)return fail('Invitación no encontrada.',404);

          const bytes=pdfInvitation(guest,url.origin);

          return new Response(bytes,{
            headers:{
              ...headers,
              'Content-Type':'application/pdf',
              'Content-Disposition':'attachment; filename="'+pdfFilename(guest)+'"',
              'Content-Length':String(bytes.length)
            }
          });
        }

        const token=path.slice('/api/admin/invitations/'.length);

        if(!validToken(token))
          return fail('Invitación no encontrada.',404);

        const guest=await find(env,token);

        if(!guest)return fail('Invitación no encontrada.',404);

        if(method==='PUT'){
          const v=input(await request.json());

          if(!v)return fail('Nombre y cupos no válidos.');

          if(guest.rsvp_count!==null&&v.seats<guest.rsvp_count)
            return fail('Los cupos no pueden ser menores que las personas ya confirmadas.');

          const result=await env.DB.prepare('UPDATE invitations SET name=?,seats=?,side=? WHERE token=? AND (rsvp_count IS NULL OR rsvp_count<=?)').bind(v.name,v.seats,v.side,token,v.seats).run();

          if(!result.meta.changes)
            return fail('La confirmación cambió; actualiza el listado.',409);

          return json({ok:true});
        }

        if(method==='DELETE'){
          await env.DB.prepare('DELETE FROM invitations WHERE token=?').bind(token).run();

          return json({ok:true});
        }

        return fail('Método no permitido.',405);
      }

      return notFound();

    }catch(err){
      if(err instanceof SyntaxError)
        return fail('Solicitud inválida.');

      console.error('Wedding site error',err?.message);

      return fail('No pudimos completar la operación. Intenta nuevamente.',500);
    }
  }
};
