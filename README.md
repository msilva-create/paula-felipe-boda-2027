# Paula & Felipe · Nuestra boda
Proyecto privado de la invitación web del 20 de marzo de 2027. Incluye fotografías de la familia, por eso el repositorio debe mantenerse PRIVADO. No contiene la lista real de invitados ni las claves del panel.

## Publicación con GitHub + Cloudflare Workers
1. Descomprime el ZIP. Sube al repositorio privado los **archivos y carpetas de dentro**, no solo el ZIP. El archivo `wrangler.jsonc` debe quedar en la raíz del repositorio.
2. En Cloudflare, entra a Compute → Workers & Pages → Create app. Selecciona GitHub, autoriza SOLO este repositorio y selecciónalo.
3. Nombre del Worker: `paula-y-felipe-2027` (debe coincidir con wrangler.jsonc).
4. Rama: main. Root directory: raíz (/). Build command: `npm run build`. Deploy command: `npx wrangler deploy`. Wrangler 4.45+ admite crear/relacionar el recurso D1 automáticamente; si Cloudflare solicita el ID de base de datos, se configura una D1 llamada `paula-felipe-invitados` y se añade su `database_id` al archivo wrangler.jsonc. No uses Pages estático.
5. En Settings → Variables and Secrets, agrega como tipo Secret la variable `ADMIN_PASSWORD` con una contraseña fuerte de al menos 16 caracteres (preferiblemente generada por el administrador de contraseñas), y luego una clave diferente de al menos 24 caracteres de tipo Secret llamada `SHEETS_SYNC_KEY`. No escribas ninguna de las dos en GitHub, ni en este archivo, ni en el chat. Guarda y despliega.
6. Abre la URL workers.dev del Worker con `/admin` al final. Inicia sesión con ADMIN_PASSWORD. El panel crea las tablas automáticamente cuando las necesita. La página de ejemplo está disponible al iniciar sesión. Sin una clave de acceso configurada el panel y las fotos no se habilitan. No hay invitados precargados.

## Invitaciones
Crea o importa cada grupo cuando estén corregidos los nombres. Usa `Nombre | cupos | Paula` o `Nombre | cupos | Felipe` para carga masiva; después puedes editar cada grupo, descargar su PDF, o copiar su enlace. Si cambias nombre/cupos, el enlace es el mismo pero debes volver a descargar el PDF. Los invitados no necesitan cuenta, únicamente su enlace individual. No compartas los enlaces de invitados con otras familias. El QR no es necesario.

## Google Sheets (se conecta después del primer despliegue)
La hoja real sigue privada en Google Drive. No subirla a GitHub.
1. Abre el Google Sheets de invitados y entra en Extensiones → Apps Script.
2. Copia el contenido de `google-sheets/Confirmaciones.gs` en el archivo Code.gs.
3. En Configuración del proyecto → Propiedades de la secuencia de comandos, crea:
   - BODA_URL: dirección HTTPS de la web (sin /admin ni barra final).
   - BODA_SYNC_KEY: exactamente el mismo valor secreto que configuraste en Cloudflare.
   - BODA_AVISOS_EMAIL (opcional): correo donde quieras recibir los cambios de confirmación.
4. Ejecuta `activarConfirmaciones` y concede solo los permisos solicitados por Google. Se crea la pestaña Confirmaciones web, sin modificar las hojas originales de Paula y Felipe. Se actualiza aproximadamente cada 5 minutos (puede haber retrasos según Google). El correo opcional avisa sobre respuestas nuevas/cambiadas después de la primera sincronización. No se envían mensajes de WhatsApp.
5. Edita invitados en el panel. La pestaña de confirmaciones es de consulta, una sincronización unidireccional: se regenera con lo que está en Cloudflare, no modifica a los invitados del panel. Luego de subir los nombres definitivos, prueba con un grupo ficticio y elimínalo al terminar.

## Pruebas
`npm run build` genera el Worker y copia los medios a dist.
`npm test` ejecuta pruebas locales con Node.js 22+, SQLite temporal y datos ficticios.
No hay cuentas ni contraseñas predeterminadas. El repositorio no es el sitio público: verifica el Worker y el Sheets antes de compartir PDFs reales.
