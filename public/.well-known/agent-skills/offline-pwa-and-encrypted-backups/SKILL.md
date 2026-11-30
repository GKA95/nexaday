---
title: "Offline-First PWA Sync & AES-GCM Encrypted Backups"
description: "Install NexaDay on Android, iOS, or Desktop as an offline-capable Progressive Web App powered by IndexedDB caching, live offline sync status detection, and client-side AES-GCM encrypted JSON, CSV, and .ics backups."
canonical: "https://nexaday.app/.well-known/agent-skills/offline-pwa-and-encrypted-backups/SKILL.md"
last-updated: "2026-11-30"
---

# Offline-First PWA Sync & AES-GCM Encrypted Backups

## Overview
Work reliably with or without internet access and keep full ownership of your data.

## Capabilities
- Installable PWA across Android Chrome, iOS Safari, Edge, and Chrome.
- Local **IndexedDB** persistence with automatic background sync and live offline/online status indication.
- Passphrase-protected **AES-GCM encrypted JSON** backup export and restore, plus plain **CSV** and **.ics** exports.

## Related Endpoints
- `GET /api/productivity/exports/json` — Full structured workspace JSON export
- `GET /api/productivity/exports/csv` — Task CSV export
- `GET /api/productivity/exports/ics` — Calendar `.ics` export
