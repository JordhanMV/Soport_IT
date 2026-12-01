export const equipmentIpAddressMigration = {
  id: '008-equipment-ip-address',
  up: `
    ALTER TABLE equipment ADD COLUMN ip_address TEXT NOT NULL DEFAULT '';
  `,
} as const
