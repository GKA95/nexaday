---
title: "Daily Work Planner & Hourly Time-Blocking Calendar"
description: "Organize daily work with Top 3 daily priorities, custom estimated time controls, exact AM/PM calendar scheduling, automatic overlap conflict detection, event locations, and standard .ics calendar export."
canonical: "https://nexaday.app/.well-known/agent-skills/daily-work-planner/SKILL.md"
last-updated: "2026-11-30"
---

# Daily Work Planner & Hourly Time-Blocking Calendar

## Overview
NexaDay (Nexa) unifies daily work prioritization and calendar time blocking in one fast workspace.

## Capabilities
- Pin and manage **Top 3 Daily Priorities** and today's primary win objective.
- Schedule tasks and calendar events with exact **12-hour AM/PM** start/end times and optional **event locations**.
- Detect overlapping schedule blocks automatically before saving.
- Clear or customize estimated task durations freely.
- Export schedules to standard **iCalendar (.ics)** format.

## Related Endpoints
- `GET /api/productivity/calendar` — List calendar blocks
- `POST /api/productivity/calendar` — Create a time-blocked event
- `DELETE /api/productivity/calendar/:id` — Remove an event
- `GET /api/productivity/exports/ics` — Export calendar as `.ics`
