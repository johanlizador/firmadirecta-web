# FirmaDirecta 2.0 · GitHub Pages

Cargar o redactar un PDF, marcar los campos y enviar un enlace. El firmante abre
el enlace y el navegador recibe el documento automáticamente. Puede firmar
con el dedo, descargar su copia y devolver el PDF firmado.

## Publicar desde Mac (una sola vez)

Descomprime el ZIP. Si ya tienes Git y GitHub CLI ('gh') instalados, ejecuta:

    cd ~/Downloads/FirmaDirecta_Pages
    bash Publicar_en_GitHub.command

Sigue la autorización de GitHub si la solicita. El script crea un repositorio
público llamado **firmadirecta-web** con los archivos del sitio, no con tus PDF,
y habilita GitHub Pages. Si ese repositorio existe, se detiene para evitar
sobrescribir nada. Puedes elegir otro nombre con:

    bash Publicar_en_GitHub.command firmadirecta-2

También puedes subir los archivos del sitio a un repositorio Git existente y
activar Pages en Settings → Pages → Deploy from a branch → main → / (root).

La publicación puede tardar unos minutos. Una vez publicada, abre directamente
la dirección HTTPS que muestra GitHub Pages. No necesitas Node.js, Cloudflare,
Terminal ni ningún servidor en tu casa para firmar.

## Uso

1. Remitente: abre GitHub Pages, elige un PDF o redacta una carta.
2. Coloca la firma y otros campos sobre el documento.
3. Pulsa **Enviar para firmar**. Copia el enlace o compártelo por WhatsApp.
4. Firmante: abre el enlace en Safari o Chrome; aparece el estado de conexión,
   seguido de la barra de carga y, después, el PDF con sus campos marcados.
5. Toca el campo de firma, dibuja y confirma. Completa los demás campos, acepta
   el consentimiento y pulsa **Firmar y finalizar**.
6. La aplicación envía el PDF firmado de vuelta. Ambas personas pueden
   descargar una copia local.

Mantén las dos pestañas abiertas hasta que el remitente reciba el resultado.
Si se interrumpe la conexión, conserva la pestaña y usa el botón de reconexión
o reintenta el envío. Si no logra reconectar, el firmante puede descargar el
PDF y enviarlo manualmente. Cerrar o recargar la pestaña pierde la sesión.
La invitación es de uso privado: quien tenga el enlace completo podrá acceder
mientras la sala esté abierta. No verifica por sí sola la identidad del firmante.

## Infraestructura y privacidad

GitHub Pages sirve solamente HTML, JS, CSS y bibliotecas. PeerJS 1.5.5,
incluido localmente, usa PeerServer Cloud para intercambiar señalización
WebRTC (identificadores, oferta/respuesta y candidatos de red). No se envían
los documentos a PeerServer ni a GitHub. WebRTC intenta conexión directa; si
la configuración ICE predeterminada usa TURN, el tráfico cifrado pasa en
tránsito por ese servicio. No se pretende guardar archivos en servidores.

Se cifra cada PDF con AES-GCM usando una clave aleatoria en el fragmento
privado del enlace; se autentican los pares y confirmaciones con HMAC y se
comprueba SHA-256 del documento recibido. El enlace es un acceso por posesión,
no una prueba de identidad. La mensajería y el historial del navegador pueden
conservarlo. Utilízalo solo con destinatarios de confianza.

El servicio público de señalización/TURN es externo y puede fallar, saturarse
o dejar de estar disponible. Algunas redes impiden WebRTC. Esta versión no
incluye un servidor de persistencia ni garantiza conectividad universal.
La firma manuscrita incorporada en el PDF no es una firma digital certificada.

Límites: PDF de hasta 30 MB, 60 páginas, 80 campos, sin contraseña; cartas de
hasta 10.000 caracteres. Archivos con formularios especiales o firmas digitales
existentes pueden requerir un tratamiento específico. No subas tus PDFs al
repositorio. Los PDF firmados se guardan únicamente al descargarlos. Los enlaces
antiguos de documentos incluidos o temporales pueden seguir abriéndose; las
salas en vivo de la versión anterior no son compatibles.

## Bibliotecas

- PDF.js 4.10.38 (Apache-2.0).
- pdf-lib 1.17.1 (MIT).
- PeerJS 1.5.5 (MIT).

Sus licencias se incluyen en vendor/. No hay carga de código desde CDN durante
el uso.

Para revisión local (sin publicar): desde esta carpeta, ejecuta
`python3 -m http.server 8000` y abre http://localhost:8000. Los enlaces
localhost no son accesibles desde otro dispositivo. Para probar en teléfonos
reales usa el sitio HTTPS publicado.

## Pruebas de la versión 2.0

- Prueba de protocolo con transporte simulado: creación y validación del enlace,
  autenticación mutua, rechazo de clave incorrecta, transferencia original y
  firmada, comprobación de bytes, progreso y confirmaciones.
- Prueba en dos páginas Chromium (una a 390 px) con transporte simulado:
  carta, enlace, recepción automática, campos de firma, devolución, descarga y
  apertura del PDF final con dos analizadores. El PDF no requirió reparación.
- PeerJS real con servidor de señalización local: ambos navegadores se
  registraron, pero el canal WebRTC no logró abrirse en el entorno de prueba.
  Falta validar la conexión pública extremo a extremo entre dispositivos reales.
