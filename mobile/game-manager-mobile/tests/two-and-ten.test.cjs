const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const text = fs.readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8');
const source = ts.createSourceFile('App.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = new Map();
function collect(node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(source));
  ts.forEachChild(node, collect);
}
collect(source);

function load(names, bindings = {}) {
  const context = vm.createContext(bindings);
  const code = names.map(name => {
    assert(functions.has(name), `Missing function: ${name}`);
    return functions.get(name).replace(/^export\s+/, '');
  }).join('\n');
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, context);
  return context;
}

const penaltyRuleStub = type => (type === 'Misconduct'
  ? { durationMinutes: 10, affectsManpower: false, suspensionBehavior: 'none', requiresRefereeNotes: false, reviewRequired: false, goalExpiration: 'none' }
  : { durationMinutes: 2, affectsManpower: true, suspensionBehavior: 'none', requiresRefereeNotes: false, reviewRequired: false, goalExpiration: 'expire' });

function twoAndTenBindings(overrides = {}) {
  const state = { events: [], penalties: [], synced: [], pim: {}, teamCounts: {} };
  return {
    state,
    session: { role: 'GM', period: 1, periodLength: '17', clock: '10:00', homeTeam: 'Home', awayTeam: 'Away' },
    nextGame: { gameId: 'game' },
    isBasicMode: false,
    isPeriodEndPending: false,
    homeTeamId: 'home', awayTeamId: 'away',
    activePenalties: [],
    safeEventFeed: [],
    penaltyModal: {
      penalizedTeamId: 'away', penalizedTeamName: 'Away', playerId: 'p12', period: 1,
      clockRemaining: '10:00', timeInPeriod: '07:00', penaltyType: 'Minor',
      infraction: 'Cross Checking', isTwoAndTen: true, misconductInfraction: '',
    },
    normalizePenaltyType: value => value,
    getPenaltyRule: penaltyRuleStub,
    getPenaltyDurationMinutes: type => penaltyRuleStub(type).durationMinutes,
    shouldAffectManpower: type => penaltyRuleStub(type).affectsManpower,
    shouldRequireRefereeNotes: () => false,
    shouldRequireSuspensionReview: () => false,
    isGoalWashoutEligiblePenalty: () => false,
    findPotentialOpposingGoalForPenalty: () => undefined,
    setGoalPenaltyDecisionModal: () => {},
    findPlayerName: (_team, id) => `Player ${id}`,
    addEventToFeed: event => state.events.push(event),
    setActivePenalties: fn => { state.penalties = fn(state.penalties); },
    setPlayerStatsById: fn => {
      const next = fn(state.pim);
      state.pim = next;
    },
    setTeamPenaltyCountById: fn => { state.teamCounts = fn(state.teamCounts); },
    setPenaltyModalError: () => {},
    closePenaltyModal: () => {},
    syncPenaltyEvent: event => state.synced.push(event),
    ...overrides,
  };
}

test('a 2+10 save creates a linked minor and a misconduct queued behind it worth 12 total PIM', async () => {
  const bindings = twoAndTenBindings();
  const c = load(['savePenaltyEvent', 'parseClockToSeconds'], bindings);
  await c.savePenaltyEvent();

  const { events, penalties, synced, pim, teamCounts } = bindings.state;
  assert.equal(events.length, 2);
  const [minor, misconduct] = events;
  assert.equal(minor.penaltyType, 'Minor');
  assert.equal(minor.durationMinutes, 2);
  assert.equal(misconduct.penaltyType, 'Misconduct');
  assert.equal(misconduct.durationMinutes, 10);
  assert.equal(misconduct.infraction, 'Cross Checking');
  assert.equal(misconduct.timeInPeriod, minor.timeInPeriod);
  assert.equal(misconduct.period, minor.period);
  assert.ok(minor.linkedGroupId);
  assert.equal(misconduct.linkedGroupId, minor.linkedGroupId);
  assert.notEqual(misconduct.localId, minor.localId);

  assert.equal(penalties.length, 2);
  const minorPenalty = penalties.find(p => p.penaltyType === 'Minor');
  const queued = penalties.find(p => p.penaltyType === 'Misconduct');
  assert.equal(minorPenalty.affectsManpower, true);
  assert.equal(minorPenalty.queuedBehindPenaltyId, undefined);
  assert.equal(queued.affectsManpower, false);
  assert.equal(queued.remainingSeconds, 600);
  assert.equal(queued.queuedBehindPenaltyId, minorPenalty.id);
  assert.equal(queued.linkedGroupId, minorPenalty.linkedGroupId);
  assert.equal(minorPenalty.startPeriod, 1);
  assert.equal(minorPenalty.startClockRemainingSeconds, 600);
  assert.equal(minorPenalty.adjustmentSeconds, 0);
  assert.equal(queued.startPeriod, undefined);
  assert.equal(queued.startClockRemainingSeconds, undefined);

  assert.equal(pim.p12.penaltyMinutes, 12);
  assert.equal(teamCounts.away, 2);
  assert.equal(synced.length, 2);
});

test('the misconduct half can carry its own infraction while regular penalties stay unlinked', async () => {
  const withOverride = twoAndTenBindings();
  withOverride.penaltyModal.misconductInfraction = 'Unsportsmanlike Conduct';
  const c = load(['savePenaltyEvent', 'parseClockToSeconds'], withOverride);
  await c.savePenaltyEvent();
  assert.equal(withOverride.state.events[1].infraction, 'Unsportsmanlike Conduct');
  assert.equal(withOverride.state.events[0].infraction, 'Cross Checking');

  const plain = twoAndTenBindings();
  plain.penaltyModal.isTwoAndTen = false;
  const c2 = load(['savePenaltyEvent', 'parseClockToSeconds'], plain);
  await c2.savePenaltyEvent();
  assert.equal(plain.state.events.length, 1);
  assert.equal(plain.state.events[0].linkedGroupId, undefined);
  assert.equal(plain.state.pim.p12.penaltyMinutes, 2);
});

test('a minor entered after an opposing goal is logged without starting its clock', async () => {
  const bindings = twoAndTenBindings({
    safeEventFeed: [
      { localId: 'goal', eventType: 'Goal', teamId: 'home', teamName: 'Home', period: 1, timeInPeriod: '07:00' },
    ],
    isGoalWashoutEligiblePenalty: () => true,
    findPotentialOpposingGoalForPenalty: events => events[0],
  });
  bindings.penaltyModal.isTwoAndTen = false;
  const c = load(['savePenaltyEvent', 'parseClockToSeconds'], bindings);
  await c.savePenaltyEvent(true);

  assert.equal(bindings.state.events.length, 1);
  assert.equal(bindings.state.events[0].washedOutByGoal, true);
  assert.equal(bindings.state.penalties.length, 0);
  assert.equal(bindings.state.pim.p12.penaltyMinutes, 2);
  assert.equal(bindings.state.teamCounts.away, 1);
});

test('a post-goal minor can be explicitly served as a normal penalty', async () => {
  const bindings = twoAndTenBindings({
    safeEventFeed: [
      { localId: 'goal', eventType: 'Goal', teamId: 'home', teamName: 'Home', period: 1, timeInPeriod: '07:03' },
    ],
    isGoalWashoutEligiblePenalty: () => true,
    findPotentialOpposingGoalForPenalty: events => events[0],
  });
  bindings.penaltyModal.isTwoAndTen = false;
  const c = load(['savePenaltyEvent', 'parseClockToSeconds'], bindings);
  await c.savePenaltyEvent(false);

  assert.equal(bindings.state.events[0].washedOutByGoal, false);
  assert.equal(bindings.state.events[0].goalPenaltyDisposition, 'ServedNormally');
  assert.equal(bindings.state.events[0].relatedGoalClientEventId, 'goal');
  assert.equal(bindings.state.penalties.length, 1);
});

test('penalty timers derive from game-clock anchors, eliminating drift across pauses and periods', () => {
  const c = load([
    'derivePenaltyRemainingSeconds', 'penaltyTotalSeconds',
    'absoluteGameSeconds', 'gamePointFromAbsoluteSeconds', 'getRuntimePeriodDurationSeconds',
    'isPenaltyQueuedBehindActive',
  ]);
  const L = 17 * 60;
  const minor = { durationMinutes: 2, startPeriod: 1, startClockRemainingSeconds: 600, remainingSeconds: 120 };
  assert.equal(c.derivePenaltyRemainingSeconds(minor, 1, 600, L), 120);
  assert.equal(c.derivePenaltyRemainingSeconds(minor, 1, 555, L), 75);
  assert.equal(c.derivePenaltyRemainingSeconds(minor, 1, 480, L), 0);
  assert.equal(c.derivePenaltyRemainingSeconds(minor, 1, 400, L), 0);
  assert.equal(c.derivePenaltyRemainingSeconds(minor, 1, 700, L), 120);
  const late = { durationMinutes: 2, startPeriod: 1, startClockRemainingSeconds: 60, remainingSeconds: 120 };
  assert.equal(c.derivePenaltyRemainingSeconds(late, 2, L, L), 60);
  assert.equal(c.derivePenaltyRemainingSeconds(late, 2, 960, L), 0);
  assert.equal(c.derivePenaltyRemainingSeconds({ ...minor, adjustmentSeconds: 15 }, 1, 480, L), 15);

  const exit = c.gamePointFromAbsoluteSeconds(c.absoluteGameSeconds(1, 60, L) + 120, L);
  assert.equal(exit.period, 2);
  assert.equal(exit.clockRemainingSeconds, 960);

  const blocker = { id: 'minor', remainingSeconds: 90 };
  assert.equal(c.isPenaltyQueuedBehindActive({ queuedBehindPenaltyId: 'minor' }, [blocker]), true);
  assert.equal(c.isPenaltyQueuedBehindActive({ queuedBehindPenaltyId: 'minor' }, []), false);

  assert.match(text, /derivePenaltyRemainingSeconds\(\s*anchored,/);
  assert.match(text, /!officialClockArmedRef\.current/);
});

test('penalties retain their exact remaining time across operator-entered period durations', () => {
  const c = load([
    'derivePenaltyRemainingSeconds', 'penaltyTotalSeconds',
    'absoluteGameSeconds', 'getRuntimePeriodDurationSeconds',
  ]);
  const scheduled = 17 * 60;

  const regulationDurations = { 1: 15 * 60, 2: 15 * 60 };
  const lateFirstPeriodMinor = {
    durationMinutes: 2,
    startPeriod: 1,
    startClockRemainingSeconds: 30,
    remainingSeconds: 120,
  };
  assert.equal(
    c.derivePenaltyRemainingSeconds(lateFirstPeriodMinor, 2, 15 * 60, scheduled, regulationDurations),
    90,
  );
  assert.equal(
    c.derivePenaltyRemainingSeconds(lateFirstPeriodMinor, 2, 13 * 60 + 30, scheduled, regulationDurations),
    0,
  );

  const overtimeDurations = { 1: scheduled, 2: scheduled, 3: scheduled, 4: 8 * 60 };
  const lateThirdPeriodMinor = {
    durationMinutes: 2,
    startPeriod: 3,
    startClockRemainingSeconds: 31,
    remainingSeconds: 120,
  };
  assert.equal(
    c.derivePenaltyRemainingSeconds(lateThirdPeriodMinor, 4, 8 * 60, scheduled, overtimeDurations),
    89,
  );
  assert.equal(
    c.derivePenaltyRemainingSeconds(lateThirdPeriodMinor, 4, 6 * 60 + 31, scheduled, overtimeDurations),
    0,
  );
});

test('penalty tiles show the game-clock release time, including period carryover and queued 2+10 chains', () => {
  const c = load([
    'buildPenaltyReleaseLabel', 'computePenaltyReleaseAbsoluteSeconds',
    'absoluteGameSeconds', 'gamePointFromAbsoluteSeconds', 'getRuntimePeriodDurationSeconds',
    'penaltyTotalSeconds', 'formatSecondsToClock', 'getPeriodLabel',
  ]);
  const L = 17 * 60;
  const minor = { id: 'minor', remainingSeconds: 120 };
  assert.equal(c.buildPenaltyReleaseLabel(minor, [minor], 1, 600, L), '08:00');
  assert.equal(c.buildPenaltyReleaseLabel(minor, [minor], 1, 60, L), '16:00 2nd');
  const mis = { id: 'mis', remainingSeconds: 600, queuedBehindPenaltyId: 'minor' };
  assert.equal(c.buildPenaltyReleaseLabel(mis, [minor, mis], 1, 600, L), '15:00 2nd');
  const lateMajor = { id: 'major', remainingSeconds: 300 };
  assert.equal(c.buildPenaltyReleaseLabel(lateMajor, [lateMajor], 3, 60, L), 'Carries into OT');
  const overtimeMinor = {
    id: 'ot-minor', durationMinutes: 2, startPeriod: 3,
    startClockRemainingSeconds: 31, remainingSeconds: 89,
  };
  assert.equal(
    c.buildPenaltyReleaseLabel(
      overtimeMinor,
      [overtimeMinor],
      4,
      8 * 60,
      L,
      { 1: L, 2: L, 3: L, 4: 8 * 60 },
    ),
    '06:31',
  );
  assert.equal(c.buildPenaltyReleaseLabel({ id: 'x', remainingSeconds: 0 }, [], 1, 600, L), null);
});

test('anchored release labels stay fixed across clock frames instead of flickering, with exact 2+10 chains', () => {
  const c = load([
    'buildPenaltyReleaseLabel', 'computePenaltyReleaseAbsoluteSeconds',
    'absoluteGameSeconds', 'gamePointFromAbsoluteSeconds', 'getRuntimePeriodDurationSeconds',
    'penaltyTotalSeconds', 'formatSecondsToClock', 'getPeriodLabel',
  ]);
  const L = 17 * 60;
  const anchoredMinor = {
    id: 'minor', durationMinutes: 2, startPeriod: 1, startClockRemainingSeconds: 600, remainingSeconds: 120,
  };
  // Clock state and penalty state update one frame apart; the label must not depend on either.
  for (const [clock, remaining] of [[600, 120], [599, 120], [599, 119], [500, 20], [481, 1]]) {
    assert.equal(
      c.buildPenaltyReleaseLabel({ ...anchoredMinor, remainingSeconds: remaining }, [], 1, clock, L),
      '08:00',
    );
  }
  // Queued misconduct behind an anchored minor is also fully static.
  const queuedMis = {
    id: 'mis', durationMinutes: 10, remainingSeconds: 600, queuedBehindPenaltyId: 'minor',
  };
  for (const clock of [600, 599, 550]) {
    assert.equal(
      c.buildPenaltyReleaseLabel(queuedMis, [anchoredMinor, queuedMis], 1, clock, L),
      '15:00 2nd',
    );
  }
  // A release landing exactly on the horn reads 00:00 of the current period.
  const hornMinor = {
    id: 'horn', durationMinutes: 2, startPeriod: 1, startClockRemainingSeconds: 120, remainingSeconds: 45,
  };
  assert.equal(c.buildPenaltyReleaseLabel(hornMinor, [], 1, 45, L), '00:00');
});

test('a power-play goal removes only the linked minor, releasing the misconduct at its full ten minutes', () => {
  const penalties = [
    { id: 'minor', teamId: 'away', affectsManpower: true, penaltyType: 'Minor', remainingSeconds: 45, durationMinutes: 2, startedAtIso: '2026-01-01T00:00:00Z' },
    { id: 'mis', teamId: 'away', affectsManpower: false, penaltyType: 'Misconduct', remainingSeconds: 600, durationMinutes: 10, queuedBehindPenaltyId: 'minor', startedAtIso: '2026-01-01T00:00:00Z' },
  ];
  const c = load(['expireMinorOnPowerPlayGoal', 'isPenaltyQueuedBehindActive'], {
    homeTeamId: 'home', awayTeamId: 'away',
    getPenaltyRule: penaltyRuleStub,
    PENALTY_RULES: { Minor: penaltyRuleStub('Minor') },
    setActivePenalties: fn => { c.result = fn(penalties); },
  });
  c.expireMinorOnPowerPlayGoal('home');
  assert.equal(c.result.length, 1);
  assert.equal(c.result[0].id, 'mis');
  assert.equal(c.result[0].remainingSeconds, 600);
  assert.equal(c.isPenaltyQueuedBehindActive(c.result[0], c.result), false);
});

test('deleting a 2+10 half can remove both records or just one, and never invents extra backend calls', async () => {
  function deletion(includeLinked) {
    const minor = { localId: 'minor', gameId: 'g', eventType: 'Penalty', teamId: 'away', linkedGroupId: 'pair' };
    const misconduct = { localId: 'mis', gameId: 'g', eventType: 'Penalty', teamId: 'away', linkedGroupId: 'pair' };
    const other = { localId: 'other', gameId: 'g', eventType: 'Goal', teamId: 'home' };
    const calls = { remaining: null, penalties: null, backend: [] };
    const c = load(['deleteSelectedEvent', 'findLinkedPenaltyPartner'], {
      eventDeleteConfirmModal: { visible: true, event: minor },
      eventFeed: [minor, misconduct, other],
      updateDerivedStateFromEvents: events => { calls.remaining = events; },
      setActivePenalties: fn => {
        calls.penalties = fn([{ id: 'minor' }, { id: 'mis', queuedBehindPenaltyId: 'minor' }]);
      },
      deleteEventFromBackend: async event => calls.backend.push(event.localId),
      closeEventDeleteConfirmModal: () => {},
      homeTeamId: 'home', awayTeamId: 'away',
    });
    return { c, calls };
  }

  const both = deletion();
  await both.c.deleteSelectedEvent(true);
  assert.deepEqual(both.calls.remaining.map(e => e.localId), ['other']);
  assert.deepEqual(both.calls.penalties, []);
  assert.deepEqual(both.calls.backend.sort(), ['minor', 'mis']);

  const single = deletion();
  await single.c.deleteSelectedEvent(false);
  assert.deepEqual(single.calls.remaining.map(e => e.localId), ['mis', 'other']);
  assert.deepEqual(single.calls.penalties.map(p => p.id), ['mis']);
  assert.deepEqual(single.calls.backend, ['minor']);
});

test('editing one half propagates player and time to its partner but keeps infractions separate', async () => {
  function editor(edits) {
    const minor = {
      localId: 'minor', gameId: 'g', eventType: 'Penalty', teamId: 'away', playerId: 'p12',
      period: 1, timeInPeriod: '07:00', infraction: 'Cross Checking', linkedGroupId: 'pair',
    };
    const misconduct = {
      localId: 'mis', gameId: 'g', eventType: 'Penalty', teamId: 'away', playerId: 'p12',
      period: 1, timeInPeriod: '07:00', infraction: 'Misconduct', linkedGroupId: 'pair',
    };
    const calls = { backend: [], final: null };
    const c = load(['saveEventEdit', 'findLinkedPenaltyPartner', 'formatSecondsToClock'], {
      eventEditModal: {
        event: minor, teamId: 'away', period: 1, clockRemaining: '10:00',
        timeInPeriod: '07:00', playerId: 'p12',
        assist1Id: '', assist2Id: '', infraction: 'Cross Checking', penaltyType: 'Minor',
        strength: 'Even Strength', goalieOldName: '', goalieNewName: '', goalieChangeKind: 'change',
        ...edits,
      },
      eventFeed: [minor, misconduct],
      session: { periodLength: '17', homeTeam: 'Home', awayTeam: 'Away' },
      homeTeamId: 'home', awayTeamId: 'away',
      getPeriodLengthMinutes: () => 17,
      getSessionPeriodDurationSeconds: () => 17 * 60,
      basicEventElapsedTime: (_periodLengthMinutes, clockRemaining) => {
        const [minutes, seconds] = clockRemaining.split(':').map(Number);
        const elapsed = 17 * 60 - (minutes * 60 + seconds);
        return `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
      },
      parseClockToSeconds: value => {
        const [minutes, seconds] = value.split(':').map(Number);
        return minutes * 60 + seconds;
      },
      normalizePenaltyType: value => value,
      getPenaltyRule: penaltyRuleStub,
      getPenaltyDurationMinutes: type => penaltyRuleStub(type).durationMinutes,
      shouldAffectManpower: type => penaltyRuleStub(type).affectsManpower,
      findPlayerName: (_team, id) => (id ? `Player ${id}` : undefined),
      updateEventInBackend: async event => calls.backend.push(event),
      setActivePenalties: () => {},
      updateDerivedStateFromEvents: events => { calls.final = events; },
      setEventEditModalError: () => {},
      closeEventEditModal: () => {}, trace() {},
    });
    return { c, calls };
  }

  const moved = editor({ playerId: 'p7', clockRemaining: '10:30' });
  await moved.c.saveEventEdit();
  assert.equal(moved.calls.backend.length, 2);
  const partner = moved.calls.final.find(e => e.localId === 'mis');
  assert.equal(partner.playerId, 'p7');
  assert.equal(partner.timeInPeriod, '06:30');
  assert.equal(partner.infraction, 'Misconduct');
  assert.equal(moved.calls.final.find(e => e.localId === 'minor').infraction, 'Cross Checking');

  const infractionOnly = editor({ infraction: 'Slashing' });
  await infractionOnly.c.saveEventEdit();
  assert.equal(infractionOnly.calls.backend.length, 1);
  assert.equal(infractionOnly.calls.final.find(e => e.localId === 'mis').infraction, 'Misconduct');
});
