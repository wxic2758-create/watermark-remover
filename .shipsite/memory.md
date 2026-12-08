# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-07 · Maker chose build_backend: Keep WORKER_REQUIRED and static serving. Replace the starter-only Worker with explicit API dispatch and implement the live POST /api/_site/contact contract: bou — why: The actual deploy gate is missing Worker routing: the starter Worker serves pages only although runtimeCapabilityTruth.backendMode is WORKER_REQUIRED. The approved plan already specifies a working D1 contact API, and owner-accounts.md §25–2 (from run_47fc0b46-5a1)
- 2026-12-07 · The first release offers anonymous, on-device single-photo repair and a working contact form; Google sign-in, checkout and paid batch ZIP export wait for the separate paid-release change. — why: The free-first owner policy and the launch note in the done criteria defer paid acceptance, but the contact form still needs a real Worker and inbox. (from run_47fc0b46-5a1)

## Open issues
_(none yet)_

## Lessons
_(none yet)_
