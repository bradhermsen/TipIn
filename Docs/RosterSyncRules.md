# Roster Sync Rules

TipIn uses three layers of player data:

1. Players (global identity)
2. PlayerTeams (team assignment)
3. RosterEntries (team-specific roster data)

Only certain fields sync between these layers. Most fields do not sync.

> **Update (coach access):** The database has no jersey-sync trigger, and the coach roster endpoints
> treat jersey number and position as per-team. A coach edit changes only `RosterEntries.JerseyNumber`
> and `Position`. `Players.JerseyNumber` is only a default copied when a roster entry is first created.
> Name and grade are person-level and apply to every team. The two-way jersey sync described below
> is not implemented.

---

## Players → RosterEntries (Downstream Sync)

When Players.jerseyNumber is updated, all related RosterEntries.rosterJerseyNumber values are updated automatically.

Fields that sync from Players to RosterEntries:

- jerseyNumber

Fields that do NOT sync:

- firstName
- lastName
- grade
- shoots
- position
- status

---

## RosterEntries → Players (Upstream Sync)

When RosterEntries.rosterJerseyNumber is updated, Players.jerseyNumber is updated automatically.

Fields that sync from RosterEntries to Players:

- rosterJerseyNumber

Fields that do NOT sync:

- rosterPosition
- gamedayStatus
- lineNumber
- isCaptain
- isAssistantCaptain
- isGoalie
- isActive
- notes

---

## PlayerTeams → RosterEntries (Assignment Sync)

When a PlayerTeams row is added:

- A new RosterEntries row is created for that team.

When a PlayerTeams row is removed:

- The corresponding RosterEntries row is deleted.

Fields created in a new RosterEntry:

- playerId
- teamId
- rosterJerseyNumber (copied from Players.jerseyNumber)
- rosterPosition (default)
- gamedayStatus (default)
- lineNumber (default)
- captain flags (default)
- goalie flag (default)
- notes (default)

---

## Fields That Never Sync

These fields are team-specific and never sync to Players:

- rosterPosition
- gamedayStatus
- lineNumber
- isCaptain
- isAssistantCaptain
- isGoalie
- isActive
- notes

---

## Admin Multi-Team Assignment

The Admin roster import accepts CSV files and text-based MSHSL roster PDFs. PDF
text extraction runs in the browser, and scanned image-only PDFs are rejected.
Both formats can target multiple teams in the same organization, season, and team
type. Every row is previewed before writing data. The import:

- matches existing players within the organization by normalized name, using grade
  to disambiguate when possible
- blocks duplicate import rows, ambiguous identities, grade conflicts, and inactive
  identity collisions
- creates each new player once
- lets an administrator include or exclude each destination team per player;
  a player with no selected teams is skipped
- adds only missing `PlayerTeams` assignments
- preserves existing assignments and active team-specific roster data
- restores a soft-deleted roster entry when that player is assigned again

The Manage Roster **Add Players** action uses the same additive assignment path.
Repeating either operation is idempotent and does not create duplicate assignments.

The Coach Site **Add player** and image/PDF-import workflows can also assign each
player to multiple teams. Text-based MSHSL PDFs are extracted locally in the
browser and enter the same required review flow as image OCR. Coaches only see
compatible teams assigned to their account (same organization, season, and team
type). The current team is selected by default, and the entered jersey number and
position are applied to each newly selected team without changing an existing
active roster entry.

---

## Summary

Players controls global identity.  
RosterEntries controls team-specific identity.  
PlayerTeams controls assignment.  
Jersey number syncs both ways.  
No other fields sync.
