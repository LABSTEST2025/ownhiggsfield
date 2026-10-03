/**
 * Landing for the authenticated operator (Story 1.2): the app shell under the
 * Top bar with a minimal Connect / Clés placeholder — the Connect step is
 * proposed first (no key → no generation). Story 1.5 replaces this with the
 * full first-launch empty states; Story 1.3 wires the key panel behind the CTA.
 */
export default function LandingPage() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <section
        aria-labelledby="connexion-cles-titre"
        className="w-full max-w-[520px] rounded-panel border border-border bg-surface p-6 text-center"
      >
        <h1 id="connexion-cles-titre" className="text-xl font-semibold">
          Connectez votre première clé
        </h1>
        <p className="mx-auto mt-2 max-w-[420px] text-sm text-text-secondary">
          Aucune clé n&apos;est encore connectée. Ajoutez une clé WaveSpeedAI ou
          OpenRouter pour lancer votre première génération — le panneau
          Connect&nbsp;/&nbsp;Clés arrive à la prochaine étape.
        </p>
        {/* Placeholder CTA (Story 1.3 wires the key panel): outline, 8 px control
            radii, accent focus ring inherited from the design tokens. */}
        <button
          type="button"
          disabled
          title="Le panneau Clés arrive à la prochaine étape."
          className="mt-6 rounded-control border border-border px-4 py-2 text-sm font-medium text-text-secondary"
        >
          Connect / Clés
        </button>
      </section>
    </div>
  );
}
