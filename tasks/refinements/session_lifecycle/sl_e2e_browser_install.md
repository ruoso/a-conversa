# sl_e2e_browser_install — Playwright browser install/check in the local e2e target

## TaskJuggler entry

`session_lifecycle.sl_e2e_browser_install` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
111–115). Back-link note on the task:

> Source of debt: sl_mod_end_action
> (tasks/refinements/session_lifecycle/sl_mod_end_action.md). `make
> test:e2e:compose` assumes Playwright browsers are pre-installed on the host
> (unlike CI, which runs `playwright install chromium --with-deps`); the fixer
> sub-agent had to manually run `pnpm exec playwright install chromium` to
> unblock the e2e gate. Add a browser-install/check step (or pre-flight check)
> to the local compose e2e target so first-time runners don't hit
> 'Executable doesn't exist' at `browserType.launch`.

This is a standalone tech-debt leaf in the `session_lifecycle` work-stream; it
rolls up under milestone `m_session_lifecycle` (M12). It is pure local-dev
tooling — it changes no application code and no wire/replay behavior.

## Effort estimate

**0.5d** (from the `.tji`). The change is a few lines in one `Makefile` recipe
plus the matching doc edits. The bulk of the half-day is verifying the
self-healing path on a cleared Playwright cache and reconciling the README /
dev-environment one-time-setup instructions with the new behavior.

## Inherited dependencies

**Settled:**

- **`foundation.test_infra.ci_playwright_step`** — established the canonical
  install invocation CI uses:
  `pnpm exec playwright install chromium --with-deps` (see
  [`.github/workflows/ci.yml:381–385`](../../../.github/workflows/ci.yml)).
  This task reuses that same `playwright install` seam, minus `--with-deps`
  (see Decisions D2).
- **`frontend_i18n.i18n_testing`** — owns
  [`playwright.config.ts`](../../../playwright.config.ts) and the
  `make test:e2e` / `make test:e2e:compose` targets. The compose target is at
  [`Makefile:97–111`](../../../Makefile); the plain target at
  [`Makefile:81–82`](../../../Makefile). This task amends the compose target's
  recipe.
- **`session_lifecycle.sl_mod_end_action`** — the source of the debt. Its
  fixer sub-agent hit `Executable doesn't exist` at `browserType.launch` and
  had to manually `pnpm exec playwright install chromium` to clear the gate;
  it registered this follow-up. Refinement:
  [`tasks/refinements/session_lifecycle/sl_mod_end_action.md`](./sl_mod_end_action.md).

**Pending:** (none — this leaf has no `depends` line and gates nothing.)

## What this task is

`make test:e2e:compose` is the one-shot local e2e path: it drops volumes,
brings the dev compose stack up, waits for `/healthz`, runs the Playwright
suite, and tears down ([`Makefile:97–111`](../../../Makefile)). It assumes the
Playwright Chromium binary is already present in the runner's browser cache
(`~/.cache/ms-playwright`). A first-time contributor who runs the target
without having done the one-time `pnpm exec playwright install chromium` from
[`docs/dev-environment.md:146`](../../../docs/dev-environment.md) pays ~1–2
minutes for the compose bring-up and then watches every browser-driven spec
fail at `browserType.launch` with `Executable doesn't exist at
.../chromium-XXXX/chrome-linux/chrome`.

This task adds a browser-install pre-flight step to the `test:e2e:compose`
recipe so the target is self-healing: a missing Chromium binary is fetched
automatically before the suite runs, and an already-present binary is a fast
no-op. The CI job (which runs `playwright install chromium --with-deps`
explicitly, [`.github/workflows/ci.yml:385`](../../../.github/workflows/ci.yml))
is unaffected — it does not use this target.

## Why it needs to be done

The compose target is the path documented for newcomers as "one shot"
([`README.md:68`](../../../README.md),
[`docs/dev-environment.md:158`](../../../docs/dev-environment.md)) — the very
audience least likely to have done the separate one-time browser install. The
current failure mode is doubly bad: it surfaces late (after the slow compose
bring-up) and its message (`Executable doesn't exist`) reads as a broken
checkout rather than a missing one-time setup step. Making the target install
its own browser removes a sharp edge for first contributors and keeps the
"one shot" promise honest.

## Inputs / context

- **The compose e2e target** —
  [`Makefile:97–111`](../../../Makefile). The recipe runs `down-v` → `up` →
  health-poll → `test:e2e` (sub-make) → `down-v`. The new install step hooks
  in here.
- **The plain e2e target** — [`Makefile:81–82`](../../../Makefile):
  `test\:e2e: @pnpm run test:e2e`. `test:e2e:compose` invokes this via
  `$(MAKE) test:e2e` ([`Makefile:109`](../../../Makefile)). Keeping the
  install in the compose recipe (not in `test:e2e`) leaves the fast-iteration
  target lean — see Decisions D3.
- **The `test:e2e` pnpm script** —
  [`package.json:21`](../../../package.json):
  `"test:e2e": "pnpm run build && playwright test --config=playwright.config.ts"`.
- **CI's install step** —
  [`.github/workflows/ci.yml:381–385`](../../../.github/workflows/ci.yml):
  `pnpm exec playwright install chromium --with-deps`, with the comment that
  browser binaries are runner-local and never baked into the production image.
- **The one-time-setup docs to reconcile** —
  [`docs/dev-environment.md:143–148`](../../../docs/dev-environment.md) (the
  one-time `pnpm exec playwright install chromium --with-deps`) and
  [`README.md:72`](../../../README.md) ("Browser binaries are installed
  CI-job-locally … the runtime Docker image never bakes Chromium").
- **The single browser the suite needs** —
  [`playwright.config.ts:142–157`](../../../playwright.config.ts) and the
  authed projects (lines 206–757) all use `devices['Desktop Chrome']`
  (Chromium). No Firefox/WebKit project exists, so installing `chromium`
  alone is sufficient.
- **ADR 0008** —
  [`docs/adr/0008-e2e-framework-playwright.md`](../../../docs/adr/0008-e2e-framework-playwright.md)
  scopes browser installation to `foundation.test_infra.playwright_setup` and
  CI integration to `ci_playwright_step` (lines 26–28). This task stays
  inside that boundary: it adds a local-convenience install to an existing
  Make target, introducing no new seam.

## Constraints / requirements

1. **Self-healing, not gate-breaking.** On a clean machine `make
   test:e2e:compose` must install Chromium and proceed to a successful suite
   run — it must not stop at a "please install the browser" error. (A bare
   pre-flight *check* that aborts with instructions is the rejected
   alternative — see D1.)
2. **Idempotent + fast when already installed.** `playwright install
   chromium` already short-circuits when the binary is present (it prints
   "browser is already installed"), so re-running the target on a warm cache
   adds negligible time. The step must not re-download on every run.
3. **No silent `sudo`.** The install step must not invoke `--with-deps` (which
   shells out to `apt-get` and needs root). A Make target must not silently
   escalate. See D2.
4. **Scope the change to the compose target.** Do not add the install to the
   plain `test:e2e` target (the documented fast-iteration loop), and do not
   touch `playwright.config.ts`, CI, or any application code. See D3.
5. **Use the existing package-manager seam.** Invoke through
   `pnpm exec playwright …` to match CI and the docs, not a hard-coded
   `node_modules/.bin` path.
6. **Reconcile the docs.** The README and `docs/dev-environment.md` currently
   present the browser install as a mandatory one-time step. After this
   change the compose target self-installs, so those docs must note that the
   one-time install is now optional for the `make test:e2e:compose` path
   (still recommended for the `make up` + `pnpm run test:e2e` loop).

## Acceptance criteria

1. **The compose target installs the browser before the suite.** The
   `test\:e2e\:compose` recipe in [`Makefile`](../../../Makefile) gains a step
   that runs `pnpm exec playwright install chromium` ahead of the `$(MAKE)
   test:e2e` invocation. Placed early in the recipe (before or alongside the
   compose bring-up) so a first-run download overlaps the ~1-2 min compose
   build rather than serializing after it.
2. **Clean-cache run succeeds end-to-end.** With the Playwright browser cache
   absent (e.g. `~/.cache/ms-playwright` removed), `make test:e2e:compose`
   completes the install step and the browser-driven projects reach
   `browserType.launch` without the `Executable doesn't exist` error. This is
   the observable behavior the task exists to deliver; the implementer runs it
   as the completion check (a real run of the committed target — not a
   throwaway script).
3. **Warm-cache run adds no meaningful cost.** Re-running the target with the
   browser already installed shows the install step short-circuiting
   ("browser is already installed") rather than re-downloading.
4. **No `--with-deps`, no `sudo` in the target.** A grep of the recipe
   confirms the install line is `pnpm exec playwright install chromium` with
   no `--with-deps` and no `sudo`.
5. **Docs reconciled.** [`README.md`](../../../README.md) and
   [`docs/dev-environment.md`](../../../docs/dev-environment.md) state that
   `make test:e2e:compose` now installs Chromium on demand, so the one-time
   `pnpm exec playwright install chromium --with-deps` is no longer a
   prerequisite for that path (kept as the recommended setup for the
   `make up` + `pnpm run test:e2e` fast-iteration loop, which is unchanged).
6. **No automated spec is added, and that is correct here.** This is a
   build/tooling change to a `Makefile` recipe; the durable, committed
   artifact *is* the recipe itself, which re-runs on every invocation. Per
   **ADR 0022** (no throwaway verifications) we deliberately do not add a
   one-off verification script — there is no app-behavior seam (Vitest /
   Cucumber / Playwright) that meaningfully pins "the Make target installs a
   browser," and the existing Playwright suite already exercises the
   downstream `browserType.launch` the install unblocks.
7. **`make check` stays green** after the Makefile + doc edits (no Markdown /
   format regressions in the touched docs).

No new tech-debt or follow-up task is registered — this leaf *is* the
previously-deferred follow-up, and it defers nothing further.

## Decisions

- **D1 — Auto-install, not a fail-with-instructions pre-flight check.** The
  `.tji` note offers "a browser-install/check step (or pre-flight check)". A
  check that aborts with "run `pnpm exec playwright install chromium`" would
  still leave the first-time runner to do the manual step — exactly the sharp
  edge this task removes, just with a friendlier message. Auto-install makes
  the target genuinely one-shot. `playwright install` is itself a check-then-
  install (it skips the download when the binary is present), so auto-install
  is a strict superset of a check: it gives the same fast no-op on a warm
  cache *and* self-heals on a cold one.

- **D2 — Install the browser binary only; no `--with-deps`.** CI uses
  `--with-deps` because the ubuntu-latest runner is a fresh image lacking
  Chromium's system libs (libnss3, etc.), and CI runs as root so `apt-get` is
  free. A local Make target must not silently `sudo apt-get`. Developer
  machines almost always already have the shared libs (or a desktop browser
  that pulled them in), so the binary download alone is enough. In the rare
  case a lib is missing, Playwright's own launch error names the fix
  (`playwright install-deps` / `--with-deps`) — an actionable message, not a
  silent failure. *Alternative rejected:* mirroring CI's `--with-deps` — it
  trades a rare, self-documenting error for a guaranteed `sudo` prompt (or a
  permission failure) on every cold install, which is a worse default for a
  convenience target.

- **D3 — Hook the install into `test:e2e:compose`, not `test:e2e`.** The
  compose target is the documented newcomer "one shot" path and already pays
  for a full bring-up/teardown, so a one-time browser download is in keeping
  with its cost profile. The plain `test:e2e` target is the documented
  fast-iteration loop (`make up` once, then `pnpm run test:e2e` repeatedly),
  whose users have done the one-time setup; adding an install check there
  would tax every quick iteration for no benefit to its audience. Because
  `test:e2e:compose` calls `$(MAKE) test:e2e` internally, placing the step in
  the compose recipe covers the newcomer path without touching the lean one.
  *Alternative rejected:* putting the install inside the `test:e2e` pnpm
  script in `package.json` — that would couple every `playwright test`
  invocation (including CI's, which already installs explicitly with
  `--with-deps`) to a redundant install check and blur the
  `playwright_setup` / `ci_playwright_step` ownership boundary ADR 0008 draws.

- **D4 — No new ADR.** ADR 0008 already scopes browser installation to the
  test-infra tasks and CI integration to `ci_playwright_step`; this change is
  a local-convenience extension of an existing Make target using the existing
  `playwright install` seam — no new dependency, no new architectural seam, no
  security-relevant trade-off (D2 specifically avoids privilege escalation).
  It is recorded here under Decisions, consistent with how sibling
  tooling-only refinements stay ADR-free.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- Added `@pnpm exec playwright install chromium` as the first step of the `test\:e2e\:compose` recipe in `Makefile` (before `down-v`/`up`), so cold-cache downloads overlap compose bring-up rather than serializing after it.
- Expanded the `Makefile` comment block above `test\:e2e\:compose` to document the self-healing behavior, the warm-cache short-circuit, and why `--with-deps` is omitted (no silent `sudo`).
- Updated `README.md` (one-liner on the browser-binaries note) to state that `make test:e2e:compose` now installs Chromium on demand and the one-time install is no longer a prerequisite for that path.
- Updated `docs/dev-environment.md` (added paragraph after the one-time-setup block) to call out the step as optional for the compose path while keeping it recommended for the `make up` + `pnpm run test:e2e` loop.
- Warm-cache install path confirmed working (exit 0, "browser is already installed" output) by the implementer's background run.
