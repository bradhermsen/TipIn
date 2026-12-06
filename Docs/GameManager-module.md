# Full Game Manager subsystem:

Game lifecycle
UI components
Lineup manager
Scoring
Penalties
Shots
Summary
Signatures
API endpoints
Rules

## Event log preview

Tapping a goal or penalty opens a large, read-only preview for announcers before
editing. It shows the team, recorded period/time, player names and roster jersey
numbers, plus assists and strength for goals or infraction, duration and type for
penalties. Goals without assists show "Unassisted." Long names wrap and the
preview scrolls when needed; Edit Event, Delete Event and Close remain below it.
Opening or closing the preview does not pause the clock or modify the event.

## Period expiration during event entry

If the official clock reaches `0:00` while a goal or penalty form is open, Game
Manager preserves the form and marks period end as pending instead of opening a
second modal. The operator can finish that event, enter additional pre-horn
events with their actual clock time, and then select **Verify Period Over** from
the dashboard. Selecting **Keep Entering Events** from the verification prompt
returns to the same pending state without ending the period.

## Linked 2+10 penalties (Minor + Misconduct)

The penalty modal offers a **Minor + Misconduct (2+10)** penalty type for calls
such as a 2-minute cross check plus a 10-minute misconduct. One save creates two
linked penalty records at the same period/time: the minor with the selected
infraction, and a misconduct whose infraction defaults to the same but can be
changed in the modal. The player receives 12 PIM and the scoresheet shows two
lines.

Per USA Hockey rules, the misconduct is queued: its tile appears immediately at
10:00 marked "Starts after minor" and stays frozen while the minor runs. The
instant the minor ends — by time or by a power-play goal terminating it — the
misconduct starts from its full 10:00 and manpower returns to even strength,
because misconducts never affect on-ice strength. Queued misconducts are also
excluded from scoreboard clock-adjustment shifts.

Deleting either half warns that it is part of a 2+10 and offers Delete Both or
Delete Just This One. Editing player, team, or time on one half applies to its
partner; infraction and penalty-type edits only change the half being edited.
Linked pairs survive tablet recovery via the active-game snapshot.
