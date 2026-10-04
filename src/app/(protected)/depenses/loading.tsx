/**
 * Dépenses loading shell (Story 4.1 — UX-DR22; extended by Story 4.2): the
 * route segment's instant loading state (`loading.tsx`, the framework
 * Suspense boundary) rendering STATIC, surface-colored blocks echoing the
 * surface anatomy — the header block, the two breakdown panel blocks (side
 * by side), the column-head line and the day-row lines. NO animation:
 * shimmer is exclusive to running jobs (`animate-pulse` is banned here). No
 * section label: the content is `aria-hidden` presentation only, and a
 * labeled region with no accessible content would be announced as empty.
 */

/** Representative skeleton rows (no read, purely static markup). */
const SKELETON_ROWS = 6;

const HEADER_BLOCK_WIDTHS = ["w-20", "w-16", "w-12", "w-12", "w-14"];
const ROW_BLOCK_WIDTHS = ["w-20", "w-10", "w-8", "w-8", "w-16"];
const BREAKDOWN_BLOCK_WIDTHS = ["w-28", "w-20", "w-14"];
const BREAKDOWN_BAR_WIDTHS = ["w-full", "w-3/4", "w-1/2"];

export default function Loading() {
  return (
    <section className="flex flex-col gap-4" aria-hidden="true">
      <div className="flex flex-col gap-1.5">
        <div className="h-5 w-24 rounded-control bg-raised" />
        <div className="h-3 w-28 rounded-control bg-raised" />
        <div className="h-8 w-32 rounded-control bg-raised" />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {[0, 1].map((panelIndex) => (
          <div
            key={panelIndex}
            className="rounded-panel border border-border bg-surface p-4"
          >
            <div className="mb-3 h-3 w-24 rounded-control bg-raised" />
            {BREAKDOWN_BAR_WIDTHS.map((barWidth, rowIndex) => (
              <div key={rowIndex} className="flex items-center gap-3 py-2">
                <div className={`h-3 ${BREAKDOWN_BLOCK_WIDTHS[rowIndex]} rounded-control bg-raised`} />
                <div className={`h-1.5 ${barWidth} rounded-control bg-raised`} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="overflow-hidden rounded-panel border border-border bg-surface">
        <div className="flex gap-6 border-b border-border px-4 py-2">
          {HEADER_BLOCK_WIDTHS.map((width, index) => (
            <div key={index} className={`h-3 ${width} rounded-control bg-raised`} />
          ))}
        </div>
        {Array.from({ length: SKELETON_ROWS }, (_, rowIndex) => (
          <div key={rowIndex} className="flex gap-6 border-t border-border px-4 py-2.5">
            {ROW_BLOCK_WIDTHS.map((width, index) => (
              <div key={index} className={`h-3 ${width} rounded-control bg-raised`} />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
