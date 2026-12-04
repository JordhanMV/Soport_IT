export const purchaseAndMaintenanceHistoryMigration = {
  id: '010-purchase-and-maintenance-history',
  up: `
    ALTER TABLE equipment ADD COLUMN purchase_date TEXT;
    ALTER TABLE equipment ADD COLUMN supplier TEXT NOT NULL DEFAULT '';
    ALTER TABLE equipment ADD COLUMN purchase_price REAL CHECK (purchase_price IS NULL OR purchase_price >= 0);
    ALTER TABLE equipment ADD COLUMN warranty_expiry_date TEXT;

    CREATE TABLE maintenance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
      maintenance_date TEXT NOT NULL,
      maintenance_type TEXT NOT NULL CHECK (maintenance_type IN ('Preventivo', 'Correctivo')),
      technician TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      cost REAL CHECK (cost IS NULL OR cost >= 0),
      next_maintenance_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sync_id TEXT,
      sync_updated_at TEXT,
      sync_deleted INTEGER NOT NULL DEFAULT 0
    );

    CREATE UNIQUE INDEX idx_maintenance_records_sync_id
      ON maintenance_records(sync_id) WHERE sync_id IS NOT NULL;
    CREATE INDEX idx_maintenance_records_equipment
      ON maintenance_records(equipment_id, maintenance_date DESC);
  `,
} as const
