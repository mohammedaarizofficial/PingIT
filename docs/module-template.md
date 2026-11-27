# Module Brief Template

Copy this file to a per-module brief (for example `docs/modules/module-N-name.md`) before starting a module. Replace every placeholder. Leave result sections empty until real results exist.

**Rule: each module must be small enough to complete and review without loading the entire project history into Claude's context.** If a brief needs more than the relevant docs sections, the files listed below and the previous module's handover notes, split the module.

---

## Module name and number
<!-- e.g. Module N — NAME (from docs/development-plan.md) -->

## Objective
<!-- One or two sentences: what outcome this module delivers. -->

## Existing functionality and relevant files
<!-- Code and docs already present that this module builds on or touches. Use absolute or repo-relative paths. Note anything inspected before starting. -->

## Scope
<!-- What is included. -->

## Out of scope
<!-- What is explicitly excluded, including items deferred to other modules. -->

## User stories
<!-- As a <role>, I want <capability>, so that <benefit>. -->

## Frontend implementation tasks
<!-- Checklist. Mark each task INDEPENDENT or REQUIRES CONTRACT. -->
- [ ] <task> (INDEPENDENT / REQUIRES CONTRACT)

## Backend implementation tasks
<!-- Checklist. Mark each task INDEPENDENT or REQUIRES CONTRACT. -->
- [ ] <task> (INDEPENDENT / REQUIRES CONTRACT)

## API contract
<!-- Endpoints, request/response shapes, error codes, channel events. Link to the section of docs/API_SPEC.md. Contract must be agreed and documented before contract-dependent tasks start. -->

## Database changes
<!-- Migrations, tables, columns, constraints, indexes. Link to docs/DATABASE_SCHEMA.md. State reversibility. No destructive commands without approval. -->

## Security and privacy requirements
<!-- Authorization rules, BOLA/IDOR checks, validation, secrets, logging/redaction, location-privacy rules that apply. -->

## Error and edge-case handling
<!-- Failure modes, permission denial, offline, duplicates, concurrency, invalid input. -->

## Testing plan
<!-- Backend (ExUnit, ConnCase, DataCase, concurrency), mobile (Jest), physical-device tests required, other tools only if adopted. List what will be run; do not record results here. -->

## Acceptance criteria
<!-- Observable, verifiable statements. -->
- [ ] <criterion>

## Files expected to change
<!-- Expected paths. Flag anything outside the module's directory. -->

## Dependencies and blockers
<!-- Earlier modules, decisions in docs/development-plan.md "Open conflicts and decisions", external accounts/devices. -->

## Implementation agent
<!-- backend-developer / mobile-developer / main session. -->

## Review agent
<!-- code-reviewer, plus any manual review. -->

## Actual test results
<!-- Fill in only after tests are actually run: command, date, environment, result. Leave "Not run" until then. -->
Not run.

## Completion status
<!-- Not started / In progress / Blocked / Complete. "Complete" only when every acceptance criterion and the module's completion conditions in docs/development-plan.md are met and recorded. -->
Not started.

## Handover notes for the next module
<!-- What the next module needs to know: decisions made, contract changes, known issues, follow-ups, docs updated. -->
