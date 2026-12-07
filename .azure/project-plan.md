# Project Plan

**Status**: Backend deployed — frontend publication pending
**Created**: 2026-12-02
**Mode**: AUGMENT

---

## 1. Project Overview

**Goal**: Add a responsive public support-report page that anyone can use without login or database access, and let authenticated support staff review submitted reports. The frontend sends validated submissions through a server-side API; it never exposes Supabase credentials or database operations to visitors.

**App Type**: SPA + API

**API Login**: Yes

**Mode**: AUGMENT

**Deployment Plan**: GitHub Pages for the frontend and Supabase for PostgreSQL, authentication, and Edge Functions.

---

## 2. Backend - Supabase Edge Functions

| Component | Technology |
|-----------|-----------|
| **Language** | TypeScript |
| **Runtime** | Deno |
| **Framework** | Supabase Edge Functions |
| **Package Manager** | npm |
| **Test Runner** | vitest |
| **Mocking Library** | vi.mock |
| **Test Command** | npm test |
| **Orchestration** | docker-compose |

---

## 3. Frontend - Web App

| Component | Technology |
|-----------|-----------|
| **Language** | TypeScript |
| **Framework** | React + Vite |
| **Package Manager** | npm |
| **Test Runner** | vitest |
| **Mocking Library** | vi.mock |
| **Test Command** | npm test |

---

## 4. Services Required

| Azure Service | Role in App | Environment Variable | Default Value (Local) | Classification |
|---------------|------------|---------------------|----------------------|----------------|
| PostgreSQL / Supabase | Persist support reports and enforce authenticated support access; no visitor database access | `SUPABASE_DB_URL` | Existing Supabase project | Essential |
| Supabase Auth | Authenticate staff who review reports only | `SUPABASE_ANON_KEY` | Existing portal session | Essential |
| Supabase Edge Functions | Accept public submissions from the public form and provide support-only review operations | `SUPABASE_SERVICE_ROLE_KEY` | Server-side only; never exposed in the public frontend | Essential |

---

## 5. Prerequisites

### Run

| Tool | Service(s) | Installed | Version |
|------|------------|-----------|---------|
| Node.js | * | ✅ | v20.18.0 |
| npm | * | ✅ | 10.8.2 |
| npx | * | ✅ | 10.8.2 |
| Supabase CLI | reportes-support-api | ❓ | Unknown |

### Debug

| Tool | Service(s) | Installed | Version |
|------|------------|-----------|---------|
| Docker | PostgreSQL / Supabase | ✅ | Docker 26.1.1 |
| Docker Compose | PostgreSQL / Supabase | ❓ | Unknown |
| Chrome or Edge | soporte-reporte-demo | ❓ | Unknown |

---

## 6. Design System & UI

**Component Library**: Fluent UI v9
**Style Direction**: Clean, calm internal-support console with a friendly public reporting form, clear urgency cues, accessible contrast, and restrained elevation.
**Typography**: Segoe UI Variable, Segoe UI, system-ui

### Color Palette

| Token | Hex | Usage |
|-------|-----|-------|
| `primary` | `#2463EB` | Main submit and support-navigation actions |
| `accent` | `#1FA6A0` | Secondary highlights and successful confirmation |
| `surface` | `#F4F7FB` | Page background and lightly elevated report areas |
| `text` | `#172436` | Report fields, names, and table content |
| `muted` | `#748197` | Helper text, timestamps, and metadata |
| `border` | `#E5EAF1` | Inputs, cards, and table dividers |

### Pages

| Page | Route | Purpose | Layout |
|------|-------|---------|--------|
| Reportar problema | `/reporte` | Capture an anonymous public support report without exposing data or authentication | `header, main, form, actions` |
| Bandeja de soporte | `/` / tab Reportes | Review authenticated support reports | `header, nav, main, table, action-bar` |

### Sample Content

```
Reportar problema — report:
| Area | Solicitante | Equipo o activo | Urgencia | Descripcion |
| Contabilidad | Laura Gomez | LAP-1042 | Alta | La aplicacion no inicia desde esta manana |
| Ventas | Carlos Ruiz | IMP-2307 | Media | La impresora deja líneas transparentes |
| Recursos Humanos | Mariana Lopez | PC-0881 | Baja | Solicito actualizar el software de nomina |
| Operaciones | Diego Torres | MON-0415 | Media | El monitor parpadea al encenderlo |

Form defaults — area: Contabilidad · name: Laura Gomez · asset: LAP-1042 · urgency: Alta · description: La aplicacion no inicia desde esta manana

Bandeja de soporte — report:
| Folio | Area | Solicitante | Equipo | Urgencia | Estado | Recibido |
| SOP-1048 | Contabilidad | Laura Gomez | LAP-1042 | Alta | Pendiente | 02/12/2026 09:24 |
| SOP-1047 | Ventas | Carlos Ruiz | IMP-2307 | Media | En revision | 02/12/2026 08:41 |
| SOP-1046 | Recursos Humanos | Mariana Lopez | PC-0881 | Baja | Resuelto | 01/12/2026 16:18 |
| SOP-1045 | Operaciones | Diego Torres | MON-0415 | Media | Pendiente | 01/12/2026 13:05 |
```

---

## 7. Project Structure

```
web/
  src/
    App.tsx
    styles.css
    supabase.ts
    components/
      SupportReport.tsx
  vite.config.ts
supabase/
  migrations/
    20261202140000_support_reports.sql
  functions/
    support-reports/
      index.ts
  schema.sql
database/
  migrations/
package.json
```

---

## 8. Route Definitions

| # | Method | Path | Description | Request Body | Response Body | Status Codes |
|---|--------|------|-------------|-------------|--------------|-------------|
| 1 | GET | `/reporte` | Show the public support-report form | — | Public report form | 200 |
| 2 | POST | `/functions/v1/support-reports` | Publicly create and persist a support report; no login or database permissions are returned to the visitor | `{ area, name, equipmentAsset, urgency, description }` | `{ id, status, created_at }` | 201, 400, 429, 500 |
| 3 | GET | `/functions/v1/support-reports` | List reports for authenticated support staff | — | `{ reports: SupportReport[] }` | 200, 401, 403, 500 |
| 4 | PATCH | `/functions/v1/support-reports/:id/status` | Update the review status | `{ status }` | `{ report: SupportReport }` | 200, 400, 401, 403, 404, 500 |

---

## 9. Next Steps

1. Run **azure-project-scaffold** to execute this plan
2. Run **azure-project-integrate** to wire the frontend to live data, smoke-test the backend, and create the migrations
3. Run **azure-debug-plan** → **azure-debug-generate** for Docker emulators and VS Code debugging
4. Run the **azure-deploy** agent when ready; it uses **azure-app-onboard** for architecture, cost estimation, IaC generation, provisioning, and health verification
