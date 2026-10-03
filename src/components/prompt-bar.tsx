"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from "react";

import {
  acceptReference,
  MAX_REFERENCES,
  REFERENCE_SLOTS,
  type ReferenceSlotId,
} from "@/core/references/slots";

/**
 * Prompt bar (Story 2.4, UX-DR8 / DESIGN.md §Prompt bar): Créer's last
 * element — {colors.surface} band, 1 px top border, inside the locked
 * 1200 px content column — holding the four typed reference slots, the
 * multi-line prompt textarea and the Generate button (passed as `children`
 * so DOM/tab order becomes chips → slots → textarea → Generate, UX-DR18).
 *
 * Slots accept an image through ALL three paths: drag-drop, paste and the
 * « + Ajouter » file picker (the keyboard path). Acceptance is the pure core
 * decision (`acceptReference`) — wrong type rejects with the French
 * explanation at the slot (icon + text, aria-describedby from the focusable
 * slot), untargeted paste with no free slot rejects with the count
 * explanation near the slots. An explicitly targeted occupied slot is
 * replaced (targeting wins; the old object URL is revoked).
 *
 * References stay client-side (`File` + object-URL thumbnails): no upload,
 * no launch path — Story 2.5 owns attaching them to the enqueue and lifting
 * this state. Object URLs are revoked on replace and on unmount.
 */

interface SlotReference {
  readonly file: File;
  readonly url: string;
}

type SlotReferences = Record<ReferenceSlotId, SlotReference | null>;

/** Rejection state: `type` renders at the slot, `count` near the slots. */
interface Rejection {
  readonly target: ReferenceSlotId | "bar";
  readonly reason: "type" | "count";
}

const EMPTY_REFERENCES: SlotReferences = {
  depart: null,
  fin: null,
  personnage: null,
  style: null,
};

const TYPE_REJECTION_TEXT = "Seules les images sont acceptées.";
const COUNT_REJECTION_TEXT = `Aucun emplacement libre : les ${MAX_REFERENCES} références sont déjà utilisées.`;

/** Shared id of the count-rejection explanation (aria-describedby target). */
const BAR_REJECTION_ID = "prompt-bar-rejection";
/** Shared id of the prompt textarea (aria-describedby target for the count rejection). */
const PROMPT_ID = "prompt-input";

const BAR_CLASS = "w-full border-t border-border bg-surface px-6 py-4";
const SLOT_ROW_CLASS = "flex flex-wrap items-center gap-2";
const COUNTER_CLASS = "font-mono text-xs text-text-tertiary";
const SLOT_BASE_CLASS =
  "flex items-center gap-2 rounded-control px-3 py-2 transition-colors duration-150";
const SLOT_EMPTY_CLASS = `${SLOT_BASE_CLASS} border border-dashed border-border`;
const SLOT_FILLED_CLASS = `${SLOT_BASE_CLASS} border border-border-interactive bg-raised`;
/** Visible drop-target state per slot (DESIGN.md: border-interactive-hover). */
const SLOT_DROP_TARGET_CLASS = "border-border-interactive-hover";
const SLOT_REJECTION_CLASS =
  "flex items-center gap-1.5 text-xs text-status-warning";
const PROMPT_CLASS =
  "w-full rounded-control border border-border-interactive bg-surface px-3 py-2 text-sm text-text caret-accent outline-none min-h-[3em] resize-y";

/**
 * Event adapter: the files carried by a drop or a paste (DataTransfer /
 * clipboardData `.files` — empty for a plain-text paste, which must reach
 * the textarea untouched). The acceptance decision is `acceptReference`'s,
 * never the adapter's.
 */
export function filesFromTransfer(transfer: DataTransfer | null): File[] {
  return transfer === null ? [] : Array.from(transfer.files);
}

export function PromptBar({ children }: PromptBarProps) {
  const [references, setReferences] = useState<SlotReferences>(EMPTY_REFERENCES);
  const [prompt, setPrompt] = useState("");
  const [rejection, setRejection] = useState<Rejection | null>(null);
  const [dropTarget, setDropTarget] = useState<ReferenceSlotId | null>(null);

  // A file dropped OUTSIDE any slot would navigate the browser away from the
  // page (losing operator state): the bar neutralizes stray drops for its
  // lifetime (guard cleaned up on unmount).
  useEffect(() => {
    // `Event` (not the React `DragEvent` import): this is the DOM listener.
    const stop = (event: Event) => event.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  // Object-URL lifecycle: created on accept, revoked on replace and on
  // unmount (never leaked) — kept in a ref so the cleanup sees the last set.
  const urlsRef = useRef<Partial<Record<ReferenceSlotId, string>>>({});
  const inputsRef = useRef<Partial<Record<ReferenceSlotId, HTMLInputElement | null>>>({});
  // Synchronous mirror of `references`: several files can be handled within
  // ONE event (multi-file drop) — the React state is stale between them, the
  // mirror is not (empty-slot lookup must see the just-assigned slots).
  const referencesRef = useRef<SlotReferences>(EMPTY_REFERENCES);

  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      for (const url of Object.values(urls)) {
        if (url) URL.revokeObjectURL(url);
      }
    };
  }, []);

  const assign = (slotId: ReferenceSlotId, file: File) => {
    const previous = urlsRef.current[slotId];
    if (previous) URL.revokeObjectURL(previous);
    const url = URL.createObjectURL(file);
    urlsRef.current[slotId] = url;
    referencesRef.current = { ...referencesRef.current, [slotId]: { file, url } };
    setReferences((current) => ({ ...current, [slotId]: { file, url } }));
    setRejection(null);
  };

  /**
   * One incoming file through any path. Explicit target (drop/paste/pick on
   * a slot): type check only — an occupied slot is replaced (targeting
   * wins). Untargeted (paste on the textarea/bar): first empty slot, else
   * the count rejection near the slots — no slot changes.
   */
  const handleFile = (file: File, slotId: ReferenceSlotId | null) => {
    if (slotId !== null) {
      const decision = acceptReference({ contentType: file.type }, false);
      if (decision.kind === "reject") {
        setRejection({ target: slotId, reason: decision.reason });
        return;
      }
      assign(slotId, file);
      return;
    }
    const empty = REFERENCE_SLOTS.find((slot) => referencesRef.current[slot.id] === null);
    // The core contract decides: occupied (no free slot) → count rejection
    // near the slots; wrong type → type rejection at the first empty slot.
    const decision = acceptReference({ contentType: file.type }, empty === undefined);
    if (decision.kind === "reject") {
      setRejection(
        decision.reason === "count"
          ? { target: "bar", reason: "count" }
          : { target: empty?.id ?? "bar", reason: "type" },
      );
      return;
    }
    // An accept implies occupied was false, so a free slot exists.
    if (empty !== null && empty !== undefined) assign(empty.id, file);
  };

  const filledCount = REFERENCE_SLOTS.filter((slot) => references[slot.id] !== null).length;

  const slotRejection = (slotId: ReferenceSlotId): Rejection | null =>
    rejection !== null && rejection.target === slotId ? rejection : null;

  return (
    <div
      className={BAR_CLASS}
      onPaste={(event: ClipboardEvent<HTMLDivElement>) => {
        // Paste with focus inside the bar but on neither a slot nor the
        // textarea (e.g. the « + Ajouter » button) routes untargeted.
        const [first, ...rest] = filesFromTransfer(event.clipboardData);
        if (first) {
          event.preventDefault();
          handleFile(first, null);
          for (const file of rest) handleFile(file, null);
        }
      }}
    >
      <div className="flex flex-col gap-3">
        <div className={SLOT_ROW_CLASS}>
          {/* The four typed slots, rendered from core data in pinned order
              (Départ → Fin → Personnage → Style — the DOM/tab order). */}
          {REFERENCE_SLOTS.map((slot) => {
            const reference = references[slot.id];
            const rejecting = slotRejection(slot.id) !== null;
            const slotClass = reference
              ? SLOT_FILLED_CLASS
              : `${SLOT_EMPTY_CLASS} ${dropTarget === slot.id ? SLOT_DROP_TARGET_CLASS : ""}`;
            return (
              <div
                key={slot.id}
                role="group"
                tabIndex={0}
                aria-label={`Référence ${slot.label}`}
                aria-describedby={rejecting ? `${slot.id}-rejection` : undefined}
                className={slotClass}
                onDragOver={(event: DragEvent<HTMLDivElement>) => {
                  event.preventDefault();
                  setDropTarget(slot.id);
                }}
                onDragLeave={(event: DragEvent<HTMLDivElement>) => {
                  // Crossing a slot CHILD (label span, thumbnail) bubbles a
                  // dragleave from the child — staying inside the slot is
                  // not leaving it (no highlight flicker).
                  if (event.currentTarget.contains(event.relatedTarget as Node)) return;
                  setDropTarget(null);
                }}
                onDrop={(event: DragEvent<HTMLDivElement>) => {
                  event.preventDefault();
                  setDropTarget(null);
                  // Explicit targeting wins for the first file; any extra
                  // files fall through the untargeted path (first empty
                  // slot, count rejection when none).
                  const [first, ...rest] = filesFromTransfer(event.dataTransfer);
                  if (first) handleFile(first, slot.id);
                  for (const file of rest) handleFile(file, null);
                }}
                onPaste={(event: ClipboardEvent<HTMLDivElement>) => {
                  const [first, ...rest] = filesFromTransfer(event.clipboardData);
                  if (first) {
                    event.preventDefault();
                    // The bar-level paste handler must not re-handle this.
                    event.stopPropagation();
                    handleFile(first, slot.id);
                    for (const file of rest) handleFile(file, null);
                  }
                }}
              >
                {reference ? (
                  <>
                    {/* alt = slot type + filename (EXPERIENCE §4.10). A
                        local-File object URL: next/image optimization does
                        not apply to blob URLs (nothing to load remotely). */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={reference.url}
                      alt={`Référence ${slot.label} — ${reference.file.name}`}
                      className="h-10 w-10 rounded-control object-cover"
                    />
                    <span className="text-xs font-medium text-text">{slot.label}</span>
                    <span className="max-w-32 truncate text-xs text-text-secondary">
                      {reference.file.name}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-xs text-text-secondary">{slot.label}</span>
                    <button
                      type="button"
                      className="text-xs text-text-tertiary transition-colors duration-150 hover:text-text"
                      onClick={() => inputsRef.current[slot.id]?.click()}
                    >
                      + Ajouter
                    </button>
                  </>
                )}
                {/* The keyboard path on a FILLED slot too: « Remplacer » opens
                    the same picker (targeting wins — every slot keeps all
                    three input paths). */}
                {reference && (
                  <button
                    type="button"
                    className="text-xs text-text-tertiary transition-colors duration-150 hover:text-text"
                    onClick={() => inputsRef.current[slot.id]?.click()}
                  >
                    Remplacer
                  </button>
                )}
                {/* The keyboard path: « + Ajouter » opens this picker. */}
                <input
                  ref={(element) => {
                    inputsRef.current[slot.id] = element;
                  }}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    const file = event.target.files?.[0];
                    if (file) handleFile(file, slot.id);
                    event.target.value = "";
                  }}
                />
                {rejecting && (
                  <p id={`${slot.id}-rejection`} className={SLOT_REJECTION_CLASS}>
                    <span aria-hidden="true">⚠</span>
                    <span>{TYPE_REJECTION_TEXT}</span>
                  </p>
                )}
              </div>
            );
          })}

          {/* Reference limit counter — mono tertiary, MAX_REFERENCES only
              (one literal so the text is plain, never fragmented). */}
          <span className={COUNTER_CLASS} aria-live="polite">
            {`${filledCount} / ${MAX_REFERENCES} références`}
          </span>
        </div>

        {/* Bar-level rejection near the slots — icon + French text, never
            color-only; the message follows the typed reason (type when a
            non-image arrives with no slot routing, count when full). */}
        {rejection !== null && rejection.target === "bar" && (
          <p id={BAR_REJECTION_ID} className={SLOT_REJECTION_CLASS}>
            <span aria-hidden="true">⚠</span>
            <span>{rejection.reason === "type" ? TYPE_REJECTION_TEXT : COUNT_REJECTION_TEXT}</span>
          </p>
        )}

        {/* Multi-line prompt: 13 px primary text, 2-line min-height, accent
            text cursor. Image paste with no slot focus routes to the first
            empty slot; plain-text paste reaches the textarea untouched. */}
        <textarea
          id={PROMPT_ID}
          aria-label="Prompt"
          aria-describedby={rejection !== null && rejection.target === "bar" ? BAR_REJECTION_ID : undefined}
          className={PROMPT_CLASS}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onPaste={(event: ClipboardEvent<HTMLTextAreaElement>) => {
            const [first, ...rest] = filesFromTransfer(event.clipboardData);
            if (first) {
              event.preventDefault();
              // The bar-level paste handler must not re-handle this.
              event.stopPropagation();
              handleFile(first, null);
              for (const file of rest) handleFile(file, null);
            }
          }}
        />

        {/* The Generate button (Story 2.5 owns the launch) renders after the
            textarea — the bar's trailing element (UX-DR18 tab order). */}
        {children}
      </div>
    </div>
  );
}

export interface PromptBarProps {
  /**
   * The bar's trailing content — Créer passes the existing GenerateButton
   * so the DOM/tab order becomes chips → slots → textarea → Generate.
   */
  children?: ReactNode;
}
