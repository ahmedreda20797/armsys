// src/components/sharing/ShareDialogHost.tsx
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — GLOBAL DIALOG HOST
//
//  Mounts ONCE at the app root (same doctrine as the Connect
//  floating root): any module opens the share dialog through the
//  store; this host renders the single dialog instance. No module
//  owns sharing UI.
// ══════════════════════════════════════════════════════════════

'use client';

import { ShareDialog } from './ShareDialog';

export function ShareDialogHost() {
  return <ShareDialog />;
}
