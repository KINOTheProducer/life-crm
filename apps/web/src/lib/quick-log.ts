/** Window event that opens the quick log sheet, optionally with people already picked. */
export const OPEN_QUICK_LOG = "open-quick-log";

export interface OpenQuickLogDetail {
  contactIds?: string[];
}

export function openQuickLog(contactIds?: string[]) {
  window.dispatchEvent(new CustomEvent<OpenQuickLogDetail>(OPEN_QUICK_LOG, { detail: { contactIds } }));
}
