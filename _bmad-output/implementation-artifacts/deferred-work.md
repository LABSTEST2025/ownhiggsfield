- source_spec: `_bmad-output/implementation-artifacts/spec-7-1-ligne-meta-des-cartes-sans-debordement.md`
  summary: Re-verify the gallery card meta-row wrap behavior once Story 5.2 ships longer, more varied paramsSummary values.
  evidence: The Story 7.1 fix was validated against today's params values; epic-7-context flags 5.2 as making paramsSummary longer and more varied, and the overflow fix must tolerate it (unverified, low — prove by re-running the grid tests plus a ~380 px visual check after 5.2 lands).
