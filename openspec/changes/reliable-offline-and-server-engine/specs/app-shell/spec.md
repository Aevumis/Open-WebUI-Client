## MODIFIED Requirements

### Requirement: Initial Route Redirect
On launch the app SHALL finish migrating old data, then open the last used server, or the server list if there is none.

#### Scenario: Returning user
- **WHEN** a server was opened before
- **THEN** it opens without further input

### Requirement: Scoped Log Configuration
Release builds SHALL log warnings and errors only, and logs SHALL NOT contain tokens or message text.

#### Scenario: Release build
- **WHEN** a sync completes normally
- **THEN** nothing is logged
