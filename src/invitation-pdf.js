const pdfEnc=new TextEncoder();
const pdfBytes=s=>pdfEnc.encode(s);
const pdfCP1252='€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

function pdfEncodeText(value){
  return Array.from(String(value).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g,' '),c=>{
    const n=c.codePointAt(0);
    if(n<128||n>=160&&n<=255)return n;
    const i=pdfCP1252.indexOf(c);
    if(i>=0)return 128+i;
    const stripped=c.normalize('NFKD').replace(/\p{M}/gu,'').charCodeAt(0);
    return stripped>=32&&stripped<127?stripped:63;
  });
}

const pdfHex=str=>'<'+pdfEncodeText(str).map(n=>n.toString(16).padStart(2,'0')).join('')+'>';
const pdfWidth=(str,size,font)=>pdfEncodeText(str).reduce((n,c)=>n+(PDF_FONT_WIDTHS[font][c]||0),0)*size/1000;
const pdfNum=x=>Number(x.toFixed(3));
const pdfColor=(h,stroke=false)=>h.match(/../g).map(v=>(parseInt(v,16)/255).toFixed(4)).join(' ')+(stroke?' RG':' rg');

const pdfText=(str,y,size,font,color)=>[
  pdfColor(color),'BT /'+font+' '+size+' Tf '+pdfNum((420-pdfWidth(str,size,font))/2)+' '+pdfNum(y)+' Td '+pdfHex(str)+' Tj ET'
].join('\n');

function pdfWrapName(name){
  const clean=name.trim().replace(/\s+/g,' '),font='F1';
  for(let size=31;size>=12;size--){
    const lines=[];
    let line='';
    for(const word of clean.split(' ')){
      let remainder=word;
      if(line&&pdfWidth(line+' '+word,size,font)<=330){
        line+=' '+word;
        continue;
      }
      if(line){lines.push(line);line=''}
      while(pdfWidth(remainder,size,font)>330){
        let count=1;
        while(count<remainder.length&&pdfWidth(remainder.slice(0,count+1),size,font)<=330)count++;
        lines.push(remainder.slice(0,count));
        remainder=remainder.slice(count);
      }
      line=remainder;
    }
    if(line)lines.push(line);
    if(lines.length<=3&&lines.length*size+(lines.length-1)*4<=49)return {lines,size};
  }
  return {lines:[clean.slice(0,60),clean.slice(60)].filter(Boolean),size:12};
}

function pdfInvitation(guest,origin,draft=false){
  const colors={paper:'FFF7F3',wine:'73384D',rose:'A85E78',gold:'B68B5E',ink:'493139',muted:'80596B',light:'E9CED3'};
  const {lines,size}=pdfWrapName(guest.name);
  const photoArch='45 318 m 45 438 l 45 529.13 118.87 603 210 603 c 301.13 603 375 529.13 375 438 c 375 318 l h';
  const button='68 75 m 352 75 l 365.25 75 376 85.75 376 99 c 376 112.25 365.25 123 352 123 c 68 123 l 54.75 123 44 112.25 44 99 c 44 85.75 54.75 75 68 75 c h';
  const content=[
    pdfColor(colors.paper),'0 0 420 650 re f',
    pdfColor(colors.light,true),'0.8 w 16 16 388 618 re S',
    pdfText('N O S   C A S A M O S',615,12,'F4',colors.wine),
    'q',photoArch+' W n','330 0 0 440 45 240 cm /Cover Do','Q',
    pdfColor(colors.gold,true),'1.5 w '+photoArch+' S',
    pdfText('Paula & Felipe',267,40,'F2',colors.wine),
    pdfText('20 DE MARZO DE 2027',239,12,'F4',colors.muted),
    pdfColor(colors.gold,true),'0.8 w 130 225 m 193 225 l S 227 225 m 290 225 l S',
    pdfColor(colors.rose),'210 220 m 198 229 205 235 210 229 c 215 235 222 229 210 220 c f',
    pdfText('Invitación reservada para',205,12,'F3',colors.muted),
    ...lines.map((line,i)=>pdfText(line,169+(lines.length-1)*(size+4)/2-i*(size+4),size,'F1',colors.wine)),
    pdfText(guest.seats===1?'1 lugar reservado':guest.seats+' lugares reservados',136,13,'F3',colors.ink),
    pdfColor(colors.wine),button+' f',
    pdfText(draft?'BORRADOR · NO ENVIAR':'ABRIR INVITACIÓN',94,14,'F4','FFFFFF'),
    pdfText(draft?'Muestra privada para revisar el nombre y cupos.':'Toca el botón para ver todos los detalles',49,11,'F3',colors.muted),
    pdfText(draft?'No contiene enlace de confirmación activo.':'y confirmar tu asistencia.',34,11,'F3',colors.muted)
  ].join('\n');

  const uri=draft?'':new URL('/i/'+guest.token,origin).href;
  const jpeg=Uint8Array.from(atob(PDF_COVER_BASE64),c=>c.charCodeAt(0));
  const stream=pdfBytes(content);
  const objects=[
    [pdfBytes('<< /Type /Catalog /Pages 2 0 R >>')],
    [pdfBytes('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [pdfBytes('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 650] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R /F4 7 0 R >> /XObject << /Cover 8 0 R >> >> /Contents 9 0 R'+(draft?'':' /Annots [10 0 R]')+' >>')],
    ...['Times-Roman','Times-Italic','Helvetica','Helvetica-Bold'].map(n=>[pdfBytes('<< /Type /Font /Subtype /Type1 /BaseFont /'+n+' /Encoding /WinAnsiEncoding >>')]),
    [pdfBytes('<< /Type /XObject /Subtype /Image /Width 780 /Height 1040 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.length+' >>\nstream\n'),jpeg,pdfBytes('\nendstream')],
    [pdfBytes('<< /Length '+stream.length+' >>\nstream\n'),stream,pdfBytes('\nendstream')],
    ...(draft?[]:[[pdfBytes('<< /Type /Annot /Subtype /Link /Rect [44 75 376 123] /Border [0 0 0] /H /I /A << /S /URI /URI '+pdfHex(uri)+' >> >>')]])
  ];

  const chunks=[];
  let len=0;
  const offsets=[0],add=x=>{chunks.push(x);len+=x.length};
  add(pdfBytes('%PDF-1.4\n'));
  add(new Uint8Array([37,226,227,207,211,10]));
  objects.forEach((parts,i)=>{
    offsets.push(len);
    add(pdfBytes((i+1)+' 0 obj\n'));
    parts.forEach(add);
    add(pdfBytes('\nendobj\n'));
  });
  const startxref=len;
  add(pdfBytes('xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+startxref+'\n%%EOF\n'));
  const result=new Uint8Array(len);
  let pos=0;
  for(const chunk of chunks){
    result.set(chunk,pos);
    pos+=chunk.length;
  }
  return result;
}

function pdfFilename(guest){
  const name=guest.name.normalize('NFD').replace(/\p{M}/gu,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,80)||'Invitado';
  return 'Invitacion_Paula_Felipe_'+name+'.pdf';
}
