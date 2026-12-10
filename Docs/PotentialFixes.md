# Potential Fixes Log

Use this log to capture bugs, improvements, and ideas that may need future work.
Add an item when it is identified; investigation and implementation can happen
later.

## Status

- **Potential** - Reported or suggested but not yet reviewed.
- **Reviewing** - Being analyzed to confirm behavior, scope, and options.
- **Ready** - Confirmed and ready to implement.
- **In Progress** - Currently being implemented or tested.
- **Completed** - Implemented and verified.
- **Closed** - Not planned, duplicate, or no longer applicable.

## Priority

- **Urgent** - Production outage, data loss, security, or game-blocking issue.
- **High** - Major workflow or accuracy problem without a reasonable workaround.
- **Medium** - Meaningful improvement or issue with a workaround.
- **Low** - Minor usability, presentation, or convenience improvement.

## Items

| ID | Date Added | Area | Summary | Priority | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| FIX-001 | 2026-12-09 | Game Manager | Add a running penalty counter for players | Medium | Potential | Display a player's running game penalty total similarly to the new goal and assist counters. Confirm whether the counter represents penalty events, assessed penalties, or total penalty minutes. |
| FIX-002 | 2026-12-09 | Game Manager | Delay goal and penalty button locking after the clock restarts | High | Potential | Keep the Goal and Penalty buttons available for 10 seconds after the clock restarts so additional events can be entered. Events entered during the delay must retain the clock time of the original stoppage rather than the advancing game clock. |
| FIX-003 | 2026-12-09 | Game Manager | Handle a goal and opposing minor penalty at the same stoppage | High | Potential | If Team A receives a minor penalty at the same stoppage that Team B scores, record Team A's penalty but do not add penalty time to the game clock. Review hockey rules and existing coincidental/queued penalty behavior before implementation. |
| FIX-004 | 2026-12-09 | Game Manager | Disable the Shots Event Feed filter by default | Low | Potential | Initialize the Shots filter as disabled while keeping Goals and Penalties visible. The scorekeeper can enable Shots when needed. |

## Adding an Item

Use the next sequential ID and add one row to the table:

```text
| FIX-001 | YYYY-MM-DD | Admin / Coach / Game Manager / Game View / API / Gateway | Short description | Medium | Potential | Reproduction details, expected behavior, screenshots, or related links |
```

Keep the summary short. Put supporting details, affected teams or games,
workarounds, and verification notes in the **Notes** column.
