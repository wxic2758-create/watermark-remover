# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-12 · Keep GitHub main and Shipsite aligned with the verified WatermarkRemoverNow release. Every new change starts from the latest main containing production-wmrn-2b45f40d886b (a38a4f8) or a verified successor. — why: The owner asked to prevent older versions overwriting the live site.

## Never do
- 2026-12-12 · Never republish the first launch snapshot, retry a job based on it, or overwrite main with a saved tree. Check the current site and GitHub before a release. If they diverge, stop and reconcile the sources. — why: Production moved forward separately from the original launch.

## Product decisions
- 2026-12-12 · Preserve the free local editor, batch review and ZIP export, repair lab, spot challenge, private sharing, search guides, canonical domain and contact handler. — why: The verified release supersedes the original single-photo launch scope below.
- 2026-12-07 · Maker chose build_backend: Keep WORKER_REQUIRED and static serving. Replace the starter-only Worker with explicit API dispatch and implement the live POST /api/_site/contact contract: bou — why: The actual deploy gate is missing Worker routing: the starter Worker serves pages only although runtimeCapabilityTruth.backendMode is WORKER_REQUIRED. The approved plan already specifies a working D1 contact API, and owner-accounts.md §25–2 (from run_47fc0b46-5a1)
- 2026-12-07 · The first release offers anonymous, on-device single-photo repair and a working contact form; Google sign-in, checkout and paid batch ZIP export wait for the separate paid-release change. — why: The free-first owner policy and the launch note in the done criteria defer paid acceptance, but the contact form still needs a real Worker and inbox. (from run_47fc0b46-5a1)

## Open issues
_(none yet)_

## Lessons
- 2026-12-12 · Use the GitHub import connected to wxic2758-create/watermark-remover main. Verify the exported source against the current Git tree with the check in ops/README.md. — why: Historical build records and older ZIP imports can refer to a different commit.
