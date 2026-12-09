# RA0041: Enterprise Voice Agents on SAP AI Core

**PR:** [#1586](https://github.com/SAP/architecture-center/pull/1586)
**Branch:** newra/voice-agent
**Date:** 2026-12-09
**Author:** guilherme-segantini

---

## Summary

This PR introduces RA0041, a new reference architecture for enterprise voice agents on SAP AI Core. The architecture describes how real-time audio transport, modular speech inference, and governed business-action execution come together for production enterprise use cases.

The initial commit added the RA skeleton with a vendor-specific framing. Subsequent commits progressively generalized the content to a vendor-agnostic, concept-led design: leading with the pipeline stages and design considerations before naming any specific model or service. The final revision introduces an A2A mediation layer via SAP Integration Suite and broadens the Joule reference to cover the full SAP Agent Delegation surface (Joule and Autonomous Suite via the SAP Agent Gateway).

---

## Detailed Changes

### New Reference Architecture (readme.md)

- **Initial scaffold** (`77537ab3`): Added RA0041 with front matter, mermaid diagram, and initial prose covering the cascading voice pipeline.
- **Vendor-agnostic generalization** (`bb1c2017`, `36f6bfbd`, `4e3fc532`, `692be9ea`): Restructured main sections into Design Considerations (agent design, managed inference, latency, security, evaluation, resilience). Replaced explicit vendor model names with concept-first phrasing. Added a Reasonable Alternatives section and Related Missions linking to Joule and A2A reference architectures.
- **Pipeline diagram refinement** (`c74801b1`): Simplified the Mermaid voice pipeline diagram by merging Turn Detection into Voice Activity Detection and adding a Streaming and Playback Control node. Consolidated Reasonable Alternatives content into the cascade-versus-speech-to-speech discussion; moved the speech-model disclaimer to end of Design Considerations.
- **Latency section tightening** (`7ac2039e`): Consolidated regional co-location guidance into a single statement covering inference, service, and data layers. Removed the internal measurement-scope disclaimer and the long-running operations paragraph.
- **Voice review pass** (`eef288db`): Aligned terminology to "voice agent runtime" throughout. Fixed the orchestration bullet, split a long clause in the cascade discussion, and generalized the speech-model disclaimer to concept-first phrasing.
- **A2A mediation layer** (`1e66147d`): Added SAP Integration Suite as an A2A mediation boundary in front of the SAP Agent Gateway. Generalized the Joule integration to SAP Agent Delegation (Joule and Autonomous Suite). Added a new A2A connectivity and mediation section covering security, delivery semantics, and observability.

### Architecture Diagram (cascading-voice-pipeline.drawio)

- **Initial diagram** (`c74801b1`): Replaced the placeholder `demo.drawio` with `cascading-voice-pipeline.drawio`, a dedicated diagram showing the full voice pipeline with SAP AI Core as the inference boundary.
- **Iterative refinements** (`f5b40c61`, `dcf61be7`, `229c460e`): Updated the diagram to match prose changes, including the A2A mediation layer and SAP Agent Delegation scope.

---

## Rationale

Voice agents for enterprise environments need explicit guidance on how to integrate real-time audio transport with SAP's inference and integration services, while satisfying the security and compliance expectations of enterprise customers. The cascade architecture (STT → LLM → TTS as discrete, swappable stages) is recommended over end-to-end speech-to-speech models because it provides independent upgrade paths and clearer observability per stage. SAP AI Core as the target inference boundary allows organizations to control data residency and govern which models are deployed.

The A2A mediation pattern via SAP Integration Suite was added to reflect how enterprise agent-to-agent calls need to traverse organizational and security boundaries, consistent with the SAP Integration philosophy.

---

## Impact

- **New RA added** to `docs/ref-arch/RA0041/`
- **CHANGELOG updated** with all incremental changes
- **No breaking changes** to existing RAs or site structure

---

## Follow-up

- Remove `draft: true` from front matter when the RA is ready for public visibility
- Consider adding a companion diagram showing the A2A delegation flow in more detail
- Validate the `last_update.date` field before final publication
