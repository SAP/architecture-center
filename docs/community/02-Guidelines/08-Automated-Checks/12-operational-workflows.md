---
sidebar_position: 12
slug: /community/automated-checks/operational-workflows
title: Build, Deploy, and Security Scanning Workflows
description: "A tour of the background workflows that build and deploy the site to GitHub Pages and Cloudflare, scan for vulnerabilities, and check license compliance."
sidebar_label: Operational Workflows
keywords:
    - sap
    - github actions
    - build
    - deploy
    - security
    - codeql
image: img/ac-soc-med.png
tags:
    - community
hide_table_of_contents: false
hide_title: false
toc_min_heading_level: 2
toc_max_heading_level: 4
draft: false
unlisted: false
contributors:
last_update:
  author: cernus76
  date: 2026-11-30
---

Most pages in this section describe the **content checks** that run on your pull request and give you line-by-line feedback. This page is different: it tours the **operational workflows** that build the site, publish it, and keep the supply chain healthy.

Unlike the content checks, these workflows run mostly in the background. As a contributor you rarely interact with them directly. The build workflow runs on your pull request and again after merge; the deployment workflows run after your change is merged or on demand. The security scans run on a schedule and, for CodeQL and the dependency and workflow audits, on your pull request before merge. They become most relevant to you when your change touches **dependencies** (`package.json`, the lockfile) or the **workflow files** themselves. If that is you, read on. If you are only editing or adding reference-architecture content, you can safely skim.

:::info Where these live
All of these workflows are defined in the [`.github/workflows/`](https://github.com/SAP/architecture-center/tree/main/.github/workflows) directory of the repository. The descriptions below reflect what those files actually do.
:::

## Build and deploy

Three workflows build the site; two of them also publish it.

| Workflow | File | Trigger | What it does |
| --- | --- | --- | --- |
| Build for GitHub Pages | `build-main.yml` | Push or pull request to `main` or `dev` | Installs dependencies, runs the unit tests, and builds the site, then uploads the result as a Pages artifact. |
| Deploy to Cloudflare | `deploy-to-cloudflare.yml` | Push to `main`, or manual run | The **production deployment**. Builds with backend configuration and exported diagrams, then publishes to Cloudflare Pages. |
| Deploy to GitHub Pages | `deploy-manual.yml` | Manual run only | A manual build and publish to GitHub Pages, useful for fork builds and previews. |

### Build for GitHub Pages

On every push and pull request to `main` or `dev`, the `build-main.yml` workflow runs a clean install (`npm ci`), the unit tests (`npm test`), and a production build (`npm run build`) on Node.js 24. If everything succeeds, it uploads the compiled site as a Pages artifact. The workflow only verifies that the site still builds; it does not publish anything (publishing is handled by the deployment workflows). Because it runs on the pull request too, a broken internal link (Docusaurus fails the build on those by default), malformed front matter, or a failing test fails the check **before** merge.

### Deploy to Cloudflare

The `deploy-to-cloudflare.yml` workflow is the one that updates the public production site. It runs when a change reaches `main`, and can also be started manually. Compared with the plain build, it does extra work so the deployed site is complete:

- fetches contributor details from the GitHub API,
- exports the Draw.io diagrams to SVG (and caches them to speed up later runs),
- builds the site with public backend configuration from repository variables, and
- rewrites Draw.io links to their hashed URLs.

The finished build is uploaded with a manifest. Deployment selects the exact artifact, verifies every file hash and the static-site structure, and rejects missing/extra content, symlinks, or unexpected Pages worker content. Only the deploy job references the production environment; credentials are passed after verification and a check against current main. Deliberate rollback uses a reviewed revert PR to main. For how diagrams are authored and exported, see the [diagramming guide](../06-diagrams.md).

### Deploy to GitHub Pages (manual)

The `deploy-manual.yml` workflow is triggered on demand (`workflow_dispatch`). It performs the same diagram export and build steps and publishes to GitHub Pages. It is especially useful for **fork builds**, for example previewing your contribution on your own GitHub Pages site before opening a pull request.

:::tip You do not deploy by hand
As a contributor you never need to run these yourself. Merging an approved change is what moves it toward production. The manual deploy exists mainly for maintainers and for fork previews.
:::

## Security and supply chain

These workflows protect the project from vulnerable dependencies and risky workflow changes. Most run automatically; REUSE compliance is manual.

| Workflow | File | Trigger | Purpose |
| --- | --- | --- | --- |
| CodeQL | `codeql.yml` | Push and PRs to `dev`, plus a weekly schedule | Static code scanning for JavaScript/TypeScript and GitHub Actions. |
| Scorecard | `scorecard.yml` | Push to `dev`, weekly, and branch-protection changes | OpenSSF supply-chain security scoring. |
| Security Audit | `security-audit.yml` | PRs touching dependencies or workflows, plus weekly and manual | Audits npm scripts, runs `npm audit`, lints workflows, and reviews dependencies. |
| Workflow Security | `workflow-security.yml` | Every PR to `dev` or `main`, pushes to those branches, weekly, and manual | Applies the trusted workflow policy to proposed YAML and tests scanner changes separately. |
| Security Headers | `check-security-headers.yml` | PRs and pushes to `dev` touching `vercel.json`, the security-headers plugin, or the header generator | Verifies the committed `vercel.json` still matches the single source of truth. |
| REUSE compliance | `reuse-check.yml` | Manual run only | Checks license and copyright compliance. |

### CodeQL

[CodeQL](https://docs.github.com/en/code-security/code-scanning) is GitHub's static-analysis engine. The `codeql.yml` workflow scans the `javascript-typescript` and `actions` code on every push and pull request to `dev`, and again on a weekly schedule. Findings appear in the repository's code-scanning dashboard.

### Scorecard

The `scorecard.yml` workflow runs the [OpenSSF Scorecard](https://github.com/ossf/scorecard), which rates the project against a set of supply-chain security best practices (such as pinned dependencies and branch protection). It runs on pushes to `dev`, weekly, and whenever a branch-protection rule changes.

### Security Audit

The `security-audit.yml` workflow runs when a pull request to `dev` or `main` changes dependencies, audit policy files, workflow files, or local action metadata. Its path filters also include the scanner scripts and files under `.github/actions/`. It runs weekly and can be started manually. It bundles several checks:

- **Audit npm scripts**: inspects `package.json` for dangerous lifecycle hooks (such as `preinstall`, `postinstall`, `prepare`) and suspicious command patterns, and flags scripts that pull in and execute code.
- **npm audit**: runs with read-only permissions and rejects registry or parser failures and new high/critical advisories. Enforcement uses the base-branch script and expiring allowlist, so a candidate exception cannot waive it before review. A fresh publisher validates raw data and regenerates SARIF for the code-scanning dashboard. Forks retain logs and summaries while dashboard upload is skipped. Proposed policy tests are separate and read-only.
- **Audit workflows**: lints every workflow with [actionlint](https://github.com/rhysd/actionlint). Workflow security policy enforcement runs in the separate Workflow Security workflow described below.
- **Dependency Review**: on pull requests, uses [GitHub's dependency-review action](https://github.com/actions/dependency-review-action) to block newly introduced dependencies that carry high-severity vulnerabilities or disallowed (strong copyleft) licenses.

:::warning If you add or update a dependency
Expect the Security Audit to run on your pull request. If it reports a high-severity vulnerability or a disallowed license, the dependency-review step will fail and the maintainers will ask you to pick a different package or version. This is normal, and it keeps the project's dependency tree clean.
:::

### Workflow Security

The `workflow-security.yml` workflow runs on **every pull request to `dev` or `main`**, including content-only changes. It has no PR path filter, so its check can be required without leaving unrelated pull requests waiting for a skipped workflow. It also runs on pushes to those branches, weekly, and manually. Its two jobs have `contents: read` permissions:

- **Workflow Security** reads the proposed workflow and local action YAML as data. On a pull request, the scanner and its isolated YAML dependency come from the trusted base commit, so changing the scanner in the same PR cannot replace the policy used to evaluate it.
- **Workflow Security Policy Tests** installs the proposed scanner's isolated toolchain with lifecycle scripts disabled and runs its regression tests separately. This validates scanner changes without using them as the trusted policy for that PR.

During the initial rollout, a base branch may not contain the scanner yet. In that case, policy enforcement uses the explicitly pinned, reviewed bootstrap commit `b26658e66fe4af6a32ac53c1c15a7986cd731e28`. It never falls back to executing the proposed scanner for the policy job. The bootstrap scanner enforces its reviewed CI-02/CI-04 behaviour; the added script and permission checks become trusted policy after the updated scanner reaches the base branch. Once the base branch contains the scanner, that base version supplies the policy.

Changes to the workflow that selects the policy still need maintainer review. The `Workflow Security` check is intended to become required on `dev` after the implementation has been merged and its check has been verified; a workflow file alone does not change repository merge protections.

After the workflow is available on `dev` and a pull request, including a content-only change, has produced the expected check, add a separate `dev` ruleset requiring `Workflow Security` from GitHub Actions. Retain the existing required checks. The settings payloads and rollout records are maintained outside the source repository.

An administrator can create this rule under **Settings → Rules → Rulesets** in GitHub. Target the `dev` branch and select `Workflow Security` from GitHub Actions as a required status check.

Keep the returned ruleset ID for subsequent configuration changes or removal. Enabling this rule before the workflow has been deployed would leave pull requests waiting for a check that cannot run. The policy/test jobs use read-only tokens, but the `pull_request` event still takes the calling workflow definition from the proposed change; enforced maintainer review of workflow-definition changes remains necessary.

The scanner enforces these rules:

- **CI-02:** External Actions and reusable workflows must use full 40-character commit SHAs. External Docker references in step `uses` and local Docker action `runs.image` metadata must use SHA-256 digests. Local actions and local Dockerfiles are allowed.
- **CI-04:** `actions/checkout` in `pull_request_target`, `workflow_run`, `issue_comment`, `discussion`, or `discussion_comment` contexts must select trusted base or default branch context. The check also follows nested local reusable workflows and composite actions with the caller's event context, so an unsafe checkout cannot be hidden in a local callee. PR review events use PR merge context.
- **Parsed workflow patterns:** Direct interpolation of untrusted event data into a step's `run` script or an `actions/github-script` script input, and blanket permission grants, fail the audit. This includes whole event objects and object filters. Expression parsing respects quoted strings and static bracket property access. The policy inspects actual YAML fields, including the scanner workflow itself.

Malformed YAML, duplicate keys, local paths escaping the repository, and symlinked local targets also fail validation. Missing permission declarations or job timeouts, secret interpolation, OIDC grants, `continue-on-error`, and inherited secrets produce review warnings. Errors fail the job; warnings do not fail the job and call attention to configuration that needs review. Findings include file and line information in the logs and GitHub annotations.

For local validation, install the isolated parser and run the scanner from the repository root:

```bash
npm ci --ignore-scripts --prefix .github/workflows/workflow-security
node .github/scripts/check-workflow-security.js
```

Use environment variables with quoted shell expansion instead of inserting event data directly into script source. These are static policy checks: CI-04 inspects `actions/checkout`, not arbitrary shell `git` commands or helper programs. Static base-repository branches, tags, and commits are treated as maintainer-selected; their branch-protection rules are not verified. The scanner follows local callees but does not inspect external reusable-workflow implementations. It also does not validate job or service container images or `FROM` references inside local Dockerfiles. A full SHA makes external code immutable; maintainers still need to review what that code does.

Recursive inspection applies to calls using `./...` paths in the checkout. Canonical `owner/repo/path@SHA` references retain their selected revision and are validated as external dependencies, including references to this repository. Their implementations remain a maintainer review step. The scanner emits `WF-PINNED-REFERENCE-REVIEW` for these pinned references to this repository; it does not substitute the current checkout for the selected commit.

### REUSE compliance

The `reuse-check.yml` workflow runs the [FSFE REUSE tool](https://reuse.software/), which verifies that every file carries clear license and copyright information. It is a **manual** check (`workflow_dispatch`), used to verify compliance on demand rather than on every change.

### Security Headers

The `check-security-headers.yml` workflow keeps the two deployment targets from drifting apart on their HTTP security headers. The project defines the Content-Security-Policy and related headers once, in `src/plugins/security-headers/csp-config.js`, from which the Cloudflare `_headers` file is generated at build time and the committed `vercel.json` is generated by `npm run gen:headers`. On any pull request or push to `dev` that touches `vercel.json`, the security-headers plugin, or the header generator, this check regenerates `vercel.json` from the source and **fails if the committed file differs**. If it fails, run `npm run gen:headers` and commit the updated `vercel.json`.

:::note Scanners target `dev`, not `main`
The security scanners (CodeQL and Scorecard) run against the `dev` branch. The `main` branch receives only validated content that has already been promoted from `dev`, so scanning `dev` is where issues are caught first.
:::

## Where to go next

- New here? Start with the [community intro](../../intro.md) and the [contribution process](../01-contribution.md).
- Contributing a new reference architecture? The no-code [Quick Start](../02-GetStarted/01-get-started-quickstart.md) editor is the recommended path.
- Curious about the checks that give you direct feedback on a PR? See the [Automated Checks overview](readme.md) and [Errors & Warnings](13-pr-checks-errors-and-warnings.md).
