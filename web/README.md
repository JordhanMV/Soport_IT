# Portal web de inventario

Portal de solo lectura publicado como sitio estático en GitHub Pages. El usuario
inicia sesión con una cuenta Supabase que pertenezca a un espacio de trabajo.
La clave `service_role` solo se usa dentro de la Edge Function
`inventory-read`; nunca se compila en el sitio web.

## Desarrollo local

Define `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` en el archivo `.env`
ignorado por Git, luego ejecuta desde la raíz:

```powershell
npm run dev:web
```

## Configuración y despliegue

1. Ejecuta `supabase/ip-address-migration.sql` en el SQL Editor si aún no has
   agregado la columna IP a tu base.
2. Despliega la API de lectura desde la raíz:

   ```powershell
   npx --yes supabase@latest functions deploy inventory-read
   ```

3. En GitHub, agrega las variables de repositorio `SUPABASE_URL` y
   `SUPABASE_PUBLISHABLE_KEY` en **Settings → Secrets and variables → Actions →
   Variables**. Son valores públicos; nunca agregues la `service_role` como
   variable del sitio.
4. En **Settings → Pages**, elige **GitHub Actions** como fuente.
5. El workflow `Deploy inventory web portal` construye y publica `web/dist` al
   subir cambios a `main`, o puede iniciarse manualmente desde Actions.

La Edge Function valida la sesión del usuario, comprueba su membresía y solo
devuelve equipos, personas, áreas y pendientes de su espacio. No ofrece rutas
para modificar datos y no lee el gestor local de contraseñas.
