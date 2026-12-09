# Changelog

## 2026-12-09

PR [#1586](https://github.com/SAP/architecture-center/pull/1586): Added RA0041 — Enterprise Voice Agents on SAP AI Core. New reference architecture covering the cascading voice pipeline (STT, LLM, TTS on SAP AI Core), A2A mediation via SAP Integration Suite, and design considerations for latency, security, and resilience. See [log/01-2026-12-09-ra0041-enterprise-voice-agents.md](log/01-2026-12-09-ra0041-enterprise-voice-agents.md).

## 2026-12-07

Added an A2A mediation layer to RA0041 (Enterprise Voice Agents on SAP AI Core): positioned SAP Integration Suite in front of the SAP Agent Gateway for cross-boundary agent-to-agent interactions, generalized the former Joule integration to broader SAP Agent Delegation (Joule and Autonomous Suite), and added an A2A connectivity and mediation section covering security, delivery semantics and observability. Replaced the source diagram demo.drawio with cascading-voice-pipeline.drawio.

Applied a voice review pass to RA0041 (Enterprise Voice Agents on SAP AI Core): aligned terminology on "voice agent runtime", fixed the orchestration bullet and split a long clause in the cascade discussion, and generalized the speech-model disclaimer to concept-first phrasing rather than naming a specific vendor model.

Tightened the Performance and latency section of RA0041 (Enterprise Voice Agents on SAP AI Core): consolidated regional co-location guidance to cover the inference, service and data layers in a single statement, and removed the internal measurement-scope disclaimer and the long-running operations paragraph.

Refined RA0041 (Enterprise Voice Agents on SAP AI Core): simplified the voice pipeline diagram by merging turn detection into Voice Activity Detection and adding a Streaming and Playback Control node. Consolidated the Reasonable Alternatives content into the cascade versus speech-to-speech discussion and moved the speech-model disclaimer to the end of Design Considerations.

Revised RA0041 (Enterprise Voice Agents on SAP AI Core) to lead with concepts rather than specific vendor names. Restructured the main sections into Design Considerations covering agent design, managed inference, latency, security, evaluation and resilience. Added a Reasonable Alternatives section and Related Missions linking to Joule and A2A reference architectures.
