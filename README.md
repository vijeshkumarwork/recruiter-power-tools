# Recruiter Powertools (by Vijesh)

Modular recruiting workspace built with React, Vite, Tailwind CSS v4, Firebase Authentication, and Cloud Firestore.

## Features

- **Email & Password Access + 15-Day Free Trial:** Clean sign-in, password reset, and registration collecting Name, WhatsApp number, Email, and Password with left-to-right human slider verification, honeypot protection, and email verification.
- **Server-Enforced Trial Expiry:** Verified registrations automatically unlock for up to 15 days (configurable by Admin from 0–15 days), then require Admin verification in **User Access**.
- **Admin Control & WhatsApp Relationship Flow:** Admin-only `User Access` panel to approve, extend (`+7d` / `+30d`), revoke, or remove accounts, reach users via 1-click WhatsApp / call links, and configure a free WhatsApp community invite button.
- **Workspace Protection:** Non-admin trial sessions include selection/print deterrence, license watermarking, an automatic 15-minute inactivity lock screen, and 1-hour auto sign-out.
- **Collapsible 7-Tool Workspace:** Modular workspace under `src/modules/` (`Home`, `Simplified JD`, `Boolean Assist`, `X-Ray Search`, `Raw Resume to Skills`, `Spreadsheet Reporting`, `Auto Interview Reminder`).

## Firebase Setup Notes

1. In Firebase Console (`opportune-gamma-b01dl`), enable **Email/Password** under **Authentication → Sign-in method**.
2. Sign in with the admin account (`vijeshkumar.work@gmail.com`)—after creating and verifying it once if needed—to open **User Access** in the left sidebar and add your WhatsApp number and optional group invite link.

## Local Development

```bash
npm install
npm run dev
npm run build
```
