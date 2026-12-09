# BX Performance Research — Alpha 5

## Product goals

1. Benchmark: collect repeatable world-archive structure metrics; browser analysis duration is not game FPS.
2. Graphics: conservative, reversible resource-pack/world-copy optimizations only; preserve original world, packs, resolution and database by default.
3. Frame research: investigate frame interpolation separately from simulation performance. Generated frames do not increase game simulation rate and can add input latency.
4. System diagnostics: expose only metrics actually returned by the receiver. Do not infer free RAM, temperature, clock rates or GPU utilization when the platform API does not provide them.

## VCFG research gate

Treat VCFG as an external research project, not a dependency. Before integration, verify current upstream code, license, target firmware, supported title IDs, game version, hardware model, stability, latency, frame pacing, failure recovery and uninstall path. Do not redistribute upstream code/assets without license review. No claim of Minecraft compatibility is made until physical tests reproduce it.

## Benchmark protocol

For each Fat, Slim and Pro unit, record exact firmware, Minecraft title/version, world hash, render distance, simulation distance, resource packs, display mode, save size and storage device. Repeat the same route and actions at least five times after a cold launch and a warm launch. Record frame pacing/FPS with an independent trusted capture method, chest-open response time, chunk load time, crashes and save integrity. Compare medians and worst-case results. Keep the original world untouched and use a separate copy for every optimization.

## System limits

The web receiver currently reports firmware and a Pro-vs-standard hardware class. It does not expose reliable live game FPS, free RAM, CPU/GPU clocks, utilization or temperature. Never advertise a system boost, memory increase, overclock, or process-priority change. A receiver-side world-file benchmark measures archive analysis, not console game performance.

## Release gate

CI success is necessary but not sufficient. No optimization profile becomes default until tests confirm file integrity and physical tests show a repeatable improvement without loss of quality, increased input latency, overheating, crashes or save corruption on all three chassis classes.
