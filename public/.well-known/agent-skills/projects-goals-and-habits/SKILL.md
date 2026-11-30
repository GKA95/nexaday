---
title: "Projects, Goals, Weekday Habit Streaks & Customizable Templates"
description: "Track milestone-driven projects with real completion percentages, multi-timeframe goals, weekday habit streaks, and customizable workflow templates including one-click setting of a default template and reverting back to it."
canonical: "https://nexaday.app/.well-known/agent-skills/projects-goals-and-habits/SKILL.md"
last-updated: "2026-11-30"
---

# Projects, Goals, Weekday Habit Streaks & Customizable Templates

## Overview
Connect daily execution to long-term projects, measurable goals, consistent habits, and reusable workspace templates.

## Capabilities
- Projects with status tracking, objectives, and real task-derived progress percentages.
- Multi-timeframe Goals with numeric target/current progress tracking.
- Habit tracker with weekday streak continuity.
- Apply curated starter templates, save a preferred **Default Template**, and revert back to your default or previous setup anytime while preserving manually created items.

## Related Endpoints
- `GET /api/productivity/projects`, `GET /api/productivity/goals`, `GET /api/productivity/habits`
- `GET /api/productivity/templates/state` — Inspect active, previous, and default template state
- `POST /api/productivity/templates/apply/:id` — Apply a workspace template
- `POST /api/productivity/templates/default` — Save default template
- `POST /api/productivity/templates/revert-default` — Revert back to default template
