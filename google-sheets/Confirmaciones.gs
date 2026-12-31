// Copia este archivo en Extensiones > Apps Script de tu Google Sheets PRIVADO.
// Define las propiedades de secuencia de comandos:
// BODA_URL (URL HTTPS de la web), BODA_SYNC_KEY (mismo secreto de Cloudflare),
// BODA_AVISOS_EMAIL (opcional: correo que recibirá los cambios).
const BODA_HOJA='Confirmaciones web';
const BODA_MARCA='Confirmaciones automáticas · Paula & Felipe';
const BODA_HEADERS=['Invitado','Invitado de','Cupos','Respuesta','Confirmados','Última respuesta (Colombia)','Enlace individual','ID'];
function onOpen(){
  SpreadsheetApp.getUi().createMenu('Nuestra boda')
    .addItem('Actualizar confirmaciones','sincronizarConfirmaciones')
    .addItem('Activar actualización automática','activarConfirmaciones')
    .addItem('Desactivar actualización automática','desactivarConfirmaciones').addToUi();
}
function activarConfirmaciones(){
  const props=PropertiesService.getScriptProperties();
  props.setProperty('BODA_SHEET_ID',SpreadsheetApp.getActiveSpreadsheet().getId());
  sincronizarConfirmaciones();
  desactivarConfirmaciones();
  ScriptApp.newTrigger('sincronizarConfirmaciones').timeBased().everyMinutes(5).create();
  SpreadsheetApp.getUi().alert('Confirmaciones activadas. La hoja se actualizará aproximadamente cada 5 minutos.');
}
function desactivarConfirmaciones(){
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='sincronizarConfirmaciones').forEach(t=>ScriptApp.deleteTrigger(t));
}
function celdaSegura(v){const s=String(v==null?'':v);return /^[=+\-@\t\r]/.test(s)?"'"+s:s}
function sincronizarConfirmaciones(){
  const lock=LockService.getScriptLock();if(!lock.tryLock(20000))return;
  try{
    const props=PropertiesService.getScriptProperties();
    const url=(props.getProperty('BODA_URL')||'').replace(/\/$/,'');
    const key=props.getProperty('BODA_SYNC_KEY')||'';
    if(!/^https:\/\/[^/?#]+$/.test(url)||key.length<24)throw new Error('Configura BODA_URL y BODA_SYNC_KEY en las propiedades del proyecto.');
    const id=props.getProperty('BODA_SHEET_ID');
    const libro=id?SpreadsheetApp.openById(id):SpreadsheetApp.getActiveSpreadsheet();
    if(!libro)throw new Error('Ejecuta activarConfirmaciones desde el libro de Google Sheets.');
    const res=UrlFetchApp.fetch(url+'/api/sheets/invitations',{headers:{Authorization:'Bearer '+key},muteHttpExceptions:true,followRedirects:false});
    if(res.getResponseCode()!==200)throw new Error('La conexión con la invitación respondió '+res.getResponseCode()+'. Revisa URL y secreto.');
    const datos=JSON.parse(res.getContentText()).invitations;
    if(!Array.isArray(datos))throw new Error('La respuesta de la web no es válida.');
    let hoja=libro.getSheetByName(BODA_HOJA),primera=false;
    if(!hoja){hoja=libro.insertSheet(BODA_HOJA);primera=true}
    else if(hoja.getLastRow()&&hoja.getRange('A1').getValue()!==BODA_MARCA)throw new Error('Ya existe una pestaña con ese nombre que no fue creada por la sincronización. Renómbrala para conservarla.');
    else if(!hoja.getLastRow())primera=true;
    const anteriores={};
    if(!primera&&hoja.getLastRow()>=8){
      hoja.getRange(8,1,hoja.getLastRow()-7,8).getValues().forEach(r=>{if(r[7])anteriores[r[7]]={estado:r[3],cantidad:r[4]}});
    }
    const clasificar=g=>g.rsvp_count===null?'Pendiente':g.rsvp_count===0?'No asistirá':g.rsvp_count<g.seats?'Confirmada parcial':'Confirmada';
    const hora=t=>t?Utilities.formatDate(new Date(t.replace(' ','T')+'Z'),'America/Bogota','dd/MM/yyyy HH:mm'):'';
    const cambios=[];
    const filas=datos.map(g=>{
      const estado=clasificar(g),cantidad=g.rsvp_count===null?'':g.rsvp_count,anterior=anteriores[g.token];
      if(!primera&&g.rsvp_count!==null&&(!anterior||anterior.cantidad!==cantidad||anterior.estado!==estado))cambios.push(g.name+' ('+g.side+'): '+estado+' — '+cantidad+' de '+g.seats+' cupos.');
      return [celdaSegura(g.name),g.side,g.seats,estado,cantidad,hora(g.responded_at),url+'/i/'+g.token,g.token]
    });
    const cuenta=grupo=>{
      const x=datos.filter(g=>grupo==='Total'||g.side===grupo);
      return [grupo,x.length,x.reduce((s,g)=>s+g.seats,0),x.reduce((s,g)=>s+(g.rsvp_count||0),0),x.filter(g=>g.rsvp_count===null).length,x.filter(g=>g.rsvp_count===0).length];
    };
    const max=Math.max(8,filas.length+7);
    if(hoja.getMaxRows()<max)hoja.insertRowsAfter(hoja.getMaxRows(),max-hoja.getMaxRows());
    hoja.getRange(1,1,Math.max(max,hoja.getLastRow()),8).clearContent().clearFormat();
    hoja.getRange('A1').setValue(BODA_MARCA).setFontSize(16).setFontWeight('bold').setFontColor('#773e4d');
    hoja.getRange('D1').setValue('Actualizado: '+Utilities.formatDate(new Date(),'America/Bogota','dd/MM/yyyy HH:mm')).setFontColor('#773e4d');
    hoja.getRange(2,1,1,6).setValues([['Grupo','Invitaciones','Cupos reservados','Confirmados','Pendientes','No asisten']]).setBackground('#773e4d').setFontColor('white').setFontWeight('bold');
    const resumen=[cuenta('Paula'),cuenta('Felipe'),cuenta('Sin asignar'),cuenta('Total')];
    hoja.getRange(3,1,4,6).setValues(resumen).setBackground('#f6e5ea');
    hoja.getRange(6,1,1,6).setFontWeight('bold');
    hoja.getRange(7,1,1,8).setValues([BODA_HEADERS]).setBackground('#aa6177').setFontColor('white').setFontWeight('bold');
    if(filas.length){
      hoja.getRange(8,1,filas.length,8).setValues(filas);
      hoja.getRange(8,4,filas.length,1).setBackgrounds(filas.map(r=>[r[3]==='Pendiente'?'#f8e9bb':r[3]==='No asistirá'?'#f4cfcb':'#d9ead3']));
    }
    hoja.setFrozenRows(7);
    [230,120,100,165,115,200,350,100].forEach((w,i)=>hoja.setColumnWidth(i+1,w));
    hoja.hideColumns(8);
    const email=props.getProperty('BODA_AVISOS_EMAIL');
    if(email&&cambios.length&&MailApp.getRemainingDailyQuota()>0){
      try{MailApp.sendEmail(email,'Nuevas confirmaciones · Paula & Felipe',cambios.join('\n')+'\n\nRevisa tu Google Sheets para ver el listado completo.');}catch(e){console.error('No se pudo enviar el correo de aviso. La hoja sí se actualizó.')}
    }
  }finally{lock.releaseLock()}
}
