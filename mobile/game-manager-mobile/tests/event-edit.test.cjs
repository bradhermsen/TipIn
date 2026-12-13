const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = ts.createSourceFile('App.tsx', fs.readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = new Map();
function collect(node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(source));
  ts.forEachChild(node, collect);
}
collect(source);
function load(names, bindings) {
  const context = vm.createContext(bindings);
  vm.runInContext(ts.transpileModule(names.map(name => functions.get(name)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText, context);
  return context;
}

test('event updates send all edited goal and penalty fields, including cleared assists', async () => {
  const requests = [];
  const c = load(['updateEventInBackend'], {
    activeApiBase: 'https://test/api',
    fetch: async (url, options) => { requests.push([url, options]); return { ok: true }; },
  });
  for (const eventType of ['Goal', 'Penalty', 'Shot']) {
    await c.updateEventInBackend({
      gameId: 'game', localId: 'original', eventType,
      teamId: 'away', playerId: 'new-player', assist1Id: '', assist2Id: 'assist2',
      period: 2, timeInPeriod: '10:30', strength: 'Power Play',
      infraction: 'Tripping', durationMinutes: 5, penaltyType: 'Major',
      suspensionBehavior: 'review', requiresRefereeNotes: true, reviewRequired: true,
      goalPenaltyDisposition: null, relatedGoalClientEventId: null,
    });
    const [url, options] = requests.at(-1);
    assert.equal(url, 'https://test/api/games/game/events/original');
    assert.equal(options.method, 'PUT');
    assert.deepEqual(JSON.parse(options.body), {
      eventType, teamId: 'away', playerId: 'new-player', assist1Id: null, assist2Id: 'assist2',
      period: 2, timeInPeriod: '10:30', strength: 'Power Play',
      infraction: 'Tripping', durationMinutes: 5, penaltyType: 'Major',
      suspensionBehavior: 'review', requiresRefereeNotes: true, reviewRequired: true,
      goalPenaltyDisposition: null, relatedGoalClientEventId: null,
    });
  }
  c.fetch = async () => ({ ok: false, status: 404 });
  await assert.rejects(() => c.updateEventInBackend({ gameId: 'game', localId: 'missing' }), /Changes were not saved/);
});

function editor(eventType = 'Penalty', fail = false) {
  const original = {
    localId: 'original', gameId: 'game', eventType, teamId: 'home',
    playerId: 'old-player', period: 1, timeInPeriod: '12:00', durationMinutes: 2,
  };
  const calls = [];
  const c = load(['saveEventEdit', 'findLinkedPenaltyPartner'], {
    eventEditModal: {
      event: original, teamId: 'home', playerId: 'new-player',
      period: 1, clockRemaining: '05:00', timeInPeriod: '12:00',
      penaltyType: 'Minor', infraction: 'Tripping',
      assist1Id: '', assist2Id: '', strength: 'Even Strength',
    },
    eventFeed: [original], session: { periodLength: '17', homeTeam: 'Home', awayTeam: 'Away' },
    homeTeamId: 'home', awayTeamId: 'away',
    getPeriodLengthMinutes: () => 17,
    parseClockToSeconds: value => {
      const [minutes, seconds] = value.split(':').map(Number);
      return minutes * 60 + seconds;
    },
    formatSecondsToClock: seconds =>
      `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`,
    getSessionPeriodDurationSeconds: () => 17 * 60,
    basicEventElapsedTime: (_periodLengthMinutes, clockRemaining) => {
      const [minutes, seconds] = clockRemaining.split(':').map(Number);
      if (seconds > 59 || minutes * 60 + seconds > 17 * 60) return null;
      const elapsed = 17 * 60 - (minutes * 60 + seconds);
      return `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
    },
    normalizePenaltyType: value => value,
    getPenaltyRule: () => ({ durationMinutes: 2 }), getPenaltyDurationMinutes: () => 2,
    findPlayerName: (_team, id) => id, shouldAffectManpower: () => true,
    updateEventInBackend: async event => {
      calls.push(['backend', event]);
      if (fail) throw Error('Server unavailable');
    },
    setActivePenalties: fn => {
      const penalties = fn([{ ...original, id: 'original', remainingSeconds: 37 }]);
      calls.push(['penalties', penalties]);
    },
    updateDerivedStateFromEvents: events => calls.push(['local', events]),
    setEventEditModalError: message => calls.push(['error', message]),
    closeEventEditModal: () => calls.push(['close']), trace() {},
  });
  return { c, calls };
}

test('player edits persist first, retain event identity and running penalty time, then update local UI', async () => {
  const { c, calls } = editor();
  await c.saveEventEdit();
  assert.equal(calls[0][0], 'backend');
  assert.equal(calls[0][1].playerId, 'new-player');
  assert.equal(calls[0][1].localId, 'original');
  const penalty = calls.find(call => call[0] === 'penalties')[1][0];
  assert.equal(penalty.playerId, 'new-player');
  assert.equal(penalty.remainingSeconds, 37);
  assert.equal(calls.at(-1)[0], 'close');
});

test('goal and penalty edits convert clock remaining to elapsed event time', async () => {
  for (const type of ['Goal', 'Penalty']) {
    const { c, calls } = editor(type);
    await c.saveEventEdit();
    assert.equal(calls[0][0], 'backend');
    assert.equal(calls[0][1].timeInPeriod, '12:00');
  }
});

test('event clock remaining uses the supplied regulation or overtime duration', () => {
  const c = load(['eventClockRemaining'], {
    parseClockToSeconds: value => {
      const [minutes, seconds] = value.split(':').map(Number);
      return minutes * 60 + seconds;
    },
    formatSecondsToClock: seconds =>
      `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`,
  });
  assert.equal(c.eventClockRemaining(17 * 60, '02:30'), '14:30');
  assert.equal(c.eventClockRemaining(5 * 60, '01:15'), '03:45');
});

test('failed edits leave local events and penalties untouched and keep the editor open', async () => {
  for (const type of ['Goal', 'Penalty', 'Goalie', 'Shot']) {
    const { c, calls } = editor(type, true);
    await c.saveEventEdit();
    assert.deepEqual(calls.map(call => call[0]), ['backend', 'error']);
    assert.match(calls[1][1], /Server unavailable/);
  }
});

test('goalie edits use the existing complete goalie update rather than timing-only writes', async () => {
  const calls = [];
  const c = load(['updateEventInBackend'], {
    updateGoalieInBackend: async event => calls.push(event),
    fetch: () => assert.fail('Goalie must use its dedicated update'),
  });
  const event = { eventType: 'Goalie', gameId: 'game', localId: 'goalie', goalieNewName: 'New Goalie' };
  await c.updateEventInBackend(event);
  assert.equal(calls[0], event);
});

test('goal preview shows recorded time, scorer and both numbered assists without changing the event', () => {
  const c = load(['buildEventPreview'], {});
  const event = Object.freeze({
    eventType: 'Goal', teamName: 'Home', period: 2, timeInPeriod: '08:42',
    playerId: 'scorer', playerName: 'Recorded Scorer',
    assist1Id: 'a1', assist1Name: 'First Assist',
    assist2Id: 'a2', assist2Name: 'Second Assist', strength: 'Power Play',
  });
  const preview = c.buildEventPreview(event, [
    { playerId: 'scorer', fullName: 'Roster Scorer', jerseyNumber: 12 },
    { playerId: 'a1', jerseyNumber: 7 }, { playerId: 'a2', jerseyNumber: 18 },
  ]);
  assert.equal(preview.title, 'Home - Goal');
  assert.equal(preview.time, 'Period 2 - 08:42');
  assert.deepEqual(JSON.parse(JSON.stringify(preview.details)), [
    { label: 'Scored by', value: '#12 Recorded Scorer' },
    { label: 'First assist', value: '#7 First Assist' },
    { label: 'Second assist', value: '#18 Second Assist' },
    { label: 'Strength', value: 'Power Play' },
  ]);
});

test('goal preview handles unassisted overtime and missing roster entries without inventing numbers', () => {
  const c = load(['buildEventPreview'], {});
  const preview = c.buildEventPreview({
    eventType: 'Goal', teamName: 'Away', period: 4, timeInPeriod: '01:09',
    playerName: 'Recorded Player', assist1Name: ' ', strength: 'Even Strength',
  }, []);
  assert.equal(preview.time, 'Overtime - 01:09');
  assert.equal(preview.details[0].value, 'Recorded Player');
  assert.equal(preview.details[1].value, 'Unassisted');
});

test('penalty preview shows player, infraction, recorded duration and type; other events keep existing options', () => {
  const c = load(['buildEventPreview'], {});
  const preview = c.buildEventPreview({
    eventType: 'Penalty', teamName: 'Away', period: 1, timeInPeriod: '06:15',
    playerId: 'player', infraction: 'Tripping', durationMinutes: 2, penaltyType: 'Minor',
  }, [{ playerId: 'player', fullName: 'Player Name', jerseyNumber: 0 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.details)), [
    { label: 'Player', value: '#0 Player Name' },
    { label: 'Infraction', value: 'Tripping' },
    { label: 'Duration', value: '2 minutes' },
    { label: 'Penalty type', value: 'Minor' },
  ]);
  for (const eventType of ['Goalie', 'Shot', 'Timeout']) {
    assert.equal(c.buildEventPreview({ eventType }, []), null);
  }
});

test('penalty preview includes the running event ordinal and goal washout status', () => {
  const c = load(['buildEventPreview'], {
    formatOrdinal: total => `${total}rd`,
  });
  const preview = c.buildEventPreview({
    eventType: 'Penalty', teamName: 'Home', period: 2, timeInPeriod: '08:00',
    playerId: 'player', playerName: 'Player Name', infraction: 'Tripping',
    durationMinutes: 2, penaltyType: 'Minor', washedOutByGoal: true,
  }, [], { penaltyTotal: 3 });
  assert.deepEqual(JSON.parse(JSON.stringify(preview.details)), [
    { label: 'Player', value: 'Player Name — 3rd penalty of the game' },
    { label: 'Infraction', value: 'Tripping' },
    { label: 'Duration', value: '2 minutes' },
    { label: 'Penalty type', value: 'Minor' },
    { label: 'Penalty clock', value: 'No time served - opposing goal at same stoppage' },
  ]);
});

test('stoppage grace retains the stopped clock only during the matching period and window', () => {
  const c = load(['selectEventTimeContext'], {});
  const current = { period: 2, clockRemaining: '09:50', timeInPeriod: '07:10' };
  const grace = {
    period: 2, clockRemaining: '10:00', timeInPeriod: '07:00', expiresAtMs: 20000,
  };
  assert.deepEqual(
    JSON.parse(JSON.stringify(c.selectEventTimeContext(current, grace, 15000))),
    { period: 2, clockRemaining: '10:00', timeInPeriod: '07:00' },
  );
  assert.equal(c.selectEventTimeContext(current, grace, 20000).clockRemaining, '09:50');
  assert.equal(
    c.selectEventTimeContext({ ...current, period: 3 }, grace, 15000).clockRemaining,
    '09:50',
  );
});

test('goal and penalty matching uses a five-second buffer for opposing unlinked minors', () => {
  const c = load(
    [
      'parseClockToSeconds', 'normalizePenaltyType', 'isGoalWashoutEligiblePenalty',
      'eventTimeDifferenceSeconds', 'findPotentialOpposingGoalForPenalty',
      'findPotentialOpposingPenaltyForGoal',
    ],
    { GOAL_PENALTY_MATCH_BUFFER_SECONDS: 5 },
  );
  const events = [
    { localId: 'goal', eventType: 'Goal', teamId: 'home', period: 1, timeInPeriod: '04:00' },
  ];
  assert.equal(c.findPotentialOpposingGoalForPenalty(events, 'away', 1, '04:05').localId, 'goal');
  assert.equal(c.findPotentialOpposingGoalForPenalty(events, 'away', 1, '04:06'), undefined);
  assert.equal(c.findPotentialOpposingGoalForPenalty(events, 'home', 1, '04:00'), undefined);

  const penalties = [
    { localId: 'major', eventType: 'Penalty', teamId: 'away', period: 1, timeInPeriod: '04:00', penaltyType: 'Major' },
    { localId: 'linked', eventType: 'Penalty', teamId: 'away', period: 1, timeInPeriod: '04:00', penaltyType: 'Minor', linkedGroupId: 'pair' },
    { localId: 'minor', eventType: 'Penalty', teamId: 'away', period: 1, timeInPeriod: '04:04', penaltyType: 'Minor' },
  ];
  assert.equal(c.findPotentialOpposingPenaltyForGoal(penalties, 'home', 1, '04:00').localId, 'minor');
});

test('confirming no time served persists the decision and removes only its active clock', async () => {
  let penalties = [{
    id: 'minor', teamId: 'away', period: 1, timeInPeriod: '04:00',
    penaltyType: 'Minor', linkedGroupId: undefined,
  }];
  let events = [{
    localId: 'minor', eventType: 'Penalty', teamId: 'away',
    period: 1, timeInPeriod: '04:00',
  }];
  const c = load(
    ['applyGoalPenaltyDecisionToExistingPenalty'],
    {
      updateEventInBackend: async event => { events = [event]; },
      setActivePenalties: update => { penalties = update(penalties); },
      setEventFeed: update => { events = update(events); },
      setGoalModalError() {},
      trace() {},
    },
  );
  const saved = await c.applyGoalPenaltyDecisionToExistingPenalty(
    events[0],
    { localId: 'goal', eventType: 'Goal', teamId: 'home', period: 1, timeInPeriod: '04:03' },
    true,
  );
  assert.equal(saved, true);
  assert.equal(penalties.length, 0);
  assert.equal(events[0].washedOutByGoal, true);
  assert.equal(events[0].goalPenaltyDisposition, 'NoTimeServedDueToGoal');
  assert.equal(events[0].relatedGoalClientEventId, 'goal');
});

test('goal and penalty buttons use grace timing and shots default off', () => {
  const appSource = fs.readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8');
  assert.match(appSource, /Shot:\s*false/);
  assert.match(appSource, /Date\.now\(\) \+ 10000/);
  assert.match(appSource, /handleGoalButtonPress[\s\S]*selectEventTimeContext/);
  assert.match(appSource, /handlePenaltyButtonPress[\s\S]*selectEventTimeContext/);
  assert.match(appSource, /Potential Goal\/Penalty Same Stoppage/);
  assert.match(appSource, /Did the goal cancel the penalty time\?/);
  assert.match(appSource, />No</);
  assert.match(appSource, />Yes</);
});

test('opening and closing event options only changes the modal state', () => {
  const calls = [];
  const event = Object.freeze({ eventType: 'Goal', period: 2, timeInPeriod: '08:42' });
  const c = load(['openEventActions', 'closeEventActions'], {
    setEventActionModal: value => calls.push(value),
  });
  c.openEventActions(event);
  assert.equal(calls[0].event, event);
  assert.equal(calls[0].visible, true);
  c.closeEventActions();
  assert.equal(calls[1], null);
});
