import { useEffect, useState } from 'react';
import { BookOpen, ShieldCheck, UserCheck, X } from 'lucide-react';

type ManualTab = 'users' | 'owner';

interface WorkspaceUserManualModalProps {
  open: boolean;
  isAdmin: boolean;
  onClose: () => void;
}

export function WorkspaceUserManualModal({
  open,
  isAdmin,
  onClose,
}: WorkspaceUserManualModalProps) {
  const [tab, setTab] = useState<ManualTab>(isAdmin ? 'owner' : 'users');

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="workspace-manual-title"
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[700px] max-h-[88vh] overflow-y-auto rounded-[14px] border border-slate-200 bg-white p-6 space-y-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-[#2859c5] shrink-0" aria-hidden="true" />
            <div>
              <h2 id="workspace-manual-title" className="text-[17.5px] font-bold text-[#131b2e]">
                Recruiter Powertools · User Manual &amp; Protection Guide
              </h2>
              <p className="text-[12.5px] text-slate-500 mt-0.5">
                Step-by-step setup for recruiters and security checklist for GitHub + Vercel hosting.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close user manual"
            onClick={onClose}
            className="rounded-[7px] p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`rounded-[10px] border px-3.5 py-2.5 text-left cursor-pointer transition-colors ${
              tab === 'users'
                ? 'border-[#2859c5] bg-[#f4f8ff] text-[#1a47a8]'
                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
            }`}
          >
            <div className="flex items-center gap-2 text-[13px] font-bold">
              <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>For Recruiter Users</span>
            </div>
            <p className="text-[11.5px] text-slate-500 mt-0.5">
              Zero server config — connect your own Gmail &amp; WhatsApp Web
            </p>
          </button>

          <button
            type="button"
            onClick={() => setTab('owner')}
            className={`rounded-[10px] border px-3.5 py-2.5 text-left cursor-pointer transition-colors ${
              tab === 'owner'
                ? 'border-emerald-600 bg-emerald-50/70 text-emerald-900'
                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
            }`}
          >
            <div className="flex items-center gap-2 text-[13px] font-bold">
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Owner &amp; GitHub / Vercel Protection</span>
            </div>
            <p className="text-[11.5px] text-slate-500 mt-0.5">
              Built-in isolation, secret safety, and domain locks
            </p>
          </button>
        </div>

        {tab === 'users' ? (
          <div className="space-y-3.5 text-[13px] leading-[1.6] text-slate-700">
            <div className="rounded-[10px] border border-slate-200 bg-slate-50/60 p-4 space-y-1.5">
              <p className="font-bold text-[#131b2e]">1. Account Sign-In (No IT Setup Required)</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Sign up with your email, click the verification link in your inbox, and complete your short recruiter profile.</li>
                <li>Once approved by the workspace admin (or instant trial if enabled), all AI sourcing tools unlock automatically.</li>
              </ol>
            </div>

            <div className="rounded-[10px] border border-slate-200 bg-slate-50/60 p-4 space-y-1.5">
              <p className="font-bold text-[#131b2e]">2. Email Outreach (Personal or Official Gmail / Outlook)</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Your ATS login email is used only for signing into this workspace—it never sends candidate emails automatically.</li>
                <li>Open <strong>Email Outreach</strong>, choose <strong>Gmail</strong> or <strong>Outlook</strong> (<strong>Personal</strong> or <strong>Official</strong>), and connect the exact email account you want candidates to reply to.</li>
                <li>Paste emails or upload resumes/sheets, attach a JD if needed, click <strong>Send</strong>, and use <strong>Kill Switch</strong> anytime to stop remaining sends.</li>
              </ol>
            </div>

            <div className="rounded-[10px] border border-slate-200 bg-slate-50/60 p-4 space-y-1.5">
              <p className="font-bold text-[#131b2e]">3. WhatsApp Outreach &amp; Mobile Contact Sync</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Open <strong>WhatsApp Outreach</strong> and stay on <strong>1. Web-Based Message (WhatsApp Web)</strong>—it requires zero API keys and opens chats in your own browser WhatsApp Web window.</li>
                <li>Option 2 (Official WhatsApp Cloud API) is reserved for the workspace owner&apos;s verified Meta Business number.</li>
                <li>In <strong>Mobile Contact Sync</strong>, sign in to your own Google Contacts or download the CSV / vCard file directly to your phone.</li>
              </ol>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5 text-[13px] leading-[1.6] text-slate-700">
            <div className="rounded-[10px] border border-emerald-200 bg-emerald-50/50 p-4 space-y-1.5">
              <p className="font-bold text-[#131b2e]">Built-In Protections Already Active</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>
                  <strong>Owner Relay Guard (403 Lock):</strong> Server-side <code className="font-mono">SMTP_*</code> email relay and <code className="font-mono">WHATSAPP_CLOUD_*</code> Meta API endpoints require a verified Firebase session and strictly permit only the Owner/Admins (or UIDs explicitly added to <code className="font-mono">SERVER_RELAY_ALLOWED_UIDS</code>). External users cannot spend your Meta or SMTP quota.
                </li>
                <li>
                  <strong>GitHub Secret Protection:</strong> <code className="font-mono">.gitignore</code> excludes all <code className="font-mono">.env*</code> files while keeping empty templates in <code className="font-mono">.env.example</code>.
                </li>
                <li>
                  <strong>Per-User Data &amp; Token Isolation:</strong> External users connect their own Gmail and Google Contacts via client-side OAuth—their tokens remain in their own browser session and never mix across users. Firestore security rules block cross-user reads/writes, role escalation, and quota tampering.
                </li>
              </ul>
            </div>

            <div className="rounded-[10px] border border-slate-200 bg-slate-50/60 p-4 space-y-1.5">
              <p className="font-bold text-[#131b2e]">3-Step Checklist Before Sharing Your Vercel Link</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>
                  <strong>Vercel Environment Variables:</strong> Add <code className="font-mono">GEMINI_API_KEY</code> (and optionally your <code className="font-mono">WHATSAPP_CLOUD_*</code> / <code className="font-mono">SMTP_*</code>) in Vercel Project Settings. Never prefix private tokens with <code className="font-mono">VITE_</code>.
                </li>
                <li>
                  <strong>Firebase Authorized Domains:</strong> In Firebase Console → Authentication → Settings, keep only <code className="font-mono">localhost</code> and your exact <code className="font-mono">.vercel.app</code> / custom domain.
                </li>
                <li>
                  <strong>Google Cloud Console Restrictions:</strong> Restrict your OAuth Client ID and Web API Key to your Vercel domain so cloned sites cannot reuse your Google login or Firebase quota.
                </li>
              </ol>
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[8px] bg-[#131b2e] hover:bg-slate-800 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer"
          >
            Close Guide
          </button>
        </div>
      </div>
    </div>
  );
}
