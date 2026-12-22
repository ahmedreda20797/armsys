// src/components/sharing/ShareRecordButton.tsx
// ══════════════════════════════════════════════════════════════
//  QNALYS Sharing — THE SHARE ACTION BUTTON
//
//  The one reusable entry point modules place on record rows/cards/
//  details (§INTEGRATION: no module implements sharing logic — it
//  renders this button with the record's pointer). Opens the global
//  share dialog; the optional label is dialog-only identification.
// ══════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SharedRecordRef } from '@/lib/sharing/types';
import { useShareDialogStore } from './share-dialog-store';

export interface ShareRecordButtonProps {
  /** The record pointer (entity from the registry + record id). */
  share: SharedRecordRef;
  /** Dialog-only display label (never persisted, never sent). */
  label?: string | null;
  /** Visual size matching the host surface. */
  size?: 'sm' | 'icon';
  className?: string;
  ariaLabel?: string;
}

export function ShareRecordButton({ share, label = null, size = 'icon', className, ariaLabel }: ShareRecordButtonProps) {
  const openShareDialog = useShareDialogStore((s) => s.openShareDialog);

  return (
    <Button
      variant="ghost"
      size={size}
      className={className ?? 'h-7 w-7 p-0 text-slate-400 hover:text-emerald-300'}
      onClick={(e) => {
        e.stopPropagation();
        openShareDialog(share, label);
      }}
      aria-label={ariaLabel ?? 'مشاركة السجل'}
      title="مشاركة السجل"
    >
      <Share2 className={size === 'icon' ? 'w-3.5 h-3.5' : 'w-4 h-4 ml-1.5'} />
    </Button>
  );
}
