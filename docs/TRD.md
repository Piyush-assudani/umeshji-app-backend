# Technical Requirements & Architecture (TRD) — Umesh Soni

## 1. Tech Stack
- **Backend**: Node.js, Express, Socket.io (WebSocket transport, stateless), MongoDB (Mongoose with connection pooling `maxPoolSize: 50`), optional Redis adapter/cache (in-memory fallback).
- **Frontend**: Flutter (Android, iOS, Web) with Provider state management, Dio HTTP client (exponential backoff + idempotency keys), `flutter_secure_storage`, `cryptography` (E2EE), `SharedPreferences` (offline-first cache).
- **Media**: Server-side `sharp` + `file-type` magic-byte verification, EXIF stripping, WebP conversion (`1600px` main + `400px` thumb).

## 2. Security & Scalability
- **Stateless Auth**: Short-lived JWT access tokens + rotating bcrypt-hashed refresh tokens.
- **RBAC**: `Role`, `Permission`, `RolePermission` collections + per-user permission overrides, cached in-memory/Redis.
- **Abuse Protection**: Global, auth, upload, and interaction rate limiters; automatic temporary IP ban on repeated 429s; admin-controlled `BlockedDevice` (`x-device-id`) and `BlockedIp`.
- **Concurrency & Idempotency**: Atomic `findOneAndUpdate` for likes; `Idempotency-Key` header backed by TTL `IdempotencyKey` collection.
- **Error Tracking**: `ErrorLog` collection (30-day TTL) + `unhandledRejection` / `uncaughtException` hooks.
- **Backups**: `npm run backup` (`scripts/backup.js`) with 7-day retention + `/api/admin/backup` admin export.
