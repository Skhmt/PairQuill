Understood — no code changes. Here is the consolidated report to keep.

---

# PairQuill diagnosis report — Dec 4, 2026 (HEAD `92743ec`, clean tree)

## A. Why earlier tool results came back blank

PowerShell in this sandbox promotes **native stderr** into a terminating `NativeCommandError`. That one event simultaneously: discards the command's **stdout** (blank result), **skips every statement after the `;`**, and marks the call `success: false`.

Reproduced today:

| Probe | Outcome |
|---|---|
| `node -e "process.stdout.write('hi\n'); process.exit(3)" 2>&1 \| …; Write-Output doneC` | `gotC: hi`, `doneC` — stdout-only programs are fine |
| `node -e "console.error('boom')" 2>&1 \| …; Write-Output doneA` | blank, `doneA` never ran |
| same with `2>$null` | **still fails** |
| same with `$ErrorMode='Continue'` or `$o = node … 2>&1` | **still fails** |
| `cmd /c "node -e \"console.error('boom')\" 2>&1" \| …; Write-Output done3` | **works** (`done3` printed) |

**Rule: any program that touches stderr returns blank.** (Note `cmd`'s PATH lacks node/npm — resolve the absolute path first with `Get-Command`.)

Working recipe:

```powershell
cd 'C:\Users\Mike\Desktop\PairQuill'; $node = (Get-Command node).Source
cmd /c "`"$node`" scripts/verify-chapters.mjs 2>&1" | Select-Object -Last 40
```
(`$npm = (Get-Command npm.cmd).Source` for npm-based commands.)

Blanks that were **not** tool failures:
- `npm test` — no `test` script exists; `package.json` scripts are only `dev`, `build`, `preview`, `check`.
- `Select-String` for `fullStoryDisplayText`, `saveSettings`, `loadSettings`, `localStorage` — zero matches is a legitimate blank; those identifiers do not exist.
- `Get-ChildItem 'src\components\*' | Select-String …` — Select-String errors on directory paths → stderr → blank.
- `verify-steps.log` — exists at repo root (6,310 bytes, gitignored at `.gitignore:29`), written by `scripts/verify-ui.mjs`.

## B. Verified project state

| Check | Command | Result |
|---|---|---|
| Tree | `git status --short` | clean; HEAD `92743ec 2026-12-01 PWA support` |
| Build | `npm run build` | OK — `dist/index.html` 1,396.76 kB (gzip 871.47 kB), single-file + PWA assets |
| Types | `npm run check` | `svelte-check found 0 errors and 0 warnings` |
| Mobile | `node scripts/mobile-audit.mjs` | **ALL MOBILE CHECKS PASSED** (11/11) |
| Chapters | `node scripts/verify-chapters.mjs` | **32/33 passed** |
| UI | `node scripts/verify-ui.mjs` | **81/85 passed** |

## C. Real issue #1 — PWA commit broke the `file://` verification harness

Commit `92743ec "PWA support"` changed `vite.config.ts`:

```diff
-  plugins: [svelte(), viteSingleFile(), tailwindcss()],
+  plugins: [svelte(), viteSingleFile(), tailwindcss(), VitePWA()],
```

VitePWA injects `dist/registerSW.js` into the built HTML (1 `registerSW` match in `dist/index.html`):

```js
if('serviceWorker' in navigator) {window.addEventListener('load', () => {navigator.serviceWorker.register('./sw.js', { scope: './' })})}
```

Both harnesses load `dist/index.html` over `file:///…`, where origin is `null`, so registration throws an **uncaught** page error; both harnesses assert zero page errors (`scripts/verify-chapters.mjs:477`, `scripts/verify-ui.mjs:762`) and exit 1:

```
FAIL  No uncaught pageerrors — Failed to register a ServiceWorker: The URL protocol of the current origin ('null') is not supported.
```

It fires once per page load (3× in verify-chapters due to reloads). Every functional check still passes, so this is a harness/distribution conflict, not broken app logic — and PWA/offline caching can never engage in the app's primary distribution (a single HTML file opened locally).

## D. Real issue #2 — stale `T11` mobile-dropdown assertion

`T11 server modal: list opened ? does not cover the refresh button` fails because the harness still expects a dropdown at phone width. The app now gates it at `src/components/ServerModal.svelte:445`:

```svelte
{#if modelOpen && models.length > 0 && !isMobileSheet}
```

and `fitDropdown()` (`:106-111`) returns early when `window.innerWidth < 768` after setting `isMobileSheet = true`. The test switches to `390×844` to force the "down" direction (`verify-ui.mjs:742`), so the list never renders → `listOpen11()` counts 0 `<li>` → FAIL, and `dirOf11()` returns `'?'` since neither `bottom-full` nor `top-full` is present. The desktop (`up`) check passes.

The other two verify-ui failures are **intentional and already documented** as "KNOWN-DRIFT (pre-existing, tracked separately)" — the reply-length and content-rating sliders moved into the hamburger menu (comments at `verify-ui.mjs:208-211` and `:424-426`).

## E. Corrections to the pre-repair audit (those claims were produced while tools were blank)

| Claim | Verified reality |
|---|---|
| "settings not persisted / no `loadSettings`" | Settings persist in IndexedDB store `settings` under key `app`: loaded at boot via `idbGetAll<AppSettings>('settings')` (`src/App.svelte:212`) and saved with `idbPut('settings', snapshot, SETTINGS_KEY)` (`src/App.svelte:350`), debounced. No `localStorage` by design. |
| "full-story view is read-only (`opsDisabled`)" | Story mode is editable and Continue is enabled — passing tests `6. Full-story view: editable textareas, Continue enabled … tas=3` and `6. Full-story view: Continue streams into focused chapter`. |
| "`fullStoryDisplayText` is dead code" | Identifier does not exist in the repo. |
| "`tests/` missing, no test setup" | `tests/` is empty by design; verification is the three E2E scripts documented at `README.md:40-44` (require `npm run build` first, drive Microsoft Edge via `playwright-core`, channel `msedge`). |

## F. Open items if you revisit later

Four candidate fixes for the ServiceWorker failure: `VitePWA({ injectRegister: 'disabled' })`; filter that message in the harness `page.on('pageerror')` handler; serve `dist` over `vite preview` instead of `file://`; or leave it failing as a visible signal. Plus updating the `T11` phone-width assertion to expect no desktop dropdown. No files were modified.