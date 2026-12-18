---
title: "2026: A Year in Review"
description: Looking back at a year of new reference architectures, fresh content, and site changes, and thanking the community that made it happen.
keywords: ["architecture center", "sap", "year in review", "reference architectures", "community", "2026"]
hide_table_of_contents: false
spotlight_image: img/2026-12-18/2026-to-2027.jpeg
authors: [cernus76]
date: 2026-12-18
---

As the year draws to a close, it feels like the right moment to pause and look back at what the SAP Architecture Center became in 2026. When the year began, the site was still finding its feet as a public, open-source home for reference architectures, and the honest question was whether an open model would really attract the kind of deep, practical content that architects need. Twelve months later, that question has a clear answer.

It has been a busy year, and almost all of it was shaped out in the open, one pull request at a time. New architectures arrived, existing ones grew far beyond their original scope, the site itself was redesigned, and a steady stream of contributors turned up to write, review, and improve the material. What follows is a short tour of that work, with plenty of links so you can read whatever catches your eye.

<!-- truncate -->

## The year in numbers

Behind these pages is a genuine community effort. None of it came from a single team: contributors from across SAP and from partner organisations shaped the [catalogue](/docs/ref-arch) between them, page by page.

Here is the year in figures:

- **450+** pull requests merged since January
- **60+** new reference-architecture pages
- **36** reference architectures, 9 of them new this year
- **208** Markdown documents
- **187** Draw.io diagrams

## New content

![SAP Architecture Center content](img/2026-12-18/AC-content.png)

The heart of the year was the content, so this is where we want to spend most of our time. The new material clusters into a handful of themes.

### Agentic AI and AI agents

This was the dominant theme of the year. A new reference architecture, [Agentic AI & AI Agents on SAP Business AI Platform](/docs/ref-arch/98efa0), now covers the full picture, from low-code agents in Joule Studio to pro-code agents, agent identity, and interoperability through A2A and MCP. We also expanded [Integrating and Extending Joule](/docs/ref-arch/464deb) so that Joule sits clearly at the centre of this agentic landscape. On the tooling side, a new [HANA AI Toolkit Local MCP Server for SAP HANA Cloud](/docs/ref-arch/2ecb7e) shows how to expose SAP HANA Cloud capabilities to agents through a local MCP server.

### SAP Business AI Platform and the semantic lakehouse

We published a dedicated [SAP Business AI Platform](/docs/ref-arch/5hj89h) reference architecture that ties together process context, unified data, and governance in one place. Around it, [Enterprise Data Strategy with SAP Business Data Cloud](/docs/ref-arch/e1732d) grew with new guidance on the SAP Lakehouse, data products, and the AI Agent Hub. A further pair of architectures, [Training-Free Predictive Analytics over a Semantic Lakehouse](/docs/ref-arch/a45y7d) and [SAP Data Accelerator](/docs/ref-arch/a22904), show how to run predictions and give partners governed, near-real-time access to SAP data.

### Document and content intelligence

The new [SAP Document AI Reference Architecture on SAP BTP](/docs/ref-arch/766aa3) describes a multi-tenant service that turns documents into structured data. It combines classic OCR with extraction from pretrained models and large language models, running on SAP AI Core and the Generative AI Hub. It is a practical blueprint for teams that work with large volumes of unstructured content.

### Physical AI, embodied AI, and robotics

One of the areas that grew the most this year was [Physical AI, Embodied AI & Robotics for SAP Business AI](/docs/ref-arch/0f87e5). It moves the conversation from software agents to robots acting in the physical world, and gained a set of concrete use cases this year, including warehouse pick and place and asset, safety, and quality inspection. If you only read one architecture over the break, this is a good candidate.

### Security, identity, and digital trust

Trust ran as a steady thread through the year. We added [SAP Enterprise Threat Detection with SIEM and SOAR](/docs/ref-arch/a3e184) for correlating security signals and automating incident response, and [Decentralized Identity Verification on SAP BTP](/docs/ref-arch/458ff4) for issuing and verifying W3C Verifiable Credentials. The long-standing identity guidance also grew, with [SAP IAM integration with SAP Cloud Identity Services](/docs/ref-arch/89ab6b) gaining new deployment patterns.

### Human experience management

Finally, the suite coverage broadened with the [SAP SuccessFactors HXM Suite Reference Architecture](/docs/ref-arch/14d25a). It explains the core BizX modules and how data flows across Employee Central, payroll, and the talent solutions. It is a useful starting point for anyone designing around human experience management.

## Changes to the site

![SAP Architecture Center NEO](img/2026-12-18/AC-NEO.png)

The content was not the only thing that moved. We gave the site a refreshed look, reorganised the reference architectures landing page around viewpoint tiles, and reworked the navigation so that the most useful entry points are easier to find. [Quick Start](/quick-start), our no-code architecture editor, matured considerably, and the editor behind it became noticeably more reliable for everyday authoring.

Behind the scenes, we also invested in the plumbing. [RSS and Atom feeds](/news/2026/10/29/follow-the-news-rss-atom-feeds) now let you follow new content in your own reader, and an AGENTS.md file helps AI tools work with the repository.

![SAP Architecture Center - Checks via GitHub Actions](img/2026-12-18/AC-GH-Actions.png)

The biggest investment, though, was in quality. This year we built a full suite of [automated checks](/docs/community/automated-checks) that run on pull requests and act as an automated first reviewer, so contributors get feedback in seconds rather than waiting on a human. They cover spelling, typos, grammar, internal and external links, front matter, Draw.io diagrams, and even whether contributors are credited by their public GitHub name. The findings come back as inline comments and a single sticky summary on the pull request, which keeps the human review focused on what really matters: the quality of the architecture itself.

## Thank you

A reference architecture is only as good as the people willing to share what they have learned, and this year the community showed up in force. Thank you to everyone who opened a pull request, reviewed someone else's work, filed an issue, or simply read along. Looking ahead to 2027, we expect the agentic AI and SAP Business AI Platform themes to keep growing, and we would love to see even more architectures authored by the community. Here is to building it together.
