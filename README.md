# Recruiter Powertools

Modular React + Vite + Tailwind CSS recruiting workspace built **by Vijesh**.

## Current Progress

- **Module 1 — Login & Logout (Done):** Workstation login portal with 6-digit masked PIN verification, per-tab session persistence, signed-in dashboard shell, and full log-out confirmation.
- **Upcoming Modules:**
  - `02.` Simplified JD
  - `03.` Boolean Assist
  - `04.` X-Ray Search
  - `05.` Raw Resume to Skills
  - `06.` Spreadsheet Reporting
  - `07.` Auto Interview Reminder

## Local Development

```bash
npm install
npm run dev
```

## Build for Production

```bash
npm run build
```

## Deploy to GitHub Pages

1. Save this project to a new **Public** GitHub repository on the `main` branch.
2. Open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The included `.github/workflows/deploy.yml` builds and publishes the app automatically on every push to `main`.

> **Note:** The temporary single-workstation login verifies a SHA-256 digest on the client (optionally overrideable via `VITE_ACCESS_DIGEST`). Upgrade to a backend authentication provider when onboarding real recruiter accounts.
