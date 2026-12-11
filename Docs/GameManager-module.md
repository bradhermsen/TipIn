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
because misconducts never affect on-ice strength. A misconduct released by time
is anchored at the minor's exact expiry point, not at the moment the tablet
noticed it.

Deleting either half warns that it is part of a 2+10 and offers Delete Both or
Delete Just This One. Editing player, team, or time on one half applies to its
partner; infraction and penalty-type edits only change the half being edited.
Linked pairs survive tablet recovery via the active-game snapshot.

## Penalty timing and release display

Penalty timers are derived from the game clock, not counted independently: each
penalty records the period and clock time it started serving, and its remaining
time is recomputed from the current clock every tick. This keeps penalty ticks
exactly in step with the displayed clock across stoppages, modals, running time,
gateway corrections, Set/Edit Clock, and period carryover — there is no
accumulating drift. Manual Adjust Time entries are stored as an offset on the
penalty and survive recomputation. Penalties restored from older snapshots
without anchors are re-anchored at the restored clock, preserving their
remaining time.

The scheduled period length is the initial clock default. Before a period's
clock has run, an operator-entered clock value becomes that period's runtime
duration. A corrected regulation duration carries forward as the default for
the remaining regulation periods, while overtime durations are recorded from
each overtime clock. Runtime durations are saved in the active-game snapshot.
Penalty carryover sums those actual period durations, so changing from a
17-minute regulation period to a 15-minute regulation period or an 8-minute
overtime does not consume penalty time.

Each penalty tile shows the game-clock time the player exits the box in
parentheses after the countdown: a 2:00 minor taken at 10:00 reads
`2:00 (08:00)`. When a penalty carries past the period, the release period is
appended: a 2:00 minor taken at 1:00 of the 1st reads `2:00 (16:00 2nd)`, and
spills past the 3rd read `(… OT1)`. Queued 2+10 misconducts show their projected
exit through the whole chain (minor plus misconduct). Projections update live —
a power-play goal ending a minor early immediately moves every affected exit
time. Before an overtime duration is entered, a penalty that crosses regulation
shows `Carries into OT`; after the overtime clock is set, the exact release clock
is shown. Coincidental minors show the earliest possible exit (rules release
those players at the first stoppage after expiry).
