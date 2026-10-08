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
  type ReferenceSlot,
  type ReferenceSlotId,
} from "@/core/references/slots";
import { PROMPT_MAX_LENGTH } from "@/core/jobs/generation";

/**
 * Prompt bar (Story 2.4, UX-DR8 / DESIGN.md §Prompt bar): Créer's last
 * element — {colors.surface} band, 1 px top border, inside the locked
 * 1200 px content column — holding the typed reference slots, the multi-line
 * prompt textarea and the Generate button (passed as `children` so DOM/tab
 * order becomes chips → slots → textarea → Generate, UX-DR18).
 *
 * Story 2.5: the bar is CONTROLLED — prompt + references are lifted to the
 * chips row (the launch needs to collect them); the bar receives the state
 * plus change callbacks and renders the {file, url} records the parent owns.
 * Rejections stay LOCAL (type at the slot, count near the slots — the pure
 * core decision `acceptReference`); the byte cap and duplicate-slot rules are
 * enforced server-side at launch (core, French errors).
 *
 * Story 5.5: the slot set is MODEL-DRIVEN — the bar renders exactly the
 * `slots` the selected model's stored surface exposes (`modelSlotSet`, the
 * four typed ones only, no invented slot) with the mono counter at that
 * surface's exact max (« N / {max} références »). A model without the
 * capacity renders NO slot (AC 3 — the deliberate change from the
 * always-4-slot bar) and attaching is impossible in the UI.
 *
 * Slots accept an image through ALL three paths: drag-drop, paste and the
 * « + Ajouter » file picker (the keyboard path). An explicitly targeted
 * occupied slot is replaced (targeting wins).
 */

/**
 * One lifted reference (Story 3.4 union). `file` entry: the parent owns the
 * File and its object URL (the Story 2.5 path, byte-for-byte unchanged).
 * Reused entry (Story 3.4): the display rides the per-request SIGNED url —
 * no object URL, no File — and the launch rides the core-owned triple
 * `{sourceGenerationId, sourceKey, contentType}` (the relaunch idiom).
 */
export type PromptBarReference =
  | { readonly file: File; readonly url: string }
  | {
      readonly url: string;
      readonly contentType: string;
      readonly sourceGenerationId: string;
      readonly sourceKey: string;
    };

export type PromptBarReferences = Record<ReferenceSlotId, PromptBarReference | null>;

/** Rejection state: `type` renders at the slot, `count` near the slots. */
interface Rejection {
  readonly target: ReferenceSlotId | "bar";
  readonly reason: "type" | "count";
}

const EMPTY_REFERENCES: PromptBarReferences = {
  depart: null,
  fin: null,
  personnage: null,
  style: null,
};

const TYPE_REJECTION_TEXT = "Seules les images sont acceptées.";
/**
 * The count-rejection copy (Story 5.5): names the MODEL max (the surface's
 * exact bound, possibly above 4); a max-0 model gets its own line (no slot
 * exists — attaching is impossible in the UI, paste included).
 */
function countRejectionText(maxSlots: number): string {
  return maxSlots === 0
    ? "Ce modèle n'accepte pas de référence."
    : `Aucun emplacement libre : les ${maxSlots} références sont déjà utilisées.`;
}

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

export interface PromptBarProps {
  /** Lifted prompt (chips-row state). */
  prompt: string;
  onPromptChange: (prompt: string) => void;
  /** Lifted references (chips-row state, object URLs owned by the parent). */
  references: PromptBarReferences;
  /**
   * Story 5.5 — the model-driven slot set (`modelSlotSet` over the selected
   * model's schema): the typed slots this model exposes, in pinned order,
   * and the counter's max (the surface's exact bound). Empty = no slot.
   */
  slots: readonly ReferenceSlot[];
  maxSlots: number;
  /** Targeted assign/replace (drop/paste/pick on a slot — targeting wins). */
  onAssign: (slotId: ReferenceSlotId, file: File) => void;
  /**
   * Untargeted accept (paste/drop with no slot focus): the PARENT routes to
   * its first empty slot — its synchronous mirror sees the just-assigned
   * slots within one multi-file event (the props would be stale). The typed
   * outcome drives the bar's local rejection (type at the first empty slot,
   * count near the slots).
   */
  onAccept: (
    file: File,
  ) =>
    | { assigned: true }
    | { assigned: false; target: ReferenceSlotId | "bar"; reason: "type" | "count" };
  children?: ReactNode;
}

export function PromptBar({
  children,
  prompt,
  onPromptChange,
  references,
  slots,
  maxSlots,
  onAssign,
  onAccept,
}: PromptBarProps) {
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

  const inputsRef = useRef<Partial<Record<ReferenceSlotId, HTMLInputElement | null>>>({});

  /**
   * One incoming file through any path. Explicit target (drop/paste/pick on
   * a slot): type check only — an occupied slot is replaced (targeting
   * wins). Untargeted (paste on the textarea/bar): the PARENT routes to the
   * first empty slot and returns the typed outcome (accept, type rejection
   * at the first empty slot, count rejection near the slots — no slot
   * changes from the bar).
   */
  const handleFile = (file: File, slotId: ReferenceSlotId | null) => {
    if (slotId !== null) {
      const decision = acceptReference({ contentType: file.type }, false);
      if (decision.kind === "reject") {
        setRejection({ target: slotId, reason: decision.reason });
        return;
      }
      onAssign(slotId, file);
      setRejection(null);
      return;
    }
    const outcome = onAccept(file);
    setRejection(outcome.assigned ? null : { target: outcome.target, reason: outcome.reason });
  };

  const filledCount = slots.filter((slot) => references[slot.id] !== null).length;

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
          {/* The model-driven typed slots, rendered from core data: the
              TYPED slots render in pinned order (Départ → Fin → Personnage →
              Style — the DOM/tab order), the FRAME slots follow the surface's
              own order (modelSlotSet). Story 5.5: only the slots the model's
              surface exposes. */}
          {slots.map((slot) => {
            const reference = references[slot.id];
            // Story 3.4: a reused entry has no File — « réutilisée » stands in
            // for the filename in both the alt and the name span.
            const referenceName = reference
              ? "file" in reference
                ? reference.file.name
                : "réutilisée"
              : null;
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
                        not apply to blob URLs (nothing to load remotely).
                        Story 3.4: a reused entry has no File — its alt/name
                        carry the « réutilisée » word instead. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={reference.url}
                      alt={`Référence ${slot.label} — ${referenceName}`}
                      className="h-10 w-10 rounded-control object-cover"
                    />
                    <span className="text-xs font-medium text-text">{slot.label}</span>
                    <span className="max-w-32 truncate text-xs text-text-secondary">
                      {referenceName}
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

          {/* Reference limit counter — mono tertiary, the MODEL's exact max
              only (one literal so the text is plain, never fragmented). */}
          <span className={COUNTER_CLASS} aria-live="polite">
            {`${filledCount} / ${maxSlots} références`}
          </span>
        </div>

        {/* Bar-level rejection near the slots — icon + French text, never
            color-only; the message follows the typed reason (type when a
            non-image arrives with no slot routing, count when full). */}
        {rejection !== null && rejection.target === "bar" && (
          <p id={BAR_REJECTION_ID} className={SLOT_REJECTION_CLASS}>
            <span aria-hidden="true">⚠</span>
            <span>{rejection.reason === "type" ? TYPE_REJECTION_TEXT : countRejectionText(maxSlots)}</span>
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
          // The client mirror of the core cap — the server stays the authority;
          // this only avoids a doomed round trip.
          maxLength={PROMPT_MAX_LENGTH}
          onChange={(event) => onPromptChange(event.target.value)}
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
