# Dependency security assessment

Version 1.2.0 retains the verified dependency lock and release bundle. No forced dependency upgrades were performed.

The publication audit returned 17 development dependency findings: 1 critical, 3 high, 13 moderate. The production-only audit returned zero findings. These are separate scopes: zero runtime findings does not establish that every development operation is safe.

- Critical: cross-spawn, Windows command/argument injection through the development toolchain.
- High: brace-expansion (resource exhaustion), fast-uri (URI parsing/host confusion), js-yaml (resource exhaustion).
- Moderate: minimatch, moment and dependent ESLint/TypeScript/Obsidian development packages.

The affected paths belong to linting, schema validation, development types and their transitive dependencies. cross-spawn, fast-uri and js-yaml are not bundled runtime dependencies. Runtime YAML parsing uses yaml, a separate package. Obsidian itself remains an external host dependency.

Some audit fixes require updating eslint-plugin-obsidianmd across its 0.x compatibility boundary; other fixes may fit existing ranges. They remain unresolved to preserve the already verified 1.2.0 artifacts. Evaluate a targeted toolchain update separately, with full regression checks, before treating development dependencies as clean.

Run npm audit and npm audit --omit=dev to obtain current registry results. Counts can change as advisories change. Avoid processing untrusted source trees or command arguments through the affected developer tools. Do not place private keys, plugin data.json, vault contents or authentication files in an issue or pull request.
