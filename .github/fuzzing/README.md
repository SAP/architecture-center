# Security fuzzing

This suite generates bounded inputs for security boundaries maintained by SAP
Architecture Center. It combines property-based tests with fixed regression
examples, real SVG assembly, and command-line artifact/front matter checks.
It supports the executable-code testing practice in NIST SSDF PW.8 and tests
controls relevant to CWE-79 (injection), CWE-22 (path traversal), and CWE-94
(code injection). It does not establish standards certification.

## Plan and design review

| Step | Challenge | Final decision |
| --- | --- | --- |
| Select targets | A static site still processes contributed metadata and deployment files. | Test our XML metadata escaping, YAML-only parser, document-id filename resolution, and artifact trust checks. |
| Define properties | A test that copies an implementation can reproduce its bug. | Use an independent XML DOM, independently computed SHA-256 values, exact body preservation, and positive/negative CLI results. |
| Generate inputs | Unbounded recursive data or subprocesses can exhaust CI resources. | Bound strings, nesting, asset counts, case counts, process time, and V8 heap. Scale filesystem and CLI cases separately. |
| Contain execution | Killing the parent can leave workers alive; inherited environment can expose credentials or alter modules. | Separate POSIX process groups, SIGKILL on deadlines, explicit worker environment, and temporary fixtures. |
| Challenge the tests | Passing tests do not prove that a security regression would be caught. | Run real properties against six deliberately broken temporary copies of production code and bind failures to the intended assertions. |
| Integrate CI | Untrusted PR code must run without deployment authority or dependency install scripts. | Use ordinary pull_request, contents: read, pinned actions, persist-credentials: false, npm ci --ignore-scripts, and no shared dependency cache. |
| Verify rollout | Scorecard detects source evidence, not test quality or runtime success. | Keep actual fast-check imports and CI execution; verify the public result after merging into dev. |

## Scope and security properties

- **SVG metadata:** XML 1.0 text and attributes round-trip without creating
  elements or attributes. The complete watermarked SVG keeps its original
  diagram, layout, and literal metadata, including JavaScript replacement
  tokens. Thumbnail paths remain inside one directory on POSIX and Windows.
- **Front matter:** Generated literal mappings retain their data and Markdown
  body, including BOM, LF/CRLF, and buffer inputs. Executable headers, unsafe
  tags, malformed structures, and non-mapping metadata are rejected. The real
  front matter validator accepts safe data and rejects executable metadata.
- **Deployment artifacts:** Generated static sites create and verify canonical
  manifests. Wrong manifest digests, invalid schemas, traversal paths, changed
  bytes, extra/missing entries, symlinks, and Pages server-side content fail
  verification. The real CLI creates, verifies, validates references, and
  rejects tampered artifacts.
- **Document ids:** Any id the drawio metadata parser accepts becomes a public
  download/thumbnail filename, so every accepted id stays a single, filename-safe
  path segment on POSIX and Windows. Quoted, escaped, octal, and boolean/null
  forms never widen the allowlist, and the readme resolver reads ids only from
  real files inside `docs/ref-arch`, refusing symlinked ancestors and readmes.
  Positive properties preserve exact ids through supported YAML headers, the
  actual Docusaurus parser hook, and filesystem asset resolution.

The SVG tests cover metadata insertion into a trusted exported SVG. They do
not sanitize arbitrary SVG documents, QR markup, or logos. XML-valid code
points are generated intentionally; XML attribute whitespace normalization
is accounted for by the DOM oracle. These bounded tests are not exhaustive
proofs against denial of service or a security sandbox.

## Run and reproduce

After installing the locked dependencies:

```sh
npm ci --ignore-scripts
npm run test:fuzz
npm run test:fuzz:integration
```

Run one target or reproduce a recorded seed:

```sh
FUZZ_SEED=20261202 FUZZ_NUM_RUNS=500 npm run test:fuzz -- svg
FUZZ_SEED=20261202 FUZZ_NUM_RUNS=500 npm run test:fuzz -- yaml
FUZZ_SEED=20261202 FUZZ_NUM_RUNS=500 npm run test:fuzz -- artifact
FUZZ_SEED=20261202 FUZZ_NUM_RUNS=500 npm run test:fuzz -- drawio-id
```

Retain the commit, fast-check lockfile version, seed, and case budget when
reproducing. Fast-check prints a shrunk counterexample and replay path on
failure. Re-running the same target with the original seed and budget
reproduces the generation sequence. Save confirmed failures as fixed
regression examples before changing production code.

The default seed is 20261202 and the default budget is 300 runs per in-memory
property. FUZZ_SEED must be a signed 32-bit integer; FUZZ_NUM_RUNS must be
between 1 and 10000. Filesystem properties run ceil(budget / 10) cases; CLI
properties run ceil(budget / 50), with at least one case each. Zero and
malformed budgets fail before starting targets.
Fixed regression examples count toward the fast-check case budget. The
small integration run checks wiring; the larger fuzz run exercises generated
inputs. Mutation controls use enough cases to include every required example.
The replay integration check removes the first SVG property's fixed examples
in a temporary copy and compares seed, shrink path, and generated
counterexample across two runs.

Each target runs sequentially with a 256 MiB V8 heap ceiling and a 60-second
deadline, extended to 180 seconds for budgets above 1000. This heap ceiling
does not cap total RSS or native allocations. CLI fixture children have a
128 MiB V8 heap ceiling, a 5-second deadline, and bounded captured output.
Generated strings, nesting, arrays, and file sizes are bounded separately.
POSIX deadlines terminate the entire process group; the group containment
test runs on the Linux CI runners and macOS. Windows path semantics are
tested as data, while Windows process-group containment is not claimed.
The CLI also cleans its groups on SIGINT, SIGTERM, and process exit. The
integration driver collects bounded output asynchronously, requests graceful
cancellation on time/output limits, and escalates after one second if needed.
RUNNER_TRACKING_ID is retained as non-secret cleanup metadata through all
worker environments so GitHub can identify forcibly terminated job processes.

## CI and maintenance

Security Fuzzing runs on PRs and pushes into dev/main and by manual dispatch.
It tests Node 22 and 24. PR/push runs use 500 cases per in-memory property
and the fixed seed. A daily schedule uses 3000 cases and the UTC date as its
seed to explore additional inputs while remaining reproducible.

The integration suite runs all real targets at a small budget, rejects
invalid runner settings, verifies environment filtering and deadline cleanup,
and checks that six copied regressions fail the intended security assertions:
missing XML escaping, SVG replacement-token interpretation, an unsafe YAML
schema, bypassing the trusted manifest digest, and a widened document-id
filename allowlist, and dropping valid document ids. Copied mutation-control
configurations disable shrinking so a deliberately valid attack payload keeps
its intended failure reason. Ordinary fuzzing and replay retain shrinking.
Production source is never edited by these mutation controls.

CI also runs the real webpack asset pipeline and temporary localhost download
checks. These verify emitted filenames, rebuilt metadata, resolved links, and
the exact bytes returned by the download URL without a Docker renderer.

fast-check is an exact-pinned development dependency with npm integrity
hashes. The existing root npm audit and Dependabot configuration cover it.
Generated tests use disposable local fixtures and disabled DOM script/resource
execution. Asset HTTP tests use a temporary localhost-only listener. No backend,
deployment, or production credentials are needed. The fuzz workflow itself
receives only contents: read permission.

Scorecard v5.5.0, used by our pinned scorecard-action,
[recognizes fast-check imports in JavaScript and TypeScript](https://github.com/ossf/scorecard/blob/v5.5.0/checks/raw/fuzzing.go#L115).
The expected Fuzzing result is 10/10 once these source files reach the default
branch dev and a published scan refreshes. Adding a dependency alone does not
meet that detection rule. Required-check settings are managed separately;
this implementation does not change repository branch protection.

## Validation record — 2 December 2026

Implementation was prepared against local dev commit e7b468539.

| Verification | Result |
| --- | --- |
| Clean npm ci --ignore-scripts install | Passed; no dependency lifecycle scripts executed. |
| Existing dependency graph | Every existing lockfile package entry unchanged; only fast-check and its nested pure-rand entry added. |
| Node 24.15.0, seed 20261202, budget 3000 | All 23 target properties passed, including real CLI and Docusaurus/filesystem checks. |
| Node 22.23.5, seed 2147483647, budget 500 | All 23 target properties passed. The temporary official Node binary was verified against its published SHA-256 before execution. |
| Runner integration on Node 22 and 24 | All 16 tests passed on each runtime; six copied security mutations detected, generated counterexamples replayed identically, and cancellation, deadline, output-overflow, and successful-exit cleanup passed. |
| Existing application tests | All 51 tests passed. |
| YAML/SVG/artifact/document-id regression tests | All 134 selected boundary tests passed, including validators, generators, and feed consumers. |
| Real webpack/HTTP asset integration | All six opt-in tests passed, including explicit YAML leading-zero IDs, cached rebuilds, hostile IDs, and byte-exact downloads. |
| Production build and deployment artifact | Production build passed in a temporary checkout with isolated Git metadata; its 1450 generated files passed manifest creation and artifact verification. |
| Existing workflow-policy tests | All 258 tests passed. |
| ESLint, actionlint, workflow security policy, whitespace checks | Passed. The scanner reported only existing advisory warnings in other workflows. |
| New dependency advisories | None reported for fast-check or pure-rand by npm audit. |
| Scorecard recognition | All four target files contain the supported direct fast-check import. Published 10/10 remains to be verified after merge and scan refresh. |

The initial dependency snapshot reported 33 npm advisories. The CI repairs
below update the affected packages; the latest CI-equivalent root and Wrangler
audits report zero vulnerabilities. The npm audit allowlist remains unchanged.

The changes are prepared locally and have not been committed or pushed.

## Review findings and corrections

The final review found and corrected two runner containment gaps: cancellation
could leave detached workers alive, and the old synchronous integration driver
could kill the runner first on output overflow or its shorter timeout. Tests
now exercise both failures against real workers with heartbeat subprocesses.
Mutation controls also now require the named security property and its exact
assertion to fail, so an unrelated failing test cannot satisfy a control.

The new document-id properties exposed an existing production inconsistency:
front matter accepted explicit yaml/yml headers, but the asset-id parser
ignored them. An authored 001234 could become numeric metadata and fail to
resolve into the same download filename. parseDocumentId now uses the shared
YAML-language gate, preserves the lexical id under those headers, and rejects
executable declarations consistently. Dedicated unit, actual Docusaurus-hook,
filesystem, and webpack rebuild tests verify this correction.

The localhost HTTP test initially required sandbox escalation, and the first
temporary site build lacked Git history. Both environment issues were resolved
for validation; no production deployment or repository-settings change was made.

## PR check repairs — 2 December 2026

PR 1564's Node 22/24 fuzzing and site-build checks passed. Its failed checks
were dependency audit findings and ShellCheck SC2155 in the scheduled seed
command. The date assignment and export now run separately so a failed date
command keeps its exit status instead of being masked by export.

Compatible security patches are locked without weakening the audit policy:

| Package | Locked version |
| --- | --- |
| minimatch | 11.0.10 |
| http-proxy-middleware | 2.0.12 |
| websocket-driver | 0.8.3 |
| websocket-extensions | 0.3.0 |
| ws, existing v7 consumer | 7.5.14 |
| ws, existing v8 consumers and isolated Wrangler | 8.23.1 |
| terser | 5.51.4 |

Glob stays at 14.0.7 and Wrangler stays at 4.168.0. Root WebSocket overrides
retain the consumers' existing major versions. The isolated Wrangler override
replaces Miniflare's vulnerable exact ws pin.

Validation passed with CI's isolated audit-directory settings: both reports
contain zero vulnerabilities and both trusted audit-policy runs pass with the
unchanged empty allowlist. Actionlint with ShellCheck enabled passes. The
actual workflow shell step succeeds for PR/schedule cases and exits with a
failing date command's status. All 23 fuzz properties pass on Node 22/24, all
16 runner integration tests pass, all 51 application tests pass, and a complete
production build passes using the patched graph. A real localhost proxy,
SockJS/WebSocket handshake, and echo verify transport API compatibility.
Wrangler's version and Pages deploy help checks pass with credentials absent
and telemetry disabled.
