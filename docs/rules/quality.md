# Config, code quality, change safety

> Part of the rules contract (sections 16, 18, 20 of the former single `role.md`). Section numbers are kept so existing `role.md §N` references still resolve. Start from `core.md`.

---

## 16. Configuration and Secrets Management

1. **Environment Variables**: All environment-dependent values MUST be retrieved using `@nestjs/config` (`ConfigService`) or typed config abstractions.
2. **Never Hardcode Secrets**:
   - Database credentials (`DATABASE_URL`)
   - JWT secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`)
   - Redis connection (`REDIS_URL`, may include the password)
   - API keys and tokens
3. **Strict Validation**: Critical configurations MUST use `configService.getOrThrow<string>('KEY')` on startup to fail fast if variables are missing.

---

---

## 18. TypeScript and Code Quality Standards

* **Strict TypeScript**: Strict mode is enabled (`strict: true`, `noImplicitAny: true`).
* **No `any` — enforced**: `typescript/no-explicit-any` is an **error** in `oxlint.json` (`npm run lint` fails), for `src/` and `test/`. Use generics, `unknown` with type guards, or Prisma generated types (`Prisma.XGetPayload`, `satisfies Prisma.XInclude`). The Prisma client in repositories is typed (`DbClient` = `Prisma.TransactionClient`); never cast it. The only exception is the HTTP response default of the e2e client (`test/scenario/support/client.ts`, a single override in `oxlint.json`).
* **No suppression comments**: `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` are forbidden (`typescript/ban-ts-comment` is an error). Fix the type instead.
* **Tests**: behavior is tested end to end on a real database (`test/scenario/`), never with mocked repositories or a mocked Prisma. Unit tests are for pure logic only (rules, formatters, builders given plain data).
* **Explicit Return Types**: Public service and repository methods SHOULD have explicit return types.
* **Linting & Formatting**: Code MUST pass `npm run lint` (`oxlint`) and `npm run format` (`prettier`).
* **No Compiler Suppression**: Do not use `@ts-ignore` or `@ts-nocheck` to bypass compilation or type-checking errors.

---

---

## 20. Change Safety Invariant

> **Primary Engineering Mandate**:  
> A modification in one feature MUST NOT unexpectedly alter or break the behavior of unrelated features.

### Guidelines for Change Safety:
* Before modifying shared infrastructure (`src/common/`, `src/context/`, `src/database/`), inspect all consumer modules.
* Run existing automated unit and e2e test suites (`npm run test`, `npm run test:e2e`, `npm run test:scenario`) to verify that modifications do not regress system functionality.
* Avoid global mutable state or side effects outside the request's `AsyncLocalStorage` scope.

---
