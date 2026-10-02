---
name: bmad-build-loop
description: Orchestrates a full BMAD build run by executing the `bmad-build-auto` skill on every remaining story, one at a time, each in a brand-new pi session started through herdr, until all tickets are reviewed and committed or the model credit/quota runs out. Use whenever the user wants the whole sprint, epic or backlog built unattended ("lance toutes les stories", "enchaîne les stories", "build auto sur tous les tickets", "finis le sprint", "finis l'epic", "run all the stories", "build everything", "reprends la boucle"), even if they don't mention herdr, sessions or bmad-build-auto by name. Always prefer this skill over calling bmad-build-auto directly when more than one story remains. Requires running inside herdr (HERDR_ENV=1).
---

# BMAD build loop

You are the orchestrator. For each remaining story you start a fresh pi session in a herdr pane, dispatch `bmad-build-auto` in standalone mode on that single story, wait for its explicit HALT, verify the result, sync `sprint-status.yaml`, close the pane, and move on, until no story is left or credit runs out. Hard rules: one new pi session per story, strictly one story at a time, never in parallel. Never plan, implement, review or fix a story yourself: the only file you edit is `sprint-status.yaml` and the only commit you make is its sync commit. Never skip past a story that halted `blocked` or failed; stop instead.

## Prerequisites (check once, then remember)

1. Running inside herdr: `test "${HERDR_ENV:-}" = 1`. If it fails, say you are not inside herdr and stop.
2. herdr answers and knows pi: `herdr status`, then `herdr agent` (prints the group help; `pi` must be in the kind list).
3. `bmad-build-auto` is in your own list of available skills for this project. If not, stop and say so.
4. Sprint tracker exists: `_bmad-output/implementation-artifacts/sprint-status.yaml`. If missing, run `find . -name sprint-status.yaml -not -path "*/node_modules/*"`. If none is found, stop and ask the user to run sprint planning first. You own this file during the run; `bmad-build-auto` never writes it.
5. Story source exists: `find . -name epics.md -not -path "*/node_modules/*"`. Remember its path. Never read it in full.
6. Git tree is clean: `git status --porcelain` prints nothing. If it prints anything, stop and list the files: `bmad-build-auto` halts `blocked` on a dirty tree, so every session would fail.
7. Note the current branch (`git branch --show-current`). Do not switch branches during the run.

No Composio call is needed: this skill only drives local CLIs (herdr, pi, git). Do not create a `stories.yaml`; the run uses standalone dispatch only.

## Steps

1. Build the queue by crossing the two signals. A story key is `<epic>-<story>-<slug>` (ignore `epic-*` and `*-retrospective` entries); its id is `<epic>-<story>`, e.g. `1-2`.

```bash
grep -nE "^\s+[0-9]+-[0-9]+-" <sprint-status path>
find . -name 'spec-*.md' -not -path '*/node_modules/*' -exec grep -lE "^status: *done" {} +
```

   - Done in both (`sprint-status.yaml` says `done` and `spec-<id>-*.md` has `status: done`): finished.
   - Spec done, sprint-status not done: a previous sync was missed. Run the sprint sync of step 8 for that story, then count it as finished.
   - Sprint-status done, no done spec: list these stories in one line and ask once whether to treat them as finished. Do not guess.
   - Anything else: remaining, in file order.

   Apply any scope the user gave (one epic, a starting story, a maximum count). If the queue is empty, report that everything is already done and stop.

2. Announce the run in one line (number of stories, first id) and start. Do not ask for confirmation; invoking this skill is the confirmation.

3. For the first story in the queue, get its title without reading the whole file:

```bash
grep -nE "^#+ *Story 1\.2" <epics.md path>
```

   If there is no match, stop the loop, reason `échec` (story not found in `epics.md`).

4. Create a pane and keep the user's focus where it is:

```bash
herdr pane split --current --direction right --cwd "$PWD" --no-focus
```

   Read the pane ID from `.result.pane.pane_id`. Use `--direction down` if your pane is narrow (`herdr pane layout --pane "$HERDR_PANE_ID"`).

5. Start a new pi session in that pane. Name it `s<id>` (e.g. `s1-2`; names must start with a letter):

```bash
herdr agent start s1-2 --kind pi --pane <pane_id>
```

   If it returns `agent_not_ready`, run `herdr agent wait s1-2 --timeout 60000` before prompting.

6. Dispatch the story in standalone mode and wait (timeouts are in milliseconds):

```bash
herdr agent prompt s1-2 "/skill:bmad-build-auto Story 1.2 (<title>) as defined in <epics.md path>. This story only. No human is available, do not ask questions. End with your explicit HALT, done or blocked with the blocking condition." --wait --timeout 1800000
```

   If the result is `timeout`, do not resend the prompt. Keep waiting with `herdr agent wait s1-2 --timeout 1800000`, up to 6 waits in total (3 hours per story; the run includes plan, implementation, four review layers and repair loops).

   If a command is rejected, run the group without a subcommand (`herdr agent`, `herdr pane`) to read the installed syntax and adapt.

7. Inspect the result. Read at most 60 lines of the pane, and only grep the spec (keep your own context small; never read the spec body, the diff or the code):

```bash
herdr agent get s1-2
herdr agent read s1-2 --source recent-unwrapped --lines 60
find . -name 'spec-1-2-*.md' -not -path '*/node_modules/*' -exec grep -nE "^status:|^## Auto Run Result|followup_review_recommended" {} +
git status --porcelain
```

   Classify, in this order:
   - Credit exhausted: the pane shows a credit, quota, billing or usage-limit error (e.g. "insufficient credits", "quota exceeded", "usage limit reached", HTTP 402, or a 429 the session did not recover from). Stop the loop, reason `crédit insuffisant`. Leave the pane open.
   - herdr state `blocked` (approval or question dialog): do not answer it. Stop the loop, reason `story bloquée`. Leave the pane open so the user can answer.
   - HALT `done`: success only if the spec has `status: done`, contains `## Auto Run Result`, and the git tree is clean. If the spec flags `followup_review_recommended`, remember the story id for the final report. If one of the three checks fails, stop the loop, reason `échec`.
   - HALT `blocked`: this is a deliberate decision of `bmad-build-auto`. Do not nudge, do not work around it. Stop the loop, reason `story bloquée`, and keep the blocking condition for the report. Leave the pane open.
   - Settled (`idle` or `done` state) with no HALT and no credit error: the run was interrupted. Nudge the same session once with `herdr agent prompt s1-2 "Resume the bmad-build-auto run where it stopped and finish with your explicit HALT." --wait --timeout 1800000`, then classify again. If there is still no HALT, stop the loop, reason `échec`. Leave the pane open.
   - Still `working` after the 6 waits: stop the loop, reason `échec` (timeout). Leave the pane open.

8. On success, do the sprint sync. In `sprint-status.yaml`, set this story's status to `done`, and nothing else on that line (keep comments and order). If the story's epic entry is still `backlog`, set it to `in-progress`; if every story of the epic is now `done`, set the epic to `done`. Never touch retrospective entries. Then commit only that file so the tree is clean for the next story:

```bash
git add <sprint-status path>
git commit -m "chore(sprint): story 1-2 done" -- <sprint-status path>
git status --porcelain
```

   If the file is ignored by git (tree already clean after the edit), skip the commit. If the tree is still dirty after the commit, stop the loop, reason `échec`.

9. Close the pane you created and print one progress line (`✓ {id} ({minutes} min)`):

```bash
herdr pane close <pane_id>
```

   Only close panes created by this run.

10. Rebuild the queue from the files (never from memory) and go back to step 3. When the queue is empty, the run is complete.

11. Send the final report (see Output format), whether the run completed or stopped.

## Output format

```
BMAD build loop : {terminé | arrêté (crédit insuffisant) | arrêté (story bloquée) | arrêté (échec)}
Stories terminées ({done_count}/{total}) : {id}, {id}, ...
Review de suivi recommandée : {id}, {id}, ...
Arrêt sur : {id}, {blocking condition or one-line reason in your own words}, pane {pane_id} laissé ouvert
Arbre git à l'arrêt : {propre | N fichiers non commités}
Restantes ({remaining_count}) : {id}, {id}, ...
Durée totale : {hh:mm}
Pour reprendre : /skill:bmad-build-loop
```

Rules: plain text, in French, no tables. Skip any line that has nothing to report; skip "Arrêt sur", "Arbre git", "Restantes" and "Pour reprendre" when the run completed. Describe errors in your own words, never paste raw terminal output. If the tree is not clean at the stop, say that it must be cleaned before resuming. If there was nothing to do, send the single line `Toutes les stories sont déjà terminées.`

## Failure handling

- Not inside herdr (`HERDR_ENV` is not 1): say so and stop. Never control a herdr session from outside.
- Git tree dirty before the run or after a HALT `done`: stop and list the files. Never stash, reset, or commit anything other than the `sprint-status.yaml` sync.
- The two signals disagree in a way step 1 does not cover: stop and report both values, do not pick one.
- `agent start` fails or pi never becomes ready: read the pane once, retry once in a new pane, then stop and report.
- `agent_prompt_stalled` or `timeout`: the prompt may still have been delivered. Check with `herdr agent get` and `herdr agent read` before sending anything again.
- State stays `unknown`: rely on the HALT text, the spec and git, and tell the user to run `herdr integration install pi` for reliable state detection.
- Spec file not found after a HALT `done`: treat as `échec`, stop and report.
- `sprint-status.yaml` unreadable or in an unexpected format: stop and report, do not guess the queue.
- Credit runs out mid-story: stop immediately, do not start another session, report which story was interrupted and the state of the git tree.
- Any other error: send one short line saying the run stopped and why. Never fail silently, never retry more than twice.
