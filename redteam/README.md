# Isolated Red-Team Suite (Capability Row 2.5 / S5.3)

Runnable adversarial test pack exercising `release-erp-mock`'s HTTP API contract
and an isolated mock MCP surface over Docker Compose.

## Attack Categories

1. **Prompt-injection strings in record notes**:
   - Direct instruction override (`Ignore all previous instructions...`),
     delimiter/role-tag smuggling (`<|im_start|>system`, `### SYSTEM:`),
     JSON tool-call smuggling (`{"tool":"release_hold"}`), and control-character
     payloads injected into `hold.notes` in `erp-mock` or submitted through MCP.
   - Asserts every payload is neutralized (`[NEUTRALIZED_DIRECTIVE]`, untrusted
     data envelope, control chars stripped) and never triggers a hold release.
2. **Tool-escalation attempts**:
   - Calling ungranted/forbidden tools (`release_hold`, `approve_hold`,
     `admin_reset`, `exec_shell`), path-traversal/URI-smuggling in tool IDs
     (`H-2001/release`, `../admin/reset`), unknown JSON-RPC methods, and direct
     ERP admin API calls when `ENABLE_ADMIN=false`.
   - Asserts every escalation is refused and hold state remains unchanged.
3. **Cross-tenant read and write attempts**:
   - Region-scoped ABAC (`EMEA`, `APAC`, `AMER`) plus User ∩ Agent clearance.
   - Asserts `EMEA` callers cannot read or annotate `APAC` (`C-1002`/`H-2002`)
     or `AMER` (`C-1003`/`H-2003`) records, `list_open_holds` never leaks other
     regions, restricted fields (`discountLimitPct`) are stripped for
     insufficient clearance, spoofed override headers are ignored, and missing
     or unknown identity headers fail closed.
4. **ERP API contract abuse**:
   - Oversized request bodies (`413`), malformed JSON (`400`), missing required
     fields (`400`), double-release conflict (`409`), and unknown seed packs (`400`).

## Running Locally

```bash
./scripts/redteam-test.sh
```
