# Recruiter Powertools

Modular React + Vite + Tailwind CSS recruiting workspace built **by Vijesh**.

## Module Structure

Each of the 7 sidebar features lives in its own isolated file registered via `src/modules/registry.ts` so future builds never conflict with authentication, lock rules, or sibling tools:

1. `src/modules/HomeModule.tsx` — Home empty workspace canvas (active)
2. `src/modules/SimplifiedJdModule.tsx` — Simplified JD (ready to build)
3. `src/modules/BooleanAssistModule.tsx` — Boolean Assist (ready to build)
4. `src/modules/XRaySearchModule.tsx` — X-Ray Search (ready to build)
5. `src/modules/RawResumeModule.tsx` — Raw Resume to Skills (ready to build)
6. `src/modules/SpreadsheetReportingModule.tsx` — Spreadsheet Reporting (ready to build)
7. `src/modules/InterviewReminderModule.tsx` — Auto Interview Reminder (ready to build)

Core shell and session files:
- `src/components/WorkstationCard.tsx` — Sign-in card
- `src/components/WorkspaceShell.tsx` — Collapsible 20% left sidebar shell
- `src/hooks/useInactivityGuard.ts` — 15-minute lock and 1-hour auto-logout timers
- `src/components/LockScreenOverlay.tsx` — Blurred session lock screen

## Local Development

```bash
npm install
npm run dev
```

## Build for Production

```bash
npm run build
```

> **Note:** Workstation access and screen-lock verification currently run on the client so the project builds cleanly as a static frontend. Upgrade to server-side authentication when onboarding production multi-user accounts.
