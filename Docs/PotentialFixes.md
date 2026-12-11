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
| FIX-001 | 2026-12-09 | Game Manager | Add a running penalty counter for players | Medium | Completed | Counts assessed penalty events chronologically by player and team. The first is unnumbered in the compact feed; later events show (2), (3), etc., and the event preview shows the ordinal. |
| FIX-002 | 2026-12-09 | Game Manager | Delay goal and penalty button locking after the clock restarts | High | Completed | Goal and Penalty remain available for 10 seconds after either the tablet or scoreboard clock restarts. Entries opened during the grace period retain the period and clock time from the original stoppage. |
| FIX-003 | 2026-12-09 | Game Manager | Handle a goal and opposing minor penalty at the same stoppage | High | Completed | An eligible opposing Minor or Bench Minor within five seconds of a goal asks whether the goal canceled the penalty time. Yes records no time served; No serves the full penalty. The decision is displayed and persisted; both entry orders are supported, while linked 2+10 and coincidental penalties are excluded. |
| FIX-004 | 2026-12-09 | Game Manager | Disable the Shots Event Feed filter by default | Low | Completed | Shots now initialize hidden for each Game Manager session while Goals and Penalties remain visible. The scorekeeper can enable Shots when needed. |

## Adding an Item

Use the next sequential ID and add one row to the table:

```text
| FIX-001 | YYYY-MM-DD | Admin / Coach / Game Manager / Game View / API / Gateway | Short description | Medium | Potential | Reproduction details, expected behavior, screenshots, or related links |
```

Keep the summary short. Put supporting details, affected teams or games,
workarounds, and verification notes in the **Notes** column.
