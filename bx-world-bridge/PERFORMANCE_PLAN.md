# 5.1.0 alpha1 — quality-first validation

- Preserve 5.0.3 branch and release. This alpha defaults to original quality; no claim of FPS improvements from ZIP repacking.
- Compare source, native PS4, Realms export (if available), and BX copies using the same game version, location and settings. Record chest interaction latency, frame pacing, load times and crashes.
- Only explicit simulation profile changes serverChunkTickRange; no automatic actor/chunk deletion, pack removal, texture downscaling or version rewriting in preservation mode.
- LevelDB: evaluate a pinned Bedrock-compatible implementation on synthetic and donated fixtures. Reconcile CURRENT, MANIFEST, WAL, live records and compression formats; compare full logical key/value digests before and after. Never compact a live save. No compaction enabled in alpha1.
- Native: UI reads RAM snapshot without waiting for the persistence mutex. Add native tool menu, checked free-space query, safe job queue, new high-resolution art and optional splash after physical import regression tests.
- CI host simulations and package validation are not physical console tests.

## Alpha 2
Bounded exact logical comparison of recognized live keys and values is added to reject incorrect compaction candidates. Actual compaction is not enabled. Region analysis reads active source; asset budgets do not imply measured runtime usage. Native backup is serialized with HTTP operations, icon generated at build time, title transition uses existing frames. Physical validation required.
