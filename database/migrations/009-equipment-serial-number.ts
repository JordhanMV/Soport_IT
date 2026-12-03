export const equipmentSerialNumberMigration = {
  id: '009-equipment-serial-number',
  up: `
    ALTER TABLE equipment ADD COLUMN serial_number TEXT NOT NULL DEFAULT '';
  `,
} as const
