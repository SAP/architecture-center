---
id: id-ra0041
slug: /ref-arch/1e187151f0
sidebar_position: 410
title: Enterprise Voice Agents on SAP AI Core
description: >-
  A cascading voice agent pipeline for enterprise production over WebRTC
  transport and self-hosted speech models on SAP AI Core, with a latency budget
  tuned for what users actually perceive.
keywords:
  - sap
  - voice agent
  - speech-to-text
  - text-to-speech
  - cascading pipeline
  - SAP AI Core
  - webrtc
  - voice activity detection
  - real-time AI
sidebar_label: Enterprise Voice Agents on AI Core
image: img/ac-soc-med.png
tags:
  - ref-arch
  - genai
  - agents
  - nvidia
hide_table_of_contents: false
hide_title: false
toc_min_heading_level: 2
toc_max_heading_level: 4
draft: true
unlisted: false
contributors:
  - anujag24
  - seeobjectively
  - meena
last_update:
  author: guilherme-segantini
  date: 2026-11-10
---

# Enterprise Voice Agents on SAP AI Core

A voice agent that books a flight in a controlled demonstration is a different engineering problem from one that serves a sales representative in a moving car or a procurement manager on a factory floor. Human perception sets a hard constraint. Conversation feels natural below 500 milliseconds of end-to-end latency, tolerable up to two seconds, and users abandon the interaction beyond four seconds. The measured baseline before optimization sits between two and four seconds, before network jitter, custom enterprise vocabulary, multilingual input and compliance controls are accounted for. This reference architecture describes the structure that closes the gap between a voice demonstration and a production enterprise service.

:::info Disclaimer
This architecture references NVIDIA Nemotron speech model availability on SAP AI Core planned for Q4 2026. Statements about planned features, timelines and availability are forward-looking and subject to change. Refer to the SAP Road Map Explorer for current information.
:::

## Architecture

The target architecture connects real-time communication, streaming speech inference and agent orchestration. WebRTC transports bidirectional audio with low latency and maintains conversational continuity under jitter, packet loss and variable mobile connectivity before audio reaches the speech pipeline.

SAP AI Core provides the managed inference environment for supported voice models. The agent server processes the resulting transcript and produces a spoken response through a cascade of independently replaceable components.

```mermaid
flowchart LR
    subgraph EDGE["Real-Time Edge"]
        CL["Client<br/>Microphone and Speaker"]
        LK["LiveKit<br/>WebRTC transport, jitter, packet loss"]
    end

    subgraph AGENT["Agent Server (LiveKit streaming plugin cascade)"]
        direction TB
        VAD["VAD and<br/>Semantic Turn Detection"]
        ORCH["Agent Orchestration Harness<br/>memory, LLM, tool calls"]
    end

    subgraph AICORE["SAP AI Core (tenant boundary)"]
        direction TB
        STT["NVIDIA Nemotron ASR<br/>speech-to-text"]
        TTS["NVIDIA Magpie TTS Multilingual<br/>text-to-speech"]
    end

    ES["Enterprise Systems<br/>registered tools and APIs"]

    CL -- "audio in" --> LK
    LK -- "audio stream" --> VAD
    VAD -- "endpointed audio" --> STT
    STT -- "transcript" --> ORCH
    ORCH -- "response text" --> TTS
    TTS -- "audio out" --> LK
    LK -- "playback" --> CL

    ORCH -- "tool calls" --> ES
    ES -- "tool results" --> ORCH

    classDef sap fill:#EBF8FF,stroke:#0070F2,stroke-width:1px,color:#1D2D3E,font-size:13px
    classDef edge fill:#F5F6F7,stroke:#475E75,stroke-width:1px,color:#1D2D3E,font-size:13px
    classDef data fill:#66B2FF,stroke:#006EAF,stroke-width:1px,color:#FFFFFF,font-size:13px
    class CL,LK edge
    class VAD,ORCH,STT,TTS sap
    class ES data
```

| Component | Description |
|---|---|
| Real-Time Edge | WebRTC transports low-latency, bidirectional audio and absorbs jitter and packet loss before audio reaches the speech pipeline. This maintains conversational continuity across variable mobile and enterprise network conditions. LiveKit Cloud provides the implementation example for this real-time media layer. |
| Agent Server | Processes voice through a streaming cascade of Voice Activity Detection, semantic turn detection, large language model with tool calls, speech-to-text and text-to-speech. LiveKit provides the implementation example for the streaming plugin framework, and a custom plugin routes speech inference to SAP AI Core. Each stage is an independent intervention point. |
| Orchestration | The agent orchestration harness manages memory and large language model calls, and issues tool calls to enterprise systems. |
| Speech Inference | SAP AI Core serves supported speech models through a managed inference runtime. NVIDIA Nemotron ASR provides the speech-to-text implementation example, and NVIDIA Magpie TTS Multilingual provides the text-to-speech implementation example. Both are served through NVIDIA NIM. |
| SAP AI Core | Supplies managed hosting and inference for supported voice models together with governance, monitoring and lifecycle-management capabilities required for enterprise operation. The managed inference layer keeps speech models replaceable without customers maintaining model-serving infrastructure. Inference runs within the tenant boundary with resource-group separation for multi-tenant isolation. |
| SAP Agent Gateway | Extends the platform by routing and authorizing tool calls to enterprise systems. |

## Flow

A user turn passes through the cascade from microphone to spoken response. What the user perceives is Time to First Audio, the gap between the end of their turn and the first audio the agent speaks.

1. **Audio Capture.** The client streams microphone audio over WebRTC. LiveKit provides the implementation example for the transport layer, which absorbs jitter and packet loss before the audio reaches the pipeline.
2. **Voice Activity Detection.** A lightweight Voice Activity Detection pass runs first to detect user voice and separate speech from background noise.
3. **Speech-to-Text.** NVIDIA Nemotron ASR provides the streaming speech-to-text implementation example on SAP AI Core. Vocabulary boosting and custom pronunciation apply at this layer.
4. **Semantic Turn Detection.** Turn detection determines whether the user has finished the thought, gating the transition from listening to responding.
5. **Reasoning and Tool Calls.** The agent orchestration harness invokes the large language model, which reasons over the transcript, conversation history and tool results from enterprise systems. Registered tools connect the platform to enterprise systems, and SAP Agent Gateway provides an extension point for governed tool access.
6. **Text-to-Speech.** NVIDIA Magpie TTS Multilingual provides the streaming text-to-speech implementation example on SAP AI Core. The model converts the response to audio sentence by sentence, with pronunciation dictionaries applied for correct spoken terminology.
7. **Audio Playback.** LiveKit streams audio back to the client before generation completes. This shortens the wait the user experiences and maintains the WebRTC media session through changing network conditions.

## When to use

- Enterprise voice interactions run over consumer network conditions such as mobile networks, variable bandwidth and occasional packet loss, where a single-model design offers no point of intervention.
- Conversations span 10 or more minutes and accumulate verbose tool-call context from procurement or ERP systems, exceeding the context window of current speech-to-speech models.
- Data residency, sovereignty or biometric-privacy obligations require speech data to stay within the tenant boundary on controlled compute.
- Domain vocabulary includes transaction codes, abbreviations and industry jargon that general-purpose speech models transcribe incorrectly.
- Individual pipeline stages must be evaluated, customized and replaced independently as the speech model landscape changes.

## Characteristics

1. **Cascading over single-pass.** Separate components for speech-to-text, large language model and text-to-speech replace a single speech-to-speech model. The cascade provides direct control over each stage, so components are evaluated, customized and replaced independently without rebuilding the agent.

2. **Perceived latency over measured latency.** Streaming large language model output to text-to-speech sentence by sentence hides generation latency beyond the first sentence, and streaming audio playback before generation completes shortens the perceived wait. A pipeline that streams at both ends delivers Time to First Audio well below the total generation time.

3. **Managed voice-model inference.** SAP AI Core serves supported open speech models within the tenant boundary with no third-party data egress. NVIDIA Nemotron ASR and NVIDIA Magpie TTS Multilingual demonstrate the supported-model approach, while SAP AI Core operates the inference layer and enables customization reuse across the agent fleet.

4. **Replaceable speech layer.** SAP AI Core keeps the speech-model layer replaceable while the LiveKit plugin framework keeps each streaming stage modular. This separation preserves the agent implementation while the underlying supported model changes.

5. **Vocabulary correction at the serving layer.** Vocabulary boosting and pronunciation dictionaries apply at the speech-to-text and text-to-speech stages without retraining the base model. Correction at speech-to-text protects downstream reasoning, and correction at text-to-speech protects spoken output.

6. **Graceful handling of production failure modes.** Layered detection reduces false triggers from background noise, streaming intermediate updates fill the silence during long tool calls, and a production evaluation loop measures quality against real conversation dynamics.

## The latency budget

Time to First Audio is the sum of four components. These are speech-to-text final-transcript latency, large language model time to first token, text-to-speech time to first byte and endpointing with orchestration overhead. Measured Time to First Audio is about two seconds without a tool call and three seconds or more when a tool call is involved.

The component breakdown shows where optimization has the largest effect. Speech-to-text compute is about 300 milliseconds, so a 20 percent improvement saves roughly 60 milliseconds. That is negligible next to a tool call that runs a second or longer, or a large language model first-token latency of 0.9 to 1.7 seconds. The clearest reductions come from cutting tool-call round-trip time and routing simpler turns to a lower-latency large language model.

- **Stream at both ends.** Streaming large language model output to text-to-speech and streaming audio playback before generation completes separate perceived latency from total generation time. Most latency optimization lives in that gap.
- **Place infrastructure close.** Co-locating the agent server with the model serving layer in the same region or a dedicated low-latency tunnel removes a full network round-trip from every inference call.

## Self-hosting the speech models

A voice interaction is a continuous audio stream carrying tone, pace and stress patterns that can function as biometric identifiers. Depending on jurisdiction, this subjects voice data to biometric privacy regulation beyond general data protection rules, which makes the audio stream one of the most sensitive data types in the enterprise stack.

- **Data protection and sovereign cloud.** Speech data processed by self-hosted models does not traverse outside the data residency perimeter. Inference runs within the tenant boundary on SAP-controlled compute with resource-group separation for multi-tenant isolation.
- **Co-location latency.** Co-locating the voice agent and the model serving layer removes a full network round-trip from every inference call.
- **Reuse across agents.** Vocabulary boosting, pronunciation dictionaries and fine-tuned weights built for one voice agent are shared across the entire agent fleet. With a third-party hosted model, customizations are scoped to a single integration.
- **KV cache efficiency.** Self-hosted inference shares KV cache across concurrent sessions. For deployments where many users share common system prompts, context prefixes or grounding data, this compounds into meaningful compute savings.

SAP AI Core serves supported open speech models within the tenant boundary, eliminating third-party data egress. NVIDIA Nemotron ASR and NVIDIA Magpie TTS Multilingual demonstrate this managed inference approach through NVIDIA NIM, without requiring customers to maintain model-serving infrastructure.

## The enterprise vocabulary gap

General-purpose speech models are trained on broad datasets, while enterprise vocabulary is narrow, specialized and often organization-specific. SAP terminology contains abbreviations that resemble noise to a general model, product names with precise pronunciations and industry jargon that changes by vertical. Terms such as SE38, ATC and BAPI are not recognized correctly by general-purpose models.

Accuracy matters at both ends of the pipeline. If speech-to-text transcribes a transaction code incorrectly, the large language model reasons from faulty input and downstream actions may be affected. If text-to-speech mispronounces a familiar business term, users lose confidence in the assistant.

NVIDIA Nemotron ASR and NVIDIA Magpie TTS Multilingual demonstrate speech-serving capabilities that address both ends of the pipeline without retraining. NVIDIA Nemotron ASR supports vocabulary boosting and custom pronunciation through lexicon mapping. NVIDIA Magpie TTS Multilingual supports SSML controls including phoneme tags for exact phonetic pronunciation and custom pronunciation dictionaries at the grapheme-to-phoneme level.

## Production failure modes

Controlled environments hide failure modes that surface when real users arrive. Each failure mode has a corresponding mitigation in the cascade.

- **False positives in detection.** Background noise from a factory floor, moving car or open-plan office triggers speech detection and interrupts the agent mid-response. Layered detection addresses this, with a lightweight Voice Activity Detection first pass and semantic turn detection as the gate.
- **Agent timeouts.** When a backend tool call exceeds the latency budget, the user hears silence, which reads as a dropped call. The mitigation is streaming meaningful intermediate updates grounded in what the backend has returned, rather than generic fillers.
- **Insufficient offline evaluation.** Curated test sets do not capture distracted users, non-native speakers or operators under fatigue. An automated evaluation loop feeds production transcripts into a large-language-model-as-judge pipeline with a human in the loop, measuring quality continuously against real interactions.

## Services and Components

- [SAP AI Core](https://discovery-center.cloud.sap/serviceCatalog/1f756a52-8968-4ec4-92d0-f9bddf552ea3)
- [LiveKit](https://livekit.io/)
- [NVIDIA Nemotron](https://developer.nvidia.com/nemotron)
- [NVIDIA NIM](https://www.nvidia.com/en-us/ai/)

## Resources

- [SAP AI Core documentation](https://help.sap.com/docs/ai-core)
- [SAP Road Map Explorer](https://roadmaps.sap.com/)
- [LiveKit documentation](https://docs.livekit.io/)
- [NVIDIA NIM](https://www.nvidia.com/en-us/ai/)
