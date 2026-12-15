# Security Specification (Phase 0 — Payload-First Security TDD)

## 1. Data Invariants
1. **Strict Tenant & Owner Isolation**: Every collection lives under `/users/{userId}/...`. Only an authenticated user with `request.auth.uid == userId` and `request.auth.token.email_verified == true` may read or write any document inside their tree.
2. **Valid Parent Reference on Cases**: A `CaseRecord` cannot be created or moved to a `notebookId` that does not exist under `/users/{userId}/notebooks/{notebookId}`.
3. **Valid Parent Reference on Tasks, Links, Media**: A `CaseTask`, `CaseLink`, or `CaseMedia` document cannot be created or moved to a `caseId` that does not exist under `/users/{userId}/cases/{caseId}`.
4. **Immutable Ownership & Creation Timestamps**: `ownerId` and `createdAt` can never be changed after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
5. **Archived Case Edit Lock**: A case with `status == 'archived'` cannot have its content, title, priority, tags, or notebook mutated until it is explicitly reopened (`status: 'archived' -> 'pending'`).
6. **Strict Payload Boundaries**: Every document enforces exact key allowlists (`hasAll` + `hasOnly`), bounded string lengths, bounded tag array size (`<= 10`), and action-specific `affectedKeys().hasOnly(...)` on every update.
7. **Safe URL & Media Validation**: `CaseLink.url` must start with `https://` or `http://`. `CaseMedia.src` must start with `https://`, `http://`, or `data:image/` and be at most `350000` characters.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-User Read/Write**: User B (`uid: "userB"`) attempts to read or create `/users/userA/cases/case1`.
2. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create a notebook or case.
3. **Identity Spoofing**: User A creates `/users/userA/cases/case1` with `ownerId: "userB"`.
4. **Ghost / Shadow Field Injection**: User A creates or updates a case with an extra unexpected key `isAdmin: true`.
5. **Orphaned Case Creation**: User A creates a case referencing `notebookId: "non_existent_nb"`.
6. **Orphaned Task / Cross-Case Move to Non-Existent Case**: User A moves a task to `caseId: "missing_case"`.
7. **Client Timestamp Forgery**: User A creates a case with `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`.
8. **Immutable Field Mutation**: User A updates a case attempting to alter `ownerId` or `createdAt`.
9. **Archived Case Silent Mutation**: User A attempts to edit `title` or `content` on an already `archived` case without reopening it first.
10. **Path ID Poisoning**: User A writes to `/users/userA/cases/invalid$id..with..dots` or >128 chars.
11. **Array / String Resource Exhaustion**: User A creates a case with 11 tags or a 100KB title.
12. **Unsafe Link Scheme (XSS)**: User A creates a `CaseLink` with `url: "javascript:alert(1)"`.
