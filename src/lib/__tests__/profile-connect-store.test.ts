// src/lib/__tests__/profile-connect-store.test.ts
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES §FINAL-ACCEPTANCE — CONNECT STATE PRESERVATION
//
//  Opening a profile overlay from Connect must NEVER disturb the
//  underlying conversation session. The floating store is the single
//  source of truth for that session (active conversation, visibility,
//  per-conversation drafts) — proven here at the store level:
//    • openProfile does NOT close the panel or the conversation window
//    • openProfile does NOT touch the drafts (the message being typed
//      survives viewing a profile)
//    • closeProfile restores the exact prior overlay state
//    • the profile target switches cleanly (member list → profile A →
//      profile B without residue)
// ══════════════════════════════════════════════════════════════

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { useConnectFloatingStore } from '@/components/connect/floating/connect-floating-store';

function snapshot(): {
  panelOpen: boolean;
  activeConversationId: string | null;
  windowOpen: boolean;
  drafts: Record<string, string>;
  profileUserId: string | null;
} {
  const s = useConnectFloatingStore.getState();
  return {
    panelOpen: s.panelOpen,
    activeConversationId: s.activeConversationId,
    windowOpen: s.windowOpen,
    drafts: { ...s.drafts },
    profileUserId: s.profileUserId,
  };
}

beforeEach(() => {
  useConnectFloatingStore.getState().reset();
});

describe('§CONNECT-REGRESSION — opening a profile preserves the conversation session', () => {
  it('openProfile leaves the panel, the active conversation and the draft untouched', () => {
    const store = useConnectFloatingStore.getState();
    store.openConversation('conv_1', { openPanel: true });
    store.setDraft('conv_1', 'رسالة قيد الكتابة...');

    store.openProfile('usr_omar');

    const after = useConnectFloatingStore.getState();
    assert.equal(after.profileUserId, 'usr_omar', 'the profile overlay opens');
    assert.equal(after.panelOpen, true, 'the panel stays open underneath');
    assert.equal(after.activeConversationId, 'conv_1', 'the SAME conversation stays active');
    assert.equal(after.windowOpen, true, 'the conversation window stays open');
    assert.equal(after.drafts['conv_1'], 'رسالة قيد الكتابة...', 'the draft survives');
  });

  it('closeProfile restores the exact prior overlay state (back to the conversation)', () => {
    useConnectFloatingStore.getState().openConversation('conv_2', { openPanel: true });
    useConnectFloatingStore.getState().setDraft('conv_2', 'مسودة');
    const before = snapshot();
    useConnectFloatingStore.getState().openProfile('usr_rana');

    useConnectFloatingStore.getState().closeProfile();

    const after = snapshot();
    assert.equal(after.profileUserId, null, 'the profile overlay closed');
    assert.equal(after.panelOpen, true);
    assert.equal(after.activeConversationId, 'conv_2');
    assert.equal(after.windowOpen, true);
    assert.deepEqual(after.drafts, { conv_2: 'مسودة' });
    assert.equal(JSON.stringify(after), JSON.stringify(before), 'the session state is exactly the pre-profile state');
  });

  it('switching profile targets leaves no residue', () => {
    const store = useConnectFloatingStore.getState();
    store.openProfile('usr_a');
    store.openProfile('usr_b');
    assert.equal(useConnectFloatingStore.getState().profileUserId, 'usr_b');
    store.closeProfile();
    assert.equal(useConnectFloatingStore.getState().profileUserId, null);
  });

  it('reset clears the profile overlay too (logout / identity change)', () => {
    const store = useConnectFloatingStore.getState();
    store.openConversation('conv_1');
    store.openProfile('usr_omar');
    store.reset();
    const s = useConnectFloatingStore.getState();
    assert.equal(s.profileUserId, null);
    assert.equal(s.activeConversationId, null);
    assert.deepEqual(s.drafts, {});
  });
});
