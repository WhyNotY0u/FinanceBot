# Christmas Wonderland — design review

The user approved this design and publication. Application release `bae4682` was fast-forwarded from `feature/christmas-wonderland` to `main` and published to https://whynoty0u.github.io/FinanceBot/ by workflow 48969136517. Main CI 48969101163 (including Docker and Alembic) and Mini App verification 48969101142 passed. Subsequent documentation commits do not require a new deployment. The isolated local preview below remains available for future visual changes and uses only synthetic data.

## Local interactive preview

From the repository root:

```powershell
npm.cmd --prefix mini-app run build
node scripts/preview_mini_app.mjs
```

Open **http://127.0.0.1:4186/**. `PREVIEW_PORT` can override the port. `?reset=1` resets only this preview's local synthetic journal and appearance settings. Keep the preview local; its server binds only to loopback.

The server serves only `mini-app/dist`. It replaces the Telegram SDK script in the served HTML with a synthetic local CloudStorage adapter. It never reads `.env`, SQLite or private migration files, never contacts Telegram, and uses its own localStorage prefix. The production bundle does not import the preview fixture. A visible preview notice labels the sample amounts.

Test controls exist only in the injected preview script:

```js
window.__wonderlandPreview.setFailure(true)   // Simulate rejected cloud writes.
window.__wonderlandPreview.setDelay(300)     // Delay each write callback.
window.__wonderlandPreview.trigger('deactivated')
window.__wonderlandPreview.trigger('activated')
window.__wonderlandPreview.getLedger()       // Synthetic preview journal only.
```

## Implementation

- Three existing navigation tabs remain. No account is removed or renamed. Three savings cards remain primary; other existing categories can be expanded. History can show savings or all accounts. All original tables remain in the cloud snapshot and full backup.
- The appearance panel switches standard / Christmas Wonderland and persists snow, kitten, animations, sounds, intensity and power-saving settings locally. Sounds default off. Settings do not change financial tables.
- Environment-only AVIF/WebP, 3D category WebP and raster kitten sprites are local. Canvas snow uses bounded particle counts, at most 1.5 device-pixel ratio and a 30fps drawing budget. Parallax responds only to mouse input and schedules one pending frame.
- Aurora, stars, windows, headlights, clouds, garlands, steam and globe snow use independent CSS layers. Decorative layers cannot capture financial pointer input. The kitten alone is an interactive button.
- Document visibility, Telegram `activated` / `deactivated`, reduced motion, disabling animations and power saving cancel animation work. Optional short Web Audio bell tones run locally, only after interaction and confirmed success.
- Successful save reactions are set **after** `await store.save(...)`. Failed writes retain the existing recovery flow and do not create a new visual success event. Income particles, transfer trails, salary confetti, advance gift, target-crossing fireworks and number transitions use actual committed changes.
- Goal scenes use actual balances and stored target amounts. Forecasts require at least 30 observed days and two non-reversed deposit dates, and use up to 90 days of net real contributions. Initial balances, transfers and corrections do not inflate the inferred contribution rate. Without sufficient evidence the UI shows no forecast date. Forecasts are labeled as estimates.
- Core `ledger.ts` and `Store` persistence logic remain unchanged. The Telegram type additionally describes the optional `isActive` lifecycle flag. Existing payout confirmation uses `schedule`, `allocations` and `confirmPayment`; its entire original allocation is preserved and checked before saving.

## Review checks

- Vite / TypeScript build and 23 Vitest checks, including financial and backup regressions, forecasts, appearance budgets and payout allocation.
- Synthetic headless Chrome review at 320, 390, 560, 768 and desktop widths: kitten interaction; goal scene; effects after acknowledgment; rejected save; power-saving and Telegram lifecycle; persisted themes; salary / advance; complete JSON backup; reduced motion.
- Physical iPhone/Android Telegram clients still require user verification after design approval. Headless Chrome does not substitute for that check.

Artwork prompts, processing and the asset inventory: [public/wonderland/ASSETS.md](public/wonderland/ASSETS.md).
