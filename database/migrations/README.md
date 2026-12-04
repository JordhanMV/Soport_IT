# Migraciones SQLite locales

Las migraciones ordenadas se declaran como módulos TypeScript `NNN-descripcion.ts` en esta carpeta y se registran en `runner.ts`. El repositorio las aplica al iniciar la app, en orden, dentro de una transacción SQLite; los IDs aplicados quedan en `schema_migrations`.

`001-initial-schema.ts` define únicamente tablas, restricciones e índices. No agregar datos semilla, fixtures ni filas de demostración. La base queda vacía después de migrar una instalación nueva. La persistencia solo se accede desde el proceso principal de Electron mediante IPC.

`002-equipment-specifications.ts` agrega a los equipos el tipo de computadora, marca de laptop, tarjeta gráfica y capacidad/tipo de disco; los equipos existentes se conservan como computadoras de escritorio.

`003-equipment-maintenance.ts` agrega el sistema operativo Windows, el indicador de mantenimiento realizado y su fecha; los equipos ya registrados se conservan con esos datos sin especificar y mantenimiento pendiente.

`006-equipment-device-types.ts` amplía el inventario a impresoras y monitores. Conserva los equipos existentes y permite asignar varios periféricos a una misma persona.

`007-sync-metadata.ts` agrega identificadores UUID locales, marcas de actualización y una cola offline para la sincronización con Supabase.

`009-equipment-serial-number.ts` agrega el número de serie de los monitores sin cambiar los equipos existentes.

`010-purchase-and-maintenance-history.ts` agrega datos de compra y garantía a los equipos y crea el historial de mantenimientos, conservando el inventario existente.
