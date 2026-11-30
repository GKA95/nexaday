---
title: "Pomodoro Focus Mode & Full-Screen Distraction Lock"
description: "Run timestamp-persistent Pomodoro focus and break timers with an optional full-screen Focus Lock overlay on mobile and desktop that prevents workspace navigation and distractions until the scheduled focus session completes."
canonical: "https://nexaday.app/.well-known/agent-skills/focus-mode-and-distraction-lock/SKILL.md"
last-updated: "2026-11-30"
---

# Pomodoro Focus Mode & Full-Screen Distraction Lock

## Overview
Protect deep work on mobile phones and desktop browsers with persistent focus sessions.

## Capabilities
- Configurable focus and break durations linked directly to active tasks.
- **Timestamp-based timer persistence** that remains accurate even when tabs sleep or the device locks.
- Optional **Focus Lock** full-screen overlay that locks the interface on Android, iOS, and desktop until the countdown finishes.

## Related Endpoints
- `GET /api/productivity/focus` — List completed and active focus sessions
- `POST /api/productivity/focus` — Record a focus session
