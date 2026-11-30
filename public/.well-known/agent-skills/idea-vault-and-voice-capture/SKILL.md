---
title: "3-Second Idea Vault, Voice Harmonics & AI Blueprint Elaboration"
description: "Capture spontaneous ideas in under 3 seconds by text or voice with live harmonic spectrum visualization, score feasibility and impact across 13 categories, elaborate ideas into structured blueprints via Gemini AI, and convert any idea into a Project, Task, Goal, or Calendar block in one click."
canonical: "https://nexaday.app/.well-known/agent-skills/idea-vault-and-voice-capture/SKILL.md"
last-updated: "2026-11-30"
---

# 3-Second Idea Vault, Voice Harmonics & AI Blueprint Elaboration

## Overview
Never lose a spontaneous thought—capture immediately and turn raw sparks into structured execution.

## Capabilities
- Instant 3-second text or **voice dictation** with real-time harmonic waveform feedback.
- Auto-saved local drafts so in-progress thoughts are never lost offline.
- Rate feasibility and impact across 13 categories and organize across maturity stages.
- Run **Elaborate with AI** to generate problem statements, proposed solutions, target audience, risks, validation questions, and sequential action steps.
- Convert any idea directly into **Projects**, **Tasks**, **Goals**, or **Calendar blocks** while preserving the original idea record.

## Related Endpoints
- `GET /api/productivity/ideas` — List captured ideas
- `POST /api/productivity/ideas` — Capture a new idea
- `POST /api/productivity/ideas/:id/convert` — Convert idea into task/project/goal/event
- `POST /api/ai/generate` — Run privacy-guarded AI elaboration (`operationType: "idea_development"`)
