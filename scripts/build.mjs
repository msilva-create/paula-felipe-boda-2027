import {readFile,mkdir,writeFile,cp,rm,readdir} from 'node:fs/promises';
await rm('dist',{recursive:true,force:true});
await mkdir('dist/server',{recursive:true});
await mkdir('dist/assets/media',{recursive:true});
let source=await readFile('src/worker.js','utf8');
const invitation=await readFile('src/invitation.html','utf8');
const media={};
for(const name of await readdir('src/assets')){
  const type=name.endsWith('.webp')?'image/webp':name.endsWith('.mp4')?'video/mp4':name.endsWith('.m4a')?'audio/mp4':null;
  if(type&&invitation.includes('/media/'+name)){
    media[name]={type};await cp('src/assets/'+name,'dist/assets/media/'+name);
  }
}
const pdfSource=await readFile('src/invitation-pdf.js','utf8');
const pdfCover=(await readFile('src/assets/pdf-cover.jpg')).toString('base64');
const pdfWidths=await readFile('src/pdf-font-widths.json','utf8');
const auth=await readFile('src/auth.js','utf8');
source='const PDF_COVER_BASE64='+JSON.stringify(pdfCover)+';\nconst PDF_FONT_WIDTHS='+pdfWidths+';\n'+pdfSource+'\n'+auth+'\n'+source;
source='const invitationHTML='+JSON.stringify(invitation)+';\nconst adminHTML='+JSON.stringify(await readFile('src/admin.html','utf8'))+';\nconst MEDIA='+JSON.stringify(media)+';\n'+source;
await writeFile('dist/server/index.js',source);
console.log('Boda preparada para Cloudflare Workers.');
