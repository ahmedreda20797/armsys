// ══════════════════════════════════════════════════════════════
//  Risk Center — per-employee shortcut actions
//  (§UNIFIED-NOTIFICATIONS-FINAL · Improvement 1)
//
//  The Risk Center attention bar (removed by the notifications
//  cleanup) carried the page's ONLY shortcuts to Employee 360 and the
//  Performance Hub. They are restored here as ROW actions on the risk
//  table — never as a page-level alert bar.
//
//  Contract:
//    • Both destinations share ONE permission key ('employee360' —
//      APP_PAGES), and this module stays key-agnostic on purpose: the
//      caller passes an access map per destination, and an action the
//      viewer may not open is `hidden` (never rendered) — no action can
//      lead to an unauthorized page. Enforcement itself is unchanged and
//      stays server-side on the destination data.
//    • The employee id travels EXACTLY as the existing store contract
//      expects (the same calls the removed bar made):
//        Employee 360    → openEmployee360(employeeId)                 (overlay)
//        Performance Hub → navigateTo('employeePerformanceHub',
//                                     undefined, { employeeId })       (page)
//    • No React, no JSX: the decision logic is unit-testable in node.
// ══════════════════════════════════════════════════════════════

export type RiskEmployeeShortcutKey = 'employee360' | 'performanceHub';

/** The destination page ids as the app store knows them. */
export const RISK_SHORTCUT_PAGES = {
  employee360: 'employee360',
  performanceHub: 'employeePerformanceHub',
} as const;

/** Which destinations the CURRENT viewer may open (true = allowed). */
export type RiskShortcutAccess = Record<RiskEmployeeShortcutKey, boolean>;

export interface RiskEmployeeShortcutAction {
  key: RiskEmployeeShortcutKey;
  /** Tooltip + accessible label (Arabic source; the UI boundary translates). */
  label: string;
  /** Drop the action entirely when the viewer cannot open it. */
  hidden: boolean;
}

export const ALL_ALLOWED: RiskShortcutAccess = { employee360: true, performanceHub: true };
export const NONE_ALLOWED: RiskShortcutAccess = { employee360: false, performanceHub: false };

/**
 * The shortcut list for one row. `hidden` is declarative permission
 * filtering — SmartActionMenu drops hidden actions and renders nothing
 * at all when none remain, so a viewer without the destination
 * permission gets no ⋮ control in the row.
 */
export function buildRiskEmployeeShortcuts(access: RiskShortcutAccess): RiskEmployeeShortcutAction[] {
  return [
    { key: 'employee360', label: 'فتح ملف الموظف', hidden: !access.employee360 },
    { key: 'performanceHub', label: 'مركز أداء الموظف', hidden: !access.performanceHub },
  ];
}

/** True when at least one shortcut may be shown for this viewer. */
export function hasVisibleRiskShortcut(access: RiskShortcutAccess): boolean {
  return buildRiskEmployeeShortcuts(access).some((a) => !a.hidden);
}

/** The navigation surface the shortcuts need (a subset of the app store). */
export interface RiskShortcutNavigator {
  openEmployee360: (employeeId: string) => void;
  navigateTo: (page: string, highlightId?: string, params?: Record<string, string>) => void;
}

/**
 * Run ONE shortcut for ONE employee. Returns false (and navigates
 * nowhere) for an unknown key or a missing employee id — a row without
 * an identity can never open someone else's file.
 */
export function runRiskEmployeeShortcut(
  key: RiskEmployeeShortcutKey,
  employeeId: string | null | undefined,
  nav: RiskShortcutNavigator,
): boolean {
  if (!employeeId) return false;
  switch (key) {
    case 'employee360':
      nav.openEmployee360(employeeId);
      return true;
    case 'performanceHub':
      nav.navigateTo(RISK_SHORTCUT_PAGES.performanceHub, undefined, { employeeId });
      return true;
    default:
      return false;
  }
}
