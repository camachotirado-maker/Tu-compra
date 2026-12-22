# Sincronización de categorías de Tu Compra

Este Worker permite guardar cambios de categoría en `catalogo/catalogo.json`, para que se compartan entre dispositivos.

## Configuración pendiente en Cloudflare

1. Crear un Worker llamado `tu-compra-sync` y pegar el contenido de `worker.js`.
2. Crear un widget Turnstile para el dominio `camachotirado-maker.github.io`.
3. En **Settings → Variables and Secrets**, añadir:
   - Secret `GITHUB_TOKEN`: token fine-grained de GitHub limitado al repositorio `camachotirado-maker/Tu-compra`, con permiso **Contents: Read and write**.
   - Secret `TURNSTILE_SECRET`: clave secreta de Turnstile.
   - Variable `TURNSTILE_SITE_KEY`: clave pública de Turnstile.
4. Desplegar el Worker y anotar su URL.

**Importante:** no pegar el token de GitHub en la web ni compartirlo por chat. La aplicación todavía no se conecta a este Worker; la integración se completará cuando tengamos la URL del Worker y la clave pública de Turnstile.
