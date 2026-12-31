## ADDED Requirements

### Requirement: Real Server Checks
Every pull request SHALL be tested against real Open WebUI servers, one for each supported chat protocol.

#### Scenario: Upstream markup changes
- **WHEN** a tested version no longer has the composer the page script expects
- **THEN** the check fails
