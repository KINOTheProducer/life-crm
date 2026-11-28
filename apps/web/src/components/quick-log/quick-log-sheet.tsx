"use client";

import type { InteractionType } from "@life-crm/core";
import { Check, Mic, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { searchPeople } from "@/app/(app)/palette-actions";
import { quickLog, quickLogOptions, undoQuickLog, type QuickLogOptions, type QuickLogPerson } from "@/app/(app)/quick-log/actions";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { textareaClass } from "@/lib/forms";
import { avatarSrc } from "@/lib/immich-urls";
import { OPEN_QUICK_LOG, type OpenQuickLogDetail } from "@/lib/quick-log";
import { cn } from "@/lib/utils";

/** The ways people actually keep in touch, with how the save button reads for each. */
const kinds: { type: InteractionType; label: string; verb: string }[] = [
  { type: "in_person", label: "In person", verb: "time with" },
  { type: "call", label: "Call", verb: "a call with" },
  { type: "message", label: "Texts", verb: "texts with" },
  { type: "video", label: "Video", verb: "a video call with" },
  { type: "email", label: "Email", verb: "emails with" },
  { type: "event", label: "Event", verb: "an event with" },
];

type When = "today" | "yesterday" | "pick";
const whens: { when: When; label: string }[] = [
  { when: "today", label: "Today" },
  { when: "yesterday", label: "Yesterday" },
  { when: "pick", label: "Pick a day" },
];

/** Most people log the same kind of catch-up most of the time, so start where they left off. */
const TYPE_KEY = "quick-log:type";

function rememberedType(): InteractionType {
  try {
    const saved = localStorage.getItem(TYPE_KEY);
    const match = kinds.find((k) => k.type === saved);
    if (match) return match.type;
  } catch {
    // Storage can be blocked; the default is fine.
  }
  return "in_person";
}

function rememberType(type: InteractionType) {
  try {
    localStorage.setItem(TYPE_KEY, type);
  } catch {
    // Not worth bothering anyone about.
  }
}

/** Typing in a field shouldn't trigger the shortcut. */
function typing(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
}

function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]} and ${names.length - 1} others`;
}

const shortDate = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * Log a catch-up from anywhere: pick people (overdue ones first), how and when, and an
 * optional note. Opens with L, the command palette, or any `openQuickLog()` call.
 */
export function QuickLogSheet() {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState<QuickLogOptions | null>(null);
  const [selected, setSelected] = useState<QuickLogPerson[]>([]);
  const [type, setType] = useState<InteractionType>("in_person");
  const [when, setWhen] = useState<When>("today");
  const [picked, setPicked] = useState("");
  const [summary, setSummary] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<QuickLogPerson[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [, startSearch] = useTransition();
  // Counts opens, so a slow load from an earlier open can't land in a later one.
  const opens = useRef(0);

  const open = useCallback((contactIds?: string[]) => {
    const n = ++opens.current;
    setOptions(null);
    setSelected([]);
    setType(rememberedType());
    setWhen("today");
    setPicked("");
    setSummary("");
    setQuery("");
    setResults([]);
    setError(null);
    if (!dialog.current?.open) dialog.current?.showModal();
    quickLogOptions(contactIds ?? [])
      .then((o) => {
        if (opens.current !== n) return;
        setOptions(o);
        setSelected(o.preselected);
        // Phones only get the keyboard when they ask for it.
        if (o.preselected.length === 0 && window.matchMedia("(pointer: fine)").matches) search.current?.focus();
      })
      .catch(() => {
        if (opens.current === n) setError("Couldn't load your people. Close this and try again.");
      });
  }, []);

  useEffect(() => {
    const onOpen = (e: Event) => open((e as CustomEvent<OpenQuickLogDetail>).detail?.contactIds);
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "l" || e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      // Not on top of the palette or another sheet.
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      open();
    };
    window.addEventListener(OPEN_QUICK_LOG, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_QUICK_LOG, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(
      () =>
        startSearch(async () => {
          const found = await searchPeople(q);
          if (cancelled) return;
          setResults(found.map((p) => ({ id: p.id, name: p.name, firstName: p.name.split(" ")[0] ?? p.name, avatarRef: p.avatarRef, hint: p.hint })));
        }),
      150,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const isPicked = (id: string) => selected.some((p) => p.id === id);
  const toggle = (person: QuickLogPerson) =>
    setSelected((s) => (s.some((p) => p.id === person.id) ? s.filter((p) => p.id !== person.id) : [...s, person]));
  const add = (person: QuickLogPerson) => {
    setSelected((s) => (s.some((p) => p.id === person.id) ? s : [...s, person]));
    setQuery("");
    search.current?.focus();
  };

  const suggested = options?.suggested ?? [];
  // Anyone picked from search sits in front of the suggestions, so they stay visible.
  const tiles = [...selected.filter((p) => !suggested.some((s) => s.id === p.id)), ...suggested];
  const matches = query.trim() ? results : [];

  const kind = kinds.find((k) => k.type === type) ?? kinds[0]!;
  const date = when === "today" ? options?.today : when === "yesterday" ? options?.yesterday : picked;
  const pickedLabel = picked ? shortDate.format(new Date(`${picked}T00:00:00Z`)) : null;
  const dayWord = when === "pick" ? (pickedLabel ? `on ${pickedLabel}` : "") : when;
  const who = joinNames(selected.map((p) => p.firstName));
  const canSave = selected.length > 0 && !!date && !saving;
  const saveLabel = saving ? "Saving…" : selected.length ? `Log ${kind.verb} ${who}` : "Pick who you caught up with";

  const save = () => {
    if (!canSave || !date) return;
    setError(null);
    startSaving(async () => {
      const res = await quickLog({ contactIds: selected.map((p) => p.id), type, date, summary });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      rememberType(type);
      dialog.current?.close();
      toast.success(`Logged ${kind.verb} ${who} ${dayWord}.`, {
        action: {
          label: "Undo",
          onClick: () => {
            void undoQuickLog(res.interactionId).then(() => toast("Took that back."));
          },
        },
      });
    });
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="quick-log-title"
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
      onClose={() => {
        opens.current++;
      }}
      className="mx-0 mt-auto mb-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-[1.75rem] bg-background p-0 text-foreground backdrop:bg-black/40 md:m-auto md:w-[min(560px,calc(100vw-2rem))] md:rounded-3xl"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="grid gap-5 px-4 pt-3 md:p-6"
      >
        <span aria-hidden className="mx-auto h-1.5 w-10 rounded-full bg-border md:hidden" />
        <div className="flex items-center justify-between gap-3">
          <h2 id="quick-log-title" className="type-display text-[1.875rem]">
            Log a catch-up
          </h2>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className="grid size-11 place-items-center rounded-full bg-card">
            <X className="size-5" strokeWidth={1.8} />
          </button>
        </div>

        <fieldset className="grid gap-2.5">
          <legend className="mb-2.5 text-[13px] text-muted-foreground">Who{suggested.length > 0 && ", overdue first"}</legend>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (matches[0]) add(matches[0]);
                }
              }}
              placeholder="Someone else"
              aria-label="Find someone else"
              autoComplete="off"
              className="h-11 w-full rounded-full border border-input bg-card pr-4 pl-10 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>
          {matches.length > 0 && (
            <ul aria-label="Matches" className="divide-y divide-border rounded-2xl bg-card px-2">
              {matches.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => add(p)} className="flex min-h-12 w-full items-center gap-3 px-2 text-left text-sm">
                    <Avatar id={p.id} name={p.name} src={avatarSrc(p.avatarRef)} size={28} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {isPicked(p.id) ? (
                      <Check className="size-4" aria-label="Picked" />
                    ) : (
                      p.hint && <span className="max-w-[45%] truncate text-[13px] text-muted-foreground">{p.hint}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!options && !error ? (
            <div aria-hidden className="grid grid-cols-3 gap-2">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className="h-24 animate-pulse rounded-[1.125rem] bg-card" />
              ))}
            </div>
          ) : tiles.length > 0 ? (
            <div className="grid grid-cols-3 gap-2">
              {tiles.map((p) => {
                const on = isPicked(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(p)}
                    className={cn(
                      "relative flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-[1.125rem] px-1 py-2.5 text-center outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                      on ? "bg-primary text-primary-foreground" : "bg-card hover:bg-secondary",
                    )}
                  >
                    <Avatar id={p.id} name={p.name} src={avatarSrc(p.avatarRef)} size={40} />
                    <span className="max-w-full truncate text-sm font-medium">{p.firstName}</span>
                    {p.hint && <span className={cn("max-w-full truncate text-xs", on ? "text-primary-foreground/80" : "text-muted-foreground")}>{p.hint}</span>}
                    {on && (
                      <span aria-hidden className="absolute top-2 right-2 grid size-5 place-items-center rounded-full bg-coral text-[#14120f]">
                        <Check className="size-3" strokeWidth={3} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            options && <p className="text-sm text-muted-foreground">Search for who you caught up with.</p>
          )}
        </fieldset>

        <fieldset>
          <legend className="mb-2.5 text-[13px] text-muted-foreground">How</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {kinds.map((k) => (
              <label
                key={k.type}
                className="flex h-11 cursor-pointer items-center justify-center rounded-full bg-card text-sm transition-colors has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input type="radio" name="type" value={k.type} checked={type === k.type} onChange={() => setType(k.type)} className="sr-only" />
                {k.label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2.5 text-[13px] text-muted-foreground">When</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {whens.map((w) => (
              <label
                key={w.when}
                className="flex h-11 cursor-pointer items-center justify-center rounded-full bg-card text-sm transition-colors has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input type="radio" name="when" value={w.when} checked={when === w.when} onChange={() => setWhen(w.when)} className="sr-only" />
                {w.when === "pick" && pickedLabel ? pickedLabel : w.label}
              </label>
            ))}
          </div>
          {when === "pick" && (
            <input
              type="date"
              aria-label="Day you caught up"
              value={picked}
              max={options?.today}
              onChange={(e) => setPicked(e.target.value)}
              className="mt-2 h-11 w-full rounded-xl border border-input bg-card px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          )}
        </fieldset>

        <div className="relative">
          <textarea
            aria-label="Anything to remember (optional)"
            rows={2}
            maxLength={2000}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                save();
              }
            }}
            placeholder="Anything to remember? Optional"
            className={cn(textareaClass, "block resize-none pr-14")}
          />
          <Link
            href={selected.length === 1 ? `/capture/new?contact=${selected[0]!.id}` : "/capture/new"}
            onClick={() => dialog.current?.close()}
            aria-label="Say it instead, as a voice note"
            title="Say it instead"
            className="absolute top-2 right-2 grid size-10 place-items-center rounded-full bg-secondary"
          >
            <Mic className="size-[18px]" strokeWidth={1.8} />
          </Link>
        </div>

        {/* Stays in reach on short phones, where the sheet scrolls. */}
        <div className="sticky bottom-0 -mx-4 grid gap-2 bg-background px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+1rem)] md:static md:mx-0 md:p-0">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" disabled={!canSave} className="w-full">
            {saveLabel}
          </Button>
          <p className="hidden text-center text-xs text-muted-foreground md:block">Press L anywhere to open this. Ctrl or ⌘ Enter saves.</p>
        </div>
      </form>
    </dialog>
  );
}
