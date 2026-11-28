"use client";

import type { ButtonHTMLAttributes } from "react";
import { openQuickLog } from "@/lib/quick-log";

/** Opens the quick log sheet. Style it like any button; pass contactIds to pick people up front. */
export function QuickLogButton({ contactIds, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { contactIds?: string[] }) {
  return <button type="button" {...props} onClick={() => openQuickLog(contactIds)} />;
}
