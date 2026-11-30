---
sidebar_position: 4
slug: /community/automated-checks/document-body/grammar
title: Grammar and Prose Check with LanguageTool
description: "How the advisory LanguageTool grammar check reviews docs and news pages, where its suggestions appear, and why grammar findings do not block a PR."
sidebar_label: Grammar
keywords:
    - sap
    - grammar
    - languagetool
    - reviewdog
    - prose
    - ci checks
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

When you open a pull request, a grammar and prose check reads the English text in your changed pages and offers gentle suggestions: a stray double word, a missing comma, an awkward construction. It is powered by [reviewdog](https://github.com/reviewdog/reviewdog) and [LanguageTool](https://dev.languagetool.org/), and it complements the [spell check](01-check-spelling.md) rather than replacing it.

## What this check does

LanguageTool is a mature open-source proofreading engine. In our setup it runs **bundled inside the reviewdog action's container image**. It checks prose locally without calling an external grammar API. reviewdog writes its findings to the Actions run log. The grammar job has read-only repository access and does not receive a token for posting review comments.

Think of it as a friendly editor reading over your shoulder:

- **Spelling** is handled elsewhere, by [cspell](01-check-spelling.md) and its [custom dictionaries](02-dictionaries.md).
- **Grammar and style** (word repetition, agreement, punctuation flow) is what this check looks at.

:::info Two layers, one goal
Spelling and grammar are deliberately split across two checks. That keeps SAP product names you have already allowed in the [custom dictionaries](02-dictionaries.md) from being re-flagged here, and it keeps each check's output focused and easy to read.
:::

## Scope: what gets checked

The check runs on pull requests that target the `dev` branch and that touch Markdown prose:

| Aspect | Value |
| --- | --- |
| File types | `.md` files under `docs/` and `news/` |
| Trigger | Pull requests and pushes to `dev` |
| Language | `en-US` only |
| `.mdx` files | **Intentionally excluded** for now |

```yaml
# From .github/workflows/check-grammar.yml
patterns: docs/**/*.md news/**/*.md
language: en-US
```

:::note Why `.mdx` is skipped
`.mdx` pages mix Markdown with JSX and `import` lines. Those lines look like broken sentences to a prose checker and generate the most false positives, so they are left out until the rules are tuned further. Plain `.md` pages (the vast majority of content, including everything the Quick Start editor produces) are fully covered.
:::

LanguageTool scans the tracked `docs/` and `news/` `.md` files on each run. The Actions log can include findings outside your changes. For pull requests, the separate reporting workflow limits the suggestions in its comment to the **lines you actually changed**. If GitHub omits the patch for a large change, the summary can include suggestions elsewhere on that changed page.

## Grammar findings do not block your PR

**Grammar findings are advisory.** They do not fail the check, and the grammar check is not a required merge gate.

The workflow keeps proofreading findings separate from failures:

1. The action is run **without** reviewdog's fail-on-error flag (and exposes no input to turn it on), so reviewdog exits successfully no matter how many findings it reports.
2. A LanguageTool startup or execution error fails the job and appears in Actions. This means proofreading did not complete; inspect the step log and rerun after resolving the failure. Other workflow failures, such as a checkout error, also remain visible.

The reported `level` is `warning`; it does not change the pass/fail outcome. The PR summary treats grammar suggestions as advisory and marks failed, cancelled, or unavailable scans as incomplete. Any suggestions from a failed scan are labelled partial. A grammar infrastructure failure does not make this check a required merge gate.

:::tip This one is advisory
If you see grammar suggestions, treat them as a helpful second read, not a gate. You are free to apply the ones that improve your text and ignore the ones that do not fit (technical phrasing, intentional style, product terminology).
:::

## Where the suggestions appear

Suggestions are available in the grammar step's **Actions run log**. For pull requests, the **🔎 Content check results** sticky comment also includes a **Check Grammar** section with suggestions for changed Markdown lines and a link to the full log. This works for both repository branches and forks. Push runs have logs but no PR comment.

The separate `PR Check Comment` workflow runs after checks complete. It uses trusted default-branch code to read bounded grammar logs, escape their text, and publish the comment. It verifies that the findings belong to the PR's current commit before updating the summary. The grammar job itself does not post comments.

:::note Reporting rollout
Sticky-comment grammar reporting becomes available after the updated reporting workflow and its helper are merged into the repository's default branch. Until then, read the grammar step's Actions log. If the summary cannot retrieve or parse a log, it links to the check run so you can inspect the output directly.
:::

The summary shows up to 20 grammar suggestions; the full log remains available for additional findings.

## What it does *not* flag

To keep the signal clean, several categories and rules are switched off on purpose:

| Turned off | Why |
| --- | --- |
| `TYPOS` category | Spelling is owned by [cspell](01-check-spelling.md) and the [custom dictionaries](02-dictionaries.md); this avoids re-flagging allowed SAP terms. |
| `TYPOGRAPHY` category | Curly quotes, fancy dashes, and arrows are noisy against code and Markdown. |
| A set of Markdown-noise rules | Rules like whitespace, underscores in words, and bracket pairing misfire on Markdown and code; they are disabled individually. |

```yaml
# From .github/workflows/check-grammar.yml
disabled_categories: TYPOS,TYPOGRAPHY
disabled_rules: WHITESPACE_RULE,EN_QUOTES,DASH_RULE,WORD_CONTAINS_UNDERSCORE,...
```

## As a contributor

Here is the short version of how to work with this check:

- **Read the suggestions, apply what helps.** A flagged repeated word or missing comma is usually worth a quick fix.
- **Treat grammar findings as advice.** Fix the wording when it helps; grammar suggestions are not a merge requirement.
- **Found a false positive?** Maintainers tune the check by appending the offending rule id to the `disabled_rules` list in the workflow. If a legitimate phrasing keeps getting flagged, mention it in your PR and a maintainer can silence that specific rule.

:::warning
Because the check only reads `.md` files, prose inside `.mdx` pages is not proofread automatically today. Give those pages an extra manual read before you submit.
:::

## Related pages

- [Automated Checks overview](../readme.md): how all the checks fit together
- [Spelling check](01-check-spelling.md) and [Custom Dictionaries](02-dictionaries.md): the spelling side of prose review
- [Typos check](03-check-typos.md): a second, fast spelling pass
- [Errors and warnings](../13-pr-checks-errors-and-warnings.md): what to do when a check reports something
- [Contribution process](../../01-contribution.md) and the [Quick Start editor](../../02-GetStarted/01-get-started-quickstart.md): how to get your content in
