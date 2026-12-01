# Portal web de inventario

Portal publicado como sitio estático en GitHub Pages. El usuario inicia sesión
con una cuenta Supabase que pertenezca a un espacio de trabajo. Se pueden
consultar detalles de equipos y personas, y actualizar la IP y el mantenimiento
de los equipos; el resto del inventario es de solo lectura. Las claves
`service_role` solo se usan en las Edge Functions y nunca se compilan en el sitio
web.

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
   npx --yes supabase@latest functions deploy inventory-maintenance-update
   ```

3. En **Settings → Pages**, elige **GitHub Actions** como fuente.
4. El workflow `Deploy inventory web portal` construye y publica `web/dist` al
   subir cambios a `main`, o puede iniciarse manualmente desde Actions. Para
   cambiar de proyecto Supabase, define las variables públicas
   `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en **Settings → Secrets and
   variables → Actions → Variables**. Nunca pongas la `service_role` en el sitio.

Las funciones validan la sesión y pertenencia al espacio. `inventory-read`
devuelve únicamente equipos, personas, áreas y pendientes de ese espacio.
`inventory-maintenance-update` solo permite a los miembros cambiar la IP y el
estado o fecha de mantenimiento de un equipo de su espacio. La aplicación de
escritorio recibe esos cambios al sincronizar. El portal no lee el gestor local
de contraseñas.
