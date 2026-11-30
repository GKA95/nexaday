---
title: "Smart Task Manager & Local Device Alarms"
description: "Create and track tasks in List, Kanban, or Calendar views with priority levels (Critical, High, Medium, Low), subtasks, recurring rules, exact AM/PM scheduled perform times, and local browser/PWA notification alarms."
canonical: "https://nexaday.app/.well-known/agent-skills/smart-task-management/SKILL.md"
last-updated: "2026-11-30"
---

# Smart Task Manager & Local Device Alarms

## Overview
Manage actionable tasks with full offline resilience and exact-time local reminders.

## Capabilities
- Switch seamlessly between **List**, **Kanban**, and **Calendar** views.
- Set exact perform times (12h AM/PM), due dates, custom estimated minutes, and recurrence patterns.
- Trigger **local device alarms and web notifications** at each task's scheduled time with custom audio chimes and vibration alerts.
- Capture tasks by typing or **voice dictation with live Web Audio harmonic visuals**.

## Related Endpoints
- `GET /api/productivity/tasks` — Fetch workspace tasks
- `POST /api/productivity/tasks` — Create task with optional scheduled time and priority
- `PATCH /api/productivity/tasks/:id` — Update task status, time, subtasks, or completion
- `DELETE /api/productivity/tasks/:id` — Soft-delete task
