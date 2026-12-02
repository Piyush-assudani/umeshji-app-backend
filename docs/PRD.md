# Product Requirements Document (PRD) — Umesh Soni

## 1. Overview
**Umesh Soni** is a lightweight, high-reliability community & leader-connect platform (Android, iOS, and Web) with an end-to-end encrypted (E2EE) messaging layer, 24-hour story campaigns, public feed, and an office/visitor CRM.

## 2. Core User Roles (RBAC)
- **admin** (Master Admins: `umeshsoni`, `piyushassudani`): Full control over posts, 24h stories, users, roles, device/IP blocking, signup notification toggle, CRM, moderation, and DB backups.
- **manager**: Can publish posts/stories, manage visitor CRM, moderate reports, chat/group.
- **moderator**: Can moderate reports, chat/group, comment.
- **member**: Approved community member with E2EE 1-on-1 chat & secret group access.
- **viewer**: Default signup role; can view public feed, stories, and leader profile, and comment.

## 3. Key Features
1. **Username/Email + Password Auth** (no third-party OAuth lock-in) with DPDP Act 2023 consent.
2. **Public Feed & 24h Stories Campaign** with real-time Socket.io updates and WebP media optimization.
3. **E2EE Direct Chat & Secret Group** (X25519 + HKDF + AES-256-GCM; server stores ciphertext only).
4. **Admin Office**: Role-wise user creation, granular permissions, device-level & IP-level blocking, signup notification toggle, Visitor CRM, and moderation reports.
5. **Offline-First & Cross-Platform**: Local cache for feed/stories/profile, responsive layout for mobile & browser.
