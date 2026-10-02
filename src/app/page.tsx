/**
 * Status page (Story 1.1): the scaffold's landing surface. Deliberately has no
 * runtime dependency on provider config — it renders fine with no env vars set.
 */
const STATUS_ITEMS = [
  {
    state: "Opérationnel" as const,
    color: "bg-status-success",
    label: "Socle hexagonal",
    detail: "src/core · src/ports · src/adapters · src/app · src/worker — frontière vérifiée par test d'architecture.",
  },
  {
    state: "Verrouillé" as const,
    color: "bg-status-success",
    label: "Design system",
    detail: "Palette sombre native, Geist/Inter + mono pour chaque nombre, colonne 1 200 px, rayons 8/12 px, transitions 150–200 ms.",
  },
  {
    state: "En attente" as const,
    color: "bg-status-running",
    label: "Worker pg-boss",
    detail: "Entrée compilable en place ; les tâches arrivent avec le suivi de solde (Story 1.4).",
  },
  {
    state: "Versionné" as const,
    color: "bg-status-success",
    label: "Déploiement UE",
    detail: "Unités systemd (web + worker, utilisateurs séparés) et gabarits d'environnement — jamais exécutés depuis cette story.",
  },
] as const;

export default function StatusPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="text-sm text-text-tertiary">Socle</p>
        <h1 className="text-2xl font-semibold">Nova Studio est prêt.</h1>
        <p className="max-w-[720px] text-sm text-text-secondary">
          Scaffold hexagonal, design system verrouillé et enveloppe de déploiement UE
          en place. Cette page ne dépend d&apos;aucune configuration fournisseur.
        </p>
      </header>

      <section
        aria-labelledby="socle-etat"
        className="rounded-panel border border-border bg-surface p-6"
      >
        <h2 id="socle-etat" className="text-lg font-medium">
          État du socle
        </h2>
        <ul className="mt-4 space-y-4">
          {STATUS_ITEMS.map((item) => (
            <li key={item.label} className="flex items-start gap-3">
              {/* Status color always paired with a label, never color alone. */}
              <span
                aria-hidden="true"
                className={`mt-1.5 size-2 shrink-0 rounded-full ${item.color}`}
              />
              <div>
                <p className="text-sm font-medium">
                  {item.label}{" "}
                  <span className="font-normal text-text-tertiary">
                    — {item.state}
                  </span>
                </p>
                <p className="text-sm text-text-secondary">{item.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="socle-pile"
        className="rounded-panel border border-border bg-surface p-6"
      >
        <h2 id="socle-pile" className="text-lg font-medium">
          Pile technique
        </h2>
        <p className="mt-2 text-sm text-text-secondary">
          TypeScript 5 strict · Node 22 · Next.js 16 (sortie standalone) · React 19 ·
          Tailwind 4 · shadcn/ui · Drizzle 0.31 · Zod. Configuration 100 % par
          variables d&apos;environnement — voir{" "}
          <code className="rounded-control bg-raised px-1 py-0.5 font-mono text-xs">
            .env.example
          </code>
          .
        </p>
      </section>
    </div>
  );
}
