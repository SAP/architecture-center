---
id: id-ra0041
slug: /ref-arch/1e187151f0
sidebar_position: 410
sidebar_custom_props:
  category_index:
    - ai
title: Enterprise Voice Agents on SAP AI Core
description: >-
  An enterprise voice agent architecture connecting real-time audio, modular
  speech inference on SAP AI Core and governed business actions, with design
  considerations for latency, safety and resilience.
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
  date: 2026-12-04
---

# Enterprise Voice Agents on SAP AI Core

Enterprise voice agents connect spoken requests to business capabilities under variable network conditions, specialized terminology and enterprise security requirements. Production conversations require coordinated audio transport, speech recognition, reasoning and speech synthesis, with explicit controls for turn-taking and authorized business execution. Response latency, recognition accuracy and operation status determine the reliability of the interaction.

The architecture combines real-time audio transport, a modular voice agent runtime and a target inference boundary on SAP AI Core. Authorized tools and optional agent delegation connect the conversation to enterprise systems.

## Architecture

```mermaid
flowchart LR
    subgraph EDGE["Real-Time Edge"]
        CL["Voice Client<br/>Microphone and Speaker"]
        MEDIA["Real-Time Media Layer<br/>WebRTC transport"]
    end

    subgraph AGENT["Voice Agent Runtime"]
        direction TB
        VAD["Voice Activity and<br/>Turn Detection"]
        ORCH["Agent Orchestration<br/>context, LLM calls, tools"]
        PLAY["Streaming and<br/>Playback Control"]
    end

    subgraph AICORE["SAP AI Core<br/>Target inference boundary"]
        direction TB
        STT["Speech-to-Text"]
        LLM["LLM Inference<br/>via Generative AI Hub"]
        TTS["Text-to-Speech"]
    end

    ISUITE["SAP Integration Suite<br/>A2A mediation<br/>security, traffic, QoS"]
    JOULE["SAP Agent Delegation<br/>Joule and Autonomous Suite<br/>via SAP Agent Gateway"]
    ES["Enterprise Access<br/>Authorized tools and APIs"]

    EDGE ~~~ AGENT ~~~ AICORE

    CL -- "audio in" --> MEDIA
    MEDIA -- "audio stream" --> VAD
    VAD -- "speech audio" --> STT
    STT -- "transcript" --> ORCH
    ORCH -- "prompt and tools" --> LLM
    LLM -- "response or tool call" --> ORCH
    ORCH -- "response text" --> TTS
    TTS -- "synthesized audio" --> PLAY
    PLAY -- "playback" --> MEDIA
    MEDIA -- "audio out" --> CL
    ORCH -- "authorized tool calls and results" --> ES
    ORCH -. "A2A request and result" .-> ISUITE
    ISUITE -. "mediated A2A" .-> JOULE
    JOULE -. "business capability access" .-> ES

    classDef sap fill:#EBF8FF,stroke:#0070F2,stroke-width:1px,color:#000,font-size:13px,font-family:72
    classDef edge fill:#F5F6F7,stroke:#475E75,stroke-width:1px,color:#000,font-size:13px,font-family:72
    classDef data fill:#66B2FF,stroke:#006EAF,stroke-width:1px,color:#000,font-size:13px,font-family:72
    class CL,MEDIA edge
    class VAD,ORCH,PLAY,STT,LLM,TTS,ISUITE,JOULE sap
    class ES data
```

### Voice client and real-time media

- **Voice Client:** The client captures microphone input, publishes an audio stream and plays the returned speech as audio becomes available. Transcript display, visual confirmation and a text alternative support verification of consequential actions and continuity when speech is unsuitable.
- **Real-Time Media Layer:** WebRTC carries bidirectional audio between the client and voice agent runtime, with media handling for jitter and packet loss. The implementation example uses LiveKit for this transport layer. Media-session handling remains separate from conversation state and business execution.

### Voice agent runtime

The runtime owns the conversation session and coordinates the cascading pipeline: speech-to-text, large language model reasoning with tool calls and text-to-speech. LiveKit Agents provides the implementation example for the runtime framework, with plugins connecting the pipeline to model services. A custom speech-inference plugin provides the integration point for the target SAP AI Core endpoints. The runtime selects language settings, applies supported enterprise-vocabulary controls and adapts streaming behavior to the selected model and endpoint.

- **Voice Activity and Turn Detection:** Acoustic voice activity detection identifies speech and silence; semantic turn detection assesses whether the spoken thought is complete. Silero VAD and LiveKit turn detection provide implementation examples. These signals govern response timing and interruption handling, with separate controls for ending a user turn and yielding during playback.
- **Conversation and Agent Orchestration:** The orchestration layer maintains conversation history, supplies instructions and tool definitions to the language model and incorporates returned business results into subsequent reasoning. Business logic is encapsulated within the runtime, while tool calls and agent delegation cross explicit authorization boundaries.
- **Streaming and Playback Control:** Model adapters exchange audio, transcripts, response text and synthesized audio with the corresponding pipeline stages. The runtime schedules playback and handles interruptions, keeping conversation history aligned with the response actually delivered. Cancellation of generation or playback remains separate from cancellation of a business operation.

### Inference on SAP AI Core

SAP AI Core forms the target inference boundary, with language model access through SAP Generative AI Hub and planned speech-to-text and text-to-speech model support. Conversation state, turn-taking and business orchestration remain in the voice agent runtime. Model-specific adapters isolate inference interfaces from conversation logic.

- **Speech-to-Text:** Speech recognition converts incoming speech into transcripts for turn detection and reasoning. The adapter exposes partial and final transcripts where the selected endpoint supports streaming recognition. NVIDIA Nemotron ASR provides the speech-to-text implementation example.
- **Language Model Inference:** SAP Generative AI Hub provides the target reasoning path for request interpretation, tool selection and response generation. The inference interface accepts the runtime's conversation context and tool schemas and returns generated text or tool-call requests.
- **Inference Orchestration:** Where the use case requires chaining multiple model calls, this reference architecture recommends SAP Generative AI Hub orchestration. The orchestration layer composes prompt instructions, user input and grounding context into each model request and applies centralized templating, grounding, data masking and I/O filtering as governance at the inference boundary.
- **Text-to-Speech:** Speech synthesis converts response text into audio for playback. The adapter submits incremental text or sentence-sized segments and returns audio as the selected endpoint makes it available. NVIDIA Magpie TTS Multilingual provides the text-to-speech implementation example.

### Business integration and execution

- **A2A Mediation:** SAP Integration Suite positions in front of the SAP Agent Gateway to mediate agent-to-agent interactions across organizational and platform boundaries. It applies centralized security policy, traffic management, protocol and payload mediation, and observability on the A2A path. Delivery and recovery guarantees depend on the adapters and protocols in use rather than the A2A protocol alone.
- **SAP Agent Delegation:** Optional delegation through SAP Agent Gateway reuses available SAP agents in Joule and the Autonomous Suite with predefined business logic and SAP system integrations. The delegation boundary defines identity propagation, relevant context, request routing and result handling. The delegated agent handles its business capability and returns the result to the voice runtime.
- **Enterprise Access:** Authorized tools and APIs expose business capabilities with explicit input schemas, argument validation and execution-time access checks. Direct execution and delegated execution have one owner per request, with confirmation policies for consequential actions. The execution layer records business results and operation status for subsequent turns and recovery.

## Flow

1. **Audio Capture:** An authenticated client publishes microphone audio over WebRTC through the media layer to the voice agent runtime.
2. **Speech Recognition:** The speech-to-text adapter forwards incoming audio to the recognition endpoint. Partial and final transcripts feed conversation processing where supported by the endpoint.
3. **Turn Completion:** Acoustic speech and silence signals combine with semantic turn detection to determine when the runtime starts responding.
4. **Request Interpretation:** The orchestration layer sends the transcript, relevant conversation history and tool definitions to language model inference. The model returns a clarification, response text or a tool-call request.
5. **Business Execution:** The runtime executes local business logic, invokes an authorized tool or delegates to an SAP agent through SAP Integration Suite and the SAP Agent Gateway. Business results return to the orchestration layer for further reasoning.
6. **Speech Synthesis and Playback:** Response text grounded in the business result passes to the text-to-speech adapter incrementally or in sentence-sized segments. Returned audio streams through the media layer to the client before the full response completes where supported.
7. **Session Continuity:** The runtime updates conversation context, delivered-response history and action status for the next turn. After reconnection, it checks completed operations before retrying a request.

## Design Considerations

### Agent and conversation design

A voice persona defines response length, tone and clarification behavior. Specialized agents divide business capabilities along explicit responsibility boundaries, with handoffs transferring relevant context, authorization scope and pending-action status. Turn-taking policies account for silence, incomplete phrases and interruptions.

### A2A connectivity and mediation

Hybrid landscapes connect the voice agent to SAP and non-SAP agentic platforms over agent-to-agent interaction. SAP Integration Suite positions in front of the SAP Agent Gateway to address cross-cutting concerns on this path: authentication, authorization, rate limiting and quotas enforced centrally, with load balancing, routing and payload mediation for interoperability across heterogeneous platforms.

Delivery semantics depend on the integration path rather than the A2A protocol. Persistence, retry, acknowledgment, duplicate handling and ordering follow the adapters and protocols actually used, and exactly-once business processing requires appropriate receiver behavior. Event-driven messaging decouples inter-agent interactions, with the delivery and recovery guarantees of the chosen broker and adapters specified and tested. Monitoring and reporting across this layer provide visibility into agent usage, performance trends and inter-agent traffic for compliance and operational governance.

### Managed inference on SAP AI Core

Voice streams carry tone, pace and stress patterns with potential biometric significance. Applicable privacy obligations depend on jurisdiction and the use of voice data for identification. Tenant-hosted speech inference places audio processing on controlled compute; residency and isolation requirements apply to each service in the deployment.

A shared inference layer centralizes vocabulary configurations, pronunciation dictionaries and fine-tuned weights for reuse across agents. Serving stacks with cross-session key-value cache reuse reduce repeated computation for common language model prompts and context prefixes.

### Cascade and speech-to-speech

The cascade provides separate intervention points for recognition, reasoning and synthesis, supporting stage-level evaluation and terminology controls. An integrated speech-to-speech model combines audio understanding and response generation, shortening the processing path while reducing stage-level control. Selection depends on tool integration, interruption behavior, terminology control and the evidence available for evaluating business outcomes. Selection also depends on whether the model's context window accommodates long conversations and verbose tool results from procurement or ERP systems.

Custom vocabulary addresses transaction codes, abbreviations and industry terminology. Domain-specific test sets include SAP terms such as SE38, ATC and BAPI, which general-purpose models often transcribe incorrectly. Recognition errors affect downstream reasoning, while pronunciation errors affect spoken comprehension.

Vocabulary boosting and pronunciation dictionaries apply at the speech-to-text and text-to-speech stages without retraining the base model. The selected model determines which streaming, vocabulary and pronunciation controls are available. Configured lexicons and pronunciation rules are versioned and evaluated per model and language, and ambiguous identifiers require clarification before business execution.

### Performance and latency

Time to First Audio measures the interval from the end of a user turn to the first audible response. The budget combines speech-to-text final-transcript latency, language model time to first token, text-to-speech time to first byte and endpointing with orchestration overhead.

Stage-level timing identifies the largest contributors to response latency. In the internal baseline, speech-to-text compute took approximately 300 milliseconds, while language model first-token latency ranged from 0.9 to 1.7 seconds. Tool-call duration and model routing therefore provide priority areas for optimization in that measured configuration.

Streaming text into speech synthesis and starting playback before generation completes reduce the delay to the first audible response. Inference services, enterprise services and databases may be distributed across zones and regions. Co-locating the voice agent runtime in the same region as the inference, service and data layers it depends on reduces network transit time on both model requests and business operations.

### Security and safety

The session binds client identity to a scoped business authorization context. Tools enforce access at execution time, independently of model-generated arguments. Audio, transcripts, conversation state and telemetry have explicit retention and access policies.

End-to-end residency depends on the media layer, runtime, speech models and delegated services. Each component's processing location and data-handling contract form part of the deployment boundary.

Spoken instructions and tool-returned content remain untrusted inputs. Allowlisted operations, argument validation and explicit approval protect consequential actions. Sensitive information is excluded from routine telemetry, and evaluation datasets follow the same data-handling controls as production conversations.

### Evaluation and observability

Evaluation covers transcription, domain terminology, intent resolution, tool selection and final business state. Audio scenarios exercise background noise, accents, silence, interruptions and pronunciation. Model changes are assessed against the same representative scenarios, with human review for high-impact outcomes. Transcript-only evaluation leaves audio and turn-taking behavior unmeasured.

Session-correlated telemetry records stage timing, turn-detection decisions, model errors, handoffs and tool outcomes. Separate metrics track recognition quality, response latency and business completion. Diagnostic records distinguish an executed action from successful audio delivery, while redaction limits exposure of conversation content.

### Reliability and resilience

Provider timeouts, bounded retries and fallback policies constrain dependency failures. Speech-model switching requires compatible interfaces, acceptable terminology accuracy and equivalent data-handling controls. Fallback evaluation includes availability, accuracy, latency and residency. Switching during a turn requires an explicit state-recovery policy.

Business operations use idempotency or reconciliation where supported. Reconnection restores session context and checks action status before repeating a request. Channel rollout validates microphone permissions, audio routing, interrupted sessions and a text alternative.

:::info Disclaimer
Dedicated speech-to-text and text-to-speech models are planned for SAP AI Core. Speech-capable models that accept and produce audio directly are currently supported. Refer to SAP Road Map Explorer and the relevant service documentation for current availability.
:::

## Services and Components

- [SAP AI Core](https://discovery-center.cloud.sap/serviceCatalog/1f756a52-8968-4ec4-92d0-f9bddf552ea3)
- [SAP Generative AI Hub](https://help.sap.com/docs/ai-launchpad/sap-ai-launchpad/generative-ai-hub)
- [SAP Agent Gateway](https://help.sap.com/docs/CROSS_DOMAIN_AGENTS/4d8be6737cf24797bf753cbcc6e2288f/c8fd0360422243ea91d017f880aca851.html)
- [SAP Integration Suite](https://help.sap.com/docs/integration-suite)
- [LiveKit](https://livekit.io/)
- [NVIDIA Nemotron](https://developer.nvidia.com/nemotron)
- [NVIDIA NIM](https://www.nvidia.com/en-us/ai/)

## Resources

- [SAP AI Core documentation](https://help.sap.com/docs/ai-core)
- [SAP Generative AI Hub documentation](https://help.sap.com/docs/ai-launchpad/sap-ai-launchpad/generative-ai-hub)
- [SAP Agent Gateway documentation](https://help.sap.com/docs/CROSS_DOMAIN_AGENTS/4d8be6737cf24797bf753cbcc6e2288f/c8fd0360422243ea91d017f880aca851.html)
- [SAP Road Map Explorer](https://roadmaps.sap.com/)
- [LiveKit](https://docs.livekit.io/)
- [NVIDIA NIM](https://www.nvidia.com/en-us/ai/)

## Related Missions

- [Integrating Joule Agents into Your Ecosystem (Inbound A2A)](https://architecture.learning.sap.com/docs/ref-arch/fe0d1d)
- [A2A and MCP for AI Agent Interoperability at SAP](https://architecture.learning.sap.com/docs/ref-arch/76ec36)
