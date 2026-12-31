
const safe=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive','Referrer-Policy':'same-origin','X-Content-Type-Options':'nosniff'};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
const html=(v,status=200)=>new Response(v,{status,headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
const fail=(error,status=400)=>json({error},status);
const validToken=t=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(t||'');

function seatLabel(n){
  return n===1?'1 lugar reservado para ti':n+' lugares reservados';
}

function invitation(guest){
  const state={token:guest.token||'',seats:guest.seats,rsvp_count:guest.rsvp_count,demo:!!guest.demo};
  const values={
    '%%GUEST_NAME%%':safe(guest.name),
    '%%SEATS_LABEL%%':safe(seatLabel(guest.seats)),
    '%%GUEST_JSON%%':JSON.stringify(state).replaceAll('<','\\u003c')
  };
  return html(invitationHTML.replace(/%%(?:GUEST_NAME|SEATS_LABEL|GUEST_JSON)%%/g,key=>values[key]));
}

function input(item){
  if(!item||typeof item.name!=='string')return null;
  const name=item.name.trim();
  const seats=item.seats;
  if(!name||name.length>120||!Number.isInteger(seats)||seats<1||seats>50)return null;
  const side=item.side||'Sin asignar';
  if(!['Paula','Felipe','Sin asignar'].includes(side))return null;
  return {name,seats,side};
}

async function find(env,token){
  return env.DB.prepare('SELECT token,name,seats,side,rsvp_count,created_at,responded_at FROM invitations WHERE token=?').bind(token).first();
}

const notFound=()=>html('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invitación no encontrada</title><body style="font:18px Georgia;padding:60px 25px;text-align:center;background:#f5f1e9;color:#302b28"><h1>Invitación no disponible</h1><p>Por favor, revisa el enlace que recibiste o contacta a Paula y Felipe.</p></body></html>',404);

export default {
  async fetch(request,env){
    const url=new URL(request.url),path=url.pathname,method=request.method;

    if(method!=='GET'&&method!=='HEAD'){
      const origin=request.headers.get('origin');
      if(origin&&origin!==url.origin)return fail('Origen no permitido.',403);
    }

    try{
      if(path.startsWith('/media/')&&(method==='GET'||method==='HEAD')){
        const name=path.slice(7);
        if(!Object.hasOwn(MEDIA,name))return new Response(null,{status:404,headers});
        if(!(await owner(request,env))&&!(await guestMedia(request,env)))return new Response(null,{status:403,headers});
        const asset=await env.ASSETS.fetch(request);
        const h=new Headers(asset.headers);
        for(const [k,v] of Object.entries(headers))h.set(k,v);
        h.set('Content-Type',MEDIA[name].type);
        return new Response(asset.body,{status:asset.status,headers:h});
      }

      if(path==='/'&&method==='GET'){
        if(!(await owner(request,env)))return notFound();
        return guestPage({name:'Invitación de ejemplo',seats:2,rsvp_count:null,demo:true},env);
      }

      if(path==='/admin'&&method==='GET'){
        if(!(await owner(request,env)))return loginPage('',200,env);
        return html(adminHTML);
      }

      if(path==='/admin/login'&&method==='POST')return login(request,env);

      if(path==='/admin/logout'&&method==='POST')return go('/admin',cookie(ownerCookie,'',0));

      if(path==='/api/sheets/invitations'&&method==='GET'){
        if(!(await sheetsAuthorized(request,env)))return fail('Acceso no autorizado.',403);
        await ensureDb(env);
        const result=await env.DB.prepare('SELECT token,name,seats,side,rsvp_count,created_at,responded_at FROM invitations ORDER BY side,name COLLATE NOCASE').all();
        return json({invitations:result.results,origin:url.origin});
      }

      if(path.startsWith('/i/')&&method==='GET'){
        const token=path.slice(3);
        if(!validToken(token))return notFound();
        await ensureDb(env);
        const guest=await find(env,token);
        return guest?guestPage(guest,env):notFound();
      }

      if(path.startsWith('/api/rsvp/')&&method==='POST'){
        const token=path.slice('/api/rsvp/'.length);
        if(!validToken(token))return fail('Invitación no encontrada.',404);
        await ensureDb(env);
        const guest=await find(env,token);
        if(!guest)return fail('Invitación no encontrada.',404);
        const body=await request.json(),n=body?.count;
        if(!Number.isInteger(n)||n<0||n>guest.seats)return fail('Selecciona una cantidad válida de asistentes.');
        const result=await env.DB.prepare('UPDATE invitations SET rsvp_count=?,responded_at=CURRENT_TIMESTAMP WHERE token=? AND seats>=?').bind(n,token,n).run();
        if(!result.meta.changes)return fail('La invitación cambió. Recarga la página.',409);
        return json({count:n});
      }

      if(path==='/api/admin/invitations'||path.startsWith('/api/admin/invitations/')){
        if(!(await owner(request,env)))return fail('Acceso reservado a la organización.',403);
        await ensureDb(env);

        if(path==='/api/admin/invitations'&&method==='GET'){
          const result=await env.DB.prepare('SELECT token,name,seats,side,rsvp_count,created_at,responded_at FROM invitations ORDER BY created_at DESC,name COLLATE NOCASE').all();
          return json({invitations:result.results});
        }

        if(path==='/api/admin/invitations'&&method==='POST'){
          const body=await request.json(),items=body?.invitations;
          if(!Array.isArray(items)||items.length<1||items.length>100)return fail('Crea hasta 100 invitaciones por vez.');
          const validated=items.map(input);
          if(validated.some(x=>!x))return fail('Cada invitación requiere un nombre y entre 1 y 50 cupos.');
          const invites=validated.map(x=>({...x,token:crypto.randomUUID(),rsvp_count:null}));
          await env.DB.batch(invites.map(x=>env.DB.prepare('INSERT INTO invitations (token,name,seats,side) VALUES (?,?,?,?)').bind(x.token,x.name,x.seats,x.side)));
          return json({invitations:invites},201);
        }

        const pdfMatch=/^\/api\/admin\/invitations\/([0-9a-f-]+)\/pdf$/.exec(path);

        if(pdfMatch&&method==='GET'){
          const token=pdfMatch[1];
          if(!validToken(token))return fail('Invitación no encontrada.',404);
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
        if(!validToken(token))return fail('Invitación no encontrada.',404);
        const guest=await find(env,token);
        if(!guest)return fail('Invitación no encontrada.',404);

        if(method==='PUT'){
          const v=input(await request.json());
          if(!v)return fail('Nombre y cupos no válidos.');
          if(guest.rsvp_count!==null&&v.seats<guest.rsvp_count)return fail('Los cupos no pueden ser menores que las personas ya confirmadas.');
          const result=await env.DB.prepare('UPDATE invitations SET name=?,seats=?,side=? WHERE token=? AND (rsvp_count IS NULL OR rsvp_count<=?)').bind(v.name,v.seats,v.side,token,v.seats).run();
          if(!result.meta.changes)return fail('La confirmación cambió; actualiza el listado.',409);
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
      if(err instanceof SyntaxError)return fail('Solicitud inválida.');
      console.error('Wedding site error',err?.message);
      return fail('No pudimos completar la operación. Intenta nuevamente.',500);
    }
  }
};
