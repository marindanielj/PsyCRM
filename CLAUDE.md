# CLAUDE.md — Open Level

## Source of Truth
`./docs/psycrm` is the source for context on the project we're building for a mental health therapist CRM.

Read the `PLAN_MVP.md` and files starting with `RESULTADOS_*.md` for context on how we're turning OpenLevel into a psychology crm.

## Architecture & Routing
This project consists of two main clients that connect to a single backend API (mimicking GoHighLevel).

| Component | Path | Description |
|-----------|------|-------------|
| **Web App** | `src/` | React/Vite front-end for agencies/admins (GoHighLevel equivalent). |
| **Mobile App** | `mobile/` | Expo/React Native app for users on the go (LeadConnector equivalent). See `mobile/CLAUDE.md`. |
| **Backend API** | `server/` | Node/Hono API backend and database (shared). |

## Rules
- Standard ICM methodology applies here.
- Any major architectural changes must be reflected in the Second Brain.
