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
hide_table_of_contents: false
hide_title: false
toc_min_heading_level: 2
toc_max_heading_level: 4
draft: true
unlisted: false
contributors:
  - anujag24
  - seeobjectively
  - guilherme-segantini
  - meena
  - mponce
last_update:
  author: guilherme-segantini
  date: 2026-12-10
---

:::info Disclaimer
The cascading pattern in this reference architecture describes a target state. Dedicated speech-to-text and text-to-speech models, including the examples named in this reference architecture, are planned as SAP-managed models on SAP AI Core. Speech-to-speech models that accept and produce audio directly are currently supported, as outlined in [Cascade and speech-to-speech](#cascade-and-speech-to-speech). Refer to SAP Road Map Explorer and the relevant service documentation for current availability.
:::

Enterprise voice agents connect spoken requests to business capabilities under variable network conditions, specialized terminology and enterprise security requirements. Production conversations require coordinated audio transport, speech recognition, reasoning and speech synthesis, with explicit controls for turn-taking and authorized business execution. Response latency, recognition accuracy and operation status determine the reliability of the interaction.

For enterprise architects, the architecture combines real-time audio transport from Joule as the voice client, a voice agent runtime and a target inference boundary on SAP AI Core. Authorized tools connect the conversation to enterprise systems. Telephony over SIP and PSTN, contact-center integration including IVR and a complete runtime blueprint for native speech-to-speech models remain out of scope.

## Architecture

![drawio](drawio/cascading-voice-pipeline.drawio)

### Voice client and real-time media

- **Voice Client:** Joule provides the voice client. After the user grants permission for microphone and audio use, the client captures microphone input, publishes an audio stream to the voice agent runtime and plays the returned speech as audio becomes available. Transcript display, visual confirmation and a text alternative support verification of consequential actions and continuity when speech is unsuitable.
- **Real-Time Media Layer:** The client connects to the media layer of the managed voice agent runtime over WebRTC, which carries bidirectional audio with media handling for jitter and packet loss. The implementation example uses LiveKit for this transport layer. Media-session handling remains separate from conversation state and business execution.
- **Data and Control Channel:** WebRTC data channels in the media session carry transcripts synchronized with playback, text-mode turns, confirmation prompts and approvals between the client and voice agent runtime. Session attributes carry control settings, which take effect on the next user turn.

### Voice agent runtime

The voice runtime owns the conversation session and coordinates the cascading pipeline: speech-to-text, large language model reasoning with tool calls and text-to-speech. LiveKit provides the infrastructure for the runtime framework, with plugins connecting the pipeline to model services. User language preference is used. Runtime applies supported enterprise-vocabulary controls and adapts voice streaming behavior to the selected model and endpoint.

- **Voice Activity and Turn Detection:** Acoustic voice activity detection identifies speech and silence; semantic turn detection assesses whether the spoken thought is complete. Silero VAD and LiveKit turn detection provide implementation examples. These signals govern response timing and interruption handling, with separate controls for ending a user turn and yielding during playback.
- **Conversation Orchestration:** The runtime maintains conversation history, assembles instructions, relevant history and tool definitions into each language model request and incorporates returned business results into subsequent reasoning. Templating and governance of the request apply at the inference boundary. The runtime holds only conversational and workflow logic, such as routing, input validation, confirmation state and response formatting. Authorized tools perform all business data access and state changes across explicit authorization boundaries.
- **Streaming and Playback Control:** Model adapters exchange audio, transcripts, response text and synthesized audio with the corresponding pipeline stages. The runtime schedules playback and handles interruptions, keeping conversation history aligned with the response actually delivered. Cancellation of generation or playback remains separate from cancellation of a business operation.

### Inference on SAP AI Core

SAP AI Core forms the target inference boundary. Language model access runs through SAP Generative AI Hub, and dedicated speech-to-text and text-to-speech models are planned as SAP-managed models on SAP AI Core, alongside other voice models. Conversation state, turn-taking and business coordination remain in the voice agent runtime. Model-specific adapters isolate inference interfaces from conversation logic.

- **Speech-to-Text:** Speech recognition converts incoming speech into transcripts for turn detection and reasoning. The adapter streams audio over gRPC and exposes partial and final transcripts where the selected endpoint supports streaming recognition. NVIDIA Nemotron ASR is one example of the speech-to-text models planned for SAP AI Core.
- **Language Model Inference:** SAP Generative AI Hub provides the target reasoning path for request interpretation, tool selection and response generation. The runtime reaches the model through Generative AI Hub orchestration using the SAP AI SDK, with streamed responses and tool calls. The inference interface accepts the runtime's conversation context and tool schemas and returns generated text or tool-call requests.
- **Inference Orchestration:** Every language model request passes through SAP Generative AI Hub orchestration, which forms the single governance point at the inference boundary. Generative AI Hub orchestration applies centralized templating and grounding to the runtime's request, masks and filters input before the model call and filters output as the response streams back.
- **Text-to-Speech:** Speech synthesis converts response text into audio for playback. The adapter streams incremental text or sentence-sized segments over gRPC and returns audio as the selected endpoint makes it available. NVIDIA Magpie TTS Multilingual is one example of the text-to-speech models planned for SAP AI Core.

### Business execution

- **Enterprise Access:** Authorized tools and APIs expose business capabilities with explicit input schemas, argument validation and execution-time access checks, with confirmation policies for consequential actions. The execution layer records business results and operation status for subsequent turns and recovery.

## Flow

1. **Session Setup and Capture:** After the user grants microphone and audio permission, the client connects over WebRTC to the media layer of the voice agent runtime, publishes microphone audio and opens data channels in the same session for transcripts, text input and confirmations.
2. **Speech Recognition:** The speech-to-text adapter forwards incoming audio to the recognition endpoint. Partial and final transcripts feed conversation processing and live display on the client where supported by the endpoint.
3. **Turn Completion:** Acoustic speech and silence signals combine with semantic turn detection to determine when the runtime starts responding.
4. **Request Interpretation:** The runtime sends the transcript or text-mode input, relevant conversation history and tool definitions to Generative AI Hub orchestration. Orchestration applies templating, data masking and input and output filtering around the model call and returns a clarification or response text for speech synthesis in step 7, or a tool-call request for confirmation and execution in steps 5 and 6.
5. **Action Confirmation:** For consequential actions, the runtime holds the pending action and sends a confirmation prompt over the data channel, bound to the session identity and that specific action. A rejection returns to step 4 without execution.
6. **Business Execution:** After approval, or directly for non-consequential actions, the runtime invokes the authorized tool. Business results, timeouts and failures return to step 4 as operation status, where the model generates a response or requests a further tool call.
7. **Speech Synthesis and Playback:** Response text grounded in any business results passes to the text-to-speech adapter incrementally or in sentence-sized segments. Returned audio streams through the media layer to the client before the full response completes where supported, and text-mode responses return over the data channel.
8. **Interruption Handling:** When the user speaks during playback, the runtime stops generation and playback and trims conversation history to the response actually delivered. An in-flight business operation continues independently, and its status is reported on the next turn.
9. **Session Continuity:** The runtime updates conversation context, delivered-response history and action status for the next turn. After reconnection, it checks completed operations before retrying a request.

## Design Considerations

### Agent and conversation design

A voice persona defines response length, tone and clarification behavior. Specialized agents divide business capabilities along explicit responsibility boundaries, with handoffs transferring relevant context, authorization scope and pending-action status. Turn-taking policies account for silence, incomplete phrases and interruptions.

### Managed inference on SAP AI Core

Voice streams carry tone, pace and stress patterns that support speaker identification. Applicable privacy obligations depend on jurisdiction and the use of voice data for identification. SAP-managed speech inference on SAP AI Core keeps audio processing within the SAP AI Core boundary. Residency and isolation requirements apply to each service in the deployment.

A shared inference layer centralizes vocabulary configurations, pronunciation dictionaries and fine-tuned weights for reuse across agents. Serving stacks with cross-session key-value cache reuse reduce repeated computation for common language model prompts and context prefixes.

### Cascade and speech-to-speech

The cascade provides separate intervention points for recognition, reasoning and synthesis, supporting stage-level evaluation and terminology controls. An integrated speech-to-speech model combines audio understanding and response generation, shortening the processing path while reducing stage-level control. Speech-to-speech models on SAP AI Core, such as gpt-realtime, run over a persistent WebSocket session that carries audio in both directions.

Selection depends on tool integration, interruption behavior, terminology control and the evidence available for evaluating business outcomes. Selection also depends on whether the model's context window accommodates long conversations and verbose tool results from procurement or ERP systems.

Custom vocabulary addresses transaction codes, abbreviations and industry terminology. Domain-specific test sets include SAP terms such as SE38, ATC and BAPI, which general-purpose models often transcribe incorrectly. Recognition errors affect downstream reasoning, while pronunciation errors affect spoken comprehension.

Vocabulary boosting and pronunciation dictionaries apply at the speech-to-text and text-to-speech stages without retraining the base model. The selected model determines which streaming, vocabulary and pronunciation controls are available. Configured lexicons and pronunciation rules are versioned and evaluated per model and language, and ambiguous identifiers require clarification before business execution.

### Performance and latency

Time to First Audio measures the interval from the end of a user turn to the first audible response. The budget combines speech-to-text final-transcript latency, language model time to first token, text-to-speech time to first byte and endpointing with runtime and inference orchestration overhead. Masking, filtering and grounding run on every turn, add to language model time to first token and form part of the latency budget.

Stage-level timing identifies the largest contributors to response latency. In the internal baseline, speech-to-text compute took approximately 300 milliseconds, while language model first-token latency ranged from 0.9 to 1.7 seconds. Tool-call duration and model routing therefore provide priority areas for optimization in that measured configuration.

Streaming text into speech synthesis and starting playback before generation completes reduce the delay to the first audible response. When inference services, enterprise services and databases run in different zones or regions, network transit adds latency to model requests and business operations. Co-locating the voice agent runtime in the same region as the inference, service and data layers it depends on reduces this transit time.

### Security and safety

The session binds client identity to a scoped business authorization context. Tools enforce access at execution time, independently of model-generated arguments. Audio, transcripts, conversation state and telemetry have explicit retention and access policies.

End-to-end residency depends on the media layer, runtime, speech models and enterprise services. Each component's processing location and data-handling contract form part of the deployment boundary.

Spoken instructions and tool-returned content remain untrusted inputs. Allowlisted operations, argument validation and explicit approval protect consequential actions. Sensitive information is excluded from routine telemetry, and evaluation datasets follow the same data-handling controls as production conversations. Approvals received over the data channel bind to the session identity and the specific pending action, and the runtime validates them before execution.

### Evaluation and observability

Evaluation covers transcription, domain terminology, intent resolution, tool selection and final business state. Audio scenarios exercise background noise, accents, silence, interruptions and pronunciation. Model changes are assessed against the same representative scenarios, with human review for high-impact outcomes. Transcript-only evaluation leaves audio and turn-taking behavior unmeasured.

Session-correlated telemetry records stage timing, turn-detection decisions, model errors, handoffs and tool outcomes. Separate metrics track recognition quality, response latency and business completion. Diagnostic records distinguish an executed action from successful audio delivery, while redaction limits exposure of conversation content.

### Reliability and resilience

Provider timeouts, bounded retries and fallback policies constrain dependency failures, and model timeouts or errors produce a recovery response in place of silence. Speech-model switching requires compatible interfaces, acceptable terminology accuracy and equivalent data-handling controls. Fallback evaluation includes availability, accuracy, latency and residency. Switching during a turn requires an explicit state-recovery policy.

Business operations use idempotency or reconciliation where supported. Reconnection restores session context and checks action status before repeating a request. Channel rollout validates microphone permissions, audio routing, interrupted sessions and a text alternative.

## Services and Components

- [SAP AI Core](https://discovery-center.cloud.sap/serviceCatalog/1f756a52-8968-4ec4-92d0-f9bddf552ea3)
- [SAP Generative AI Hub](https://help.sap.com/docs/ai-launchpad/sap-ai-launchpad/generative-ai-hub)

## Resources

- [LiveKit](https://livekit.io/)
- [SAP Road Map Explorer](https://roadmaps.sap.com/)
