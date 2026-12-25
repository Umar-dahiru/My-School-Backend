# NEXTECH SMS: project rules

## Stage
- Development only. No school uses the system yet. All data in the current database is test data.
- Do not create separate production/dev databases, Workers or paid services. When I get my first real school, we will plan a separate production environment then. Remind me of this at that time.

## Branches and hosting
- main is for production. It stays untouched and has no hosting until launch.
- The dev branch is where all work is pushed. Render (frontend) and the existing Cloudflare Worker (backend) host the dev branch for testing.
- Merge feature branches into dev first, then delete the feature branch and any preview site.
- Never delete a branch before it is merged.

## Storage
- Photos and profile pictures use Cloudflare KV for now, because I have no card for R2 yet.
- All storage goes through one storage adapter file. The rest of the app never calls KV directly.
- No automatic KV to R2 switch. When I get R2, we plan a one-time migration.
- Photos are private: served only through the Worker, with a staff login or a valid QR token. No public URLs.

## Architecture
- Stay on Cloudflare Workers. Workers return small JSON or file responses. No PDF or QR image generation on the Worker.
- Heavy work (resize, compress, QR drawing, PDF building) happens in the browser. Compress photos once in the browser. Never recompress on the server.

## Product
- Tier 3 is being opened for development. Features: student passport photos, QR verification on result sheets, profile pictures for staff, admin and parents.
- Result sheets use a library of finished templates. Each school section picks one; schools cannot rearrange templates. Color and font customization is postponed. The supplied sample sheets are examples, and the library must support adding many templates. All templates share the same building blocks (header, student details, photo, subject table, summaries, attendance, grade key, comments, QR).
- Keep existing report settings for headings, motto, dates, fees, principal details, signatures and notices. Report templates are fixed layouts; do not expose section visibility controls or add school-level fixed-design settings. Do not expose custom trait or rating-scale editors; existing development ratings and snapshots must be preserved.

- Report templates consume the existing `buildClassReport()` and `reportCardData()` output; do not add a second scoring, grading, ranking or averaging engine. Do not add database fields solely to imitate sample sheets. Missing table values render as a dash and empty header lines are hidden. Cumulative term tables are postponed.
- Phase 0 fixed-layout rule: all four sample templates always render their authored sections, including attendance, performance summary, grade key, both development-domain tables, school summary, comments, signatures and footer. Legacy `report_level_layouts.sections` and `report_card_settings.settings.show` values remain stored for compatibility/history but must not control fixed-template visibility. Do not delete or migrate those saved flags or database columns.
- Only student-photo and verification-QR visibility remain configurable. The school logo is shown whenever one exists; legacy `showLogo` remains stored but is ignored by the report generator. Backend report data remains template-neutral; the browser resolves each student's section template from the current `report_card_settings.settings.designByLevel` value. Historical report-period snapshots must not override the current per-section template selection for preview or PDF downloads.
- Current work sequence: complete Phase 0 and stop for owner feedback. Do not begin Phase 1 / Step 7 or later phases until explicitly instructed.
- The frontend CI workflow must run on pushes and pull requests targeting `dev` as well as the existing protected branches.

- Development assessments use the fixed 14-trait master catalog and each report template's declared trait mapping. Existing rating values, legacy keys and historical settings snapshots are preserved; non-master traits are hidden, not deleted. The existing rating scale remains authoritative.
- Grading bands may carry an optional hex colour in the existing JSONB config; missing colours receive best-to-worst defaults. Report totals and class averages are calculated only inside `buildClassReport()`.

- Legacy development trait keys `obedience`, `attentiveness`, `perseverance`, `leadership`, `handwork`, `verbal_expression`, and `coordination` remain hidden and preserved. Do not map or migrate them.
- Grading settings remain unchanged in tier classification for now. Before launch, remind the owner to decide whether grading settings should be Tier 3.
- The Coming King's Academy and Citadel Demo Academy result sheets are sample templates. Both must use shared PDF building blocks and equal-height behaviour/skills tables; the template library must remain easy to extend.

## How to work
- Explain each step briefly before writing code. Keep code minimal, plain syntax, no new dependencies without asking me.
- Ask me before billing changes or deleting things I might still need.
- End every reply with 3 lines: what changed, what is risky, what needs my decision.

- The agent-designed Step 6 report samples are named Classic Green (`classic-green-sample`) and Classic Blue (`classic-blue-sample`). Their template palettes are fixed by the design definition and must not be overwritten by generic report appearance settings.
- Fake School PDF fixtures must derive each summary total, maximum possible score and average from the exact subject rows rendered in that PDF. Keep two-CA and three-CA fixtures independently calculated.

- Step 6 frontend report template library has four sample IDs: `classic-green-sample`, `classic-blue-sample`, `coming-kings-original-sample`, and `citadel-original-sample`. Keep backend report data template-neutral and preserve the shared report data contract; no new database fields for these designs.

## Result sheet layout upgrade
- Frontend report templates now select layout variants while the shared browser PDF renderer owns presentation. Keep backend report data template-neutral.
- Principal name and signature are existing per-section report settings; preserve the existing `reportSettings.levels[section]` response contract. Do not add database fields for template presentation.
- Result sheets must not expose cumulative averages or introduce additional scoring, grading, ranking, or averaging calculations. QR verification remains gated by the existing Tier 3 setting.
- No backend PDF/QR generation, new Workers, databases, dependencies, or Step 7 work.

## Launch checklist (deferred security work)
- Account-based automatic lockout after repeated wrong passwords is deferred and must not be implemented until explicitly approved. At launch, evaluate an in-memory account-aware rate limiter and lockout policy; do not add persistent lockout tables without approval.
- The existing in-memory five-attempts-per-minute per-IP login rate limit remains active. It is not an account lockout.
