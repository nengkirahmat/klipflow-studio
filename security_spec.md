# Security Specification — Klipflow Studio RBAC & AI Profiles

## 1. Data Invariants
1. A non-admin user can only create their own `/users/{uid}` document with `role == 'user'`, `isActive == true`, and `uid == request.auth.uid`, and `email_verified == true`.
2. Regular users cannot escalate their `role`, reactivate their own `isActive` flag, or alter their own `quotaTokensPerDay` / `quotaAiJobsPerDay`.
3. Only verified admins (`isRootAdmin()` for `nengkirahmat@gmail.com` with `email_verified == true` OR `/admins/{request.auth.uid}` existence) may mutate `/admins/{uid}`, `/aiProfiles/{profileId}`, `/serverConfig/{configId}`, or other users' roles/quotas/active status.
4. No raw API key or secret string is ever stored in Firestore or exposed in client-side fields; `AiProfile.apiKeyEnvVar` is restricted to `['GEMINI_API_KEY', 'OPENAI_API_KEY', 'CUSTOM_AI_API_KEY', 'NONE']`.
5. Server-provided timestamps (`request.time`) are mandatory on `createdAt` and `updatedAt` fields.
6. Every document ID path variable is validated against `^[a-zA-Z0-9_-]+$` (`<= 128` chars) and every string/list size is bounded.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read or write on `/users/{uid}`, `/aiProfiles/{id}`, `/serverConfig/limits`, `/usageLogs/{id}`.
2. Self-registration on `/users/{uid}` with `role: 'admin'` by a non-root user.
3. Self-registration on `/users/{uid}` with `email_verified == false`.
4. User update on `/users/{uid}` attempting to add a shadow field (`isVerified: true`).
5. User update on `/users/{uid}` attempting to change `role` from `'user'` to `'admin'` or `quotaAiJobsPerDay` to `999999`.
6. User update on `/users/{uid}` attempting to spoof `uid` or `email` or `createdAt` immutability.
7. Non-admin `get` or `list` on another user's `/users/{otherUid}` document (PII isolation).
8. Non-admin write (`create`, `update`, `delete`) on `/aiProfiles/{profileId}`.
9. Non-admin write on `/serverConfig/limits` or `/admins/{uid}`.
10. `AiProfile` write injecting arbitrary `apiKeyEnvVar: 'AWS_SECRET_ACCESS_KEY'` or an invalid `provider`.
11. Document ID path poisoning (`users/..%2Fadmin` or >128 char ID) or oversized `availableModels` list (>30 items).
12. `UsageLog` create spoofing `uid` to another user's UID or client-faked `createdAt` != `request.time`.
