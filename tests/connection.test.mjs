import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspace } from '../assembly/workspace.mjs';
import { ObservationLog } from '../diagnostics/observations.mjs';
import { HandoffDesk } from '../review/handoff.mjs';
import { checkReceipt } from '../review/receipt-check.mjs';
import { classifyCoverage, describeConnection } from '../review/connections.mjs';
import { readiness } from '../review/readiness.mjs';
import { parseArguments } from '../cli/options.mjs';
import { point } from '../origin/text.mjs';
import { fixture, fullReadings, readings, resource, selection } from './fixtures.mjs';

const customSources = [
  { name: 'src/a.js', text: 'alpha();' },
  { name: 'src/b.js', text: 'beta();' },
];

function customDefinition(overrides = {}) {
  return {
    label: '连接登记夹具',
    file: 'custom.js',
    sourceFiles: ['src/a.js', 'src/b.js'],
    regions: [
      {
        id: 'a', title: '甲段', owner: 'oa', source: 'src/a.js',
        start: { line: 0, column: 0 }, end: { line: 0, column: 8 },
      },
      {
        id: 'b', title: '乙段', owner: 'ob', source: 'src/b.js',
        start: { line: 0, column: 0 }, end: { line: 0, column: 7 },
      },
    ],
    sites: [{ label: 'a-check', region: 'a' }],
    steps: [
      { id: 'left', kind: 'copy', source: 'src/a.js' },
      { id: 'right', kind: 'copy', source: 'src/b.js' },
    ],
    connections: [
      { id: 'c-glue', title: '两段缩进', text: '  ', first: 'left', last: 'right' },
    ],
    windows: [{ id: 'all', title: '全程', first: 'left', last: 'right' }],
    ...overrides,
  };
}

test('sample registers the indentation connection exactly between the east and west copies', async () => {
  const workspace = await fixture();
  const connection = workspace.manifest.connections.find(item => item.id === 'east-west-indent');
  assert.ok(connection);
  assert.equal(connection.title, '东西段缩进连接');
  assert.equal(connection.text, '\n  ');
  assert.equal(connection.first, 'east-copy');
  assert.equal(connection.last, 'west-copy');
  const piece = workspace.manifest.pieces.find(item => item.id === 'east-west-indent');
  assert.equal(piece.kind, 'connection');
  assert.deepEqual({ from: piece.from, until: piece.until }, { from: connection.from, until: connection.until });
  assert.deepEqual(piece.start, connection.start);
  assert.deepEqual(piece.end, connection.end);
  assert.equal(workspace.bundle.slice(connection.from, connection.until), connection.text);
  const east = workspace.manifest.pieces.find(item => item.id === 'east-copy');
  const west = workspace.manifest.pieces.find(item => item.id === 'west-copy');
  assert.deepEqual(connection.start, east.end);
  assert.deepEqual(connection.end, west.start);

  const described = describeConnection(workspace, 'east-west-indent');
  assert.equal(described.connection.id, 'east-west-indent');
  assert.equal(described.inspection.units, 3);
  assert.deepEqual(described.inspection.problems, { unmapped: 3 });
  assert.equal(described.endpoints.first.id, 'east-copy');
  assert.equal(described.endpoints.last.id, 'west-copy');
  assert.throws(() => describeConnection(workspace, 'missing'), /not registered/);
});

test('classifyCoverage carries only the exact full connection flanked by verified source parts', async () => {
  const workspace = await fixture();
  const conn = workspace.manifest.connections[0];
  const classify = (start, end) =>
    classifyCoverage(workspace, workspace.trace.inspect(start, end));
  const transect = selection(workspace, 'transect');

  const full = classify(transect.start, transect.end);
  assert.deepEqual(full.carried.map(item => item.id), ['east-west-indent']);
  assert.deepEqual(full.issues, []);
  const carried = full.carried[0];
  assert.equal(carried.units, 3);
  assert.equal(carried.text, '\n  ');
  assert.equal(carried.left.piece, 'east-copy');
  assert.equal(carried.left.region, 'east');
  assert.equal(carried.left.owner, 'terrain');
  assert.equal(carried.right.piece, 'west-copy');
  assert.equal(carried.right.region, 'west');
  assert.equal(carried.right.owner, 'hydro');

  // One verified UTF-16 unit of each flanking segment inside the selection is enough.
  const tails = classify(point(5, 1), point(6, 3));
  assert.deepEqual(tails.carried.map(item => item.id), ['east-west-indent']);

  // A selection that starts before the connection and ends inside it cuts the end.
  const endCut = classify(point(5, 1), point(6, 1));
  assert.equal(endCut.carried.length, 0);
  assert.equal(endCut.issues[0].reason, 'connection-edge');
  assert.equal(endCut.issues[0].edge, 'end');
  assert.equal(endCut.issues[0].connection, 'east-west-indent');

  // A selection that starts inside the glue and reaches the connection end cuts the start.
  const startCut = classify(point(6, 0), point(6, 2));
  assert.equal(startCut.issues[0].edge, 'start');
  assert.equal(startCut.issues[0].units, 2);

  // A one-unit sliver strictly inside the registered range.
  const inside = classify(point(6, 0), point(6, 1));
  assert.equal(inside.issues[0].edge, 'inside');
  assert.equal(inside.issues[0].units, 1);

  // The connection alone excludes both flanking source segments.
  const alone = classify(conn.start, conn.end);
  assert.equal(alone.carried.length, 0);
  assert.equal(alone.issues[0].edge, 'both');
  assert.equal(alone.issues[0].connectionUnits, 3);
  assert.equal(alone.issues[0].leftRegion, null);
  assert.equal(alone.issues[0].rightRegion, null);

  // Exact full range but only one flank present because the window stops at a connection edge.
  const onlyRight = classify(conn.start, transect.end);
  assert.equal(onlyRight.issues[0].edge, 'start');
  const onlyLeft = classify(transect.start, conn.end);
  assert.equal(onlyLeft.issues[0].edge, 'end');
});

test('ordinary assembly comment gaps remain plain blocking coverage issues', async () => {
  const workspace = await fixture();
  const crossMargin = selection(workspace, 'cross-margin');
  const classification = classifyCoverage(
    workspace, workspace.trace.inspect(crossMargin.start, crossMargin.end),
  );
  assert.deepEqual(classification.carried, []);
  assert.equal(classification.issues.length, 1);
  assert.equal(classification.issues[0].type, 'coverage');
  assert.equal(classification.issues[0].reason, 'unmapped');
  assert.equal(classification.issues[0].units, 26);
});

test('transect ticket carries the connection for review while excerpts and responsibility units count only manuscripts', async () => {
  const workspace = await fixture();
  const log = new ObservationLog(workspace, resource);
  const run = log.collect(fullReadings(workspace));
  const desk = new HandoffDesk(workspace, log);
  const bounds = selection(workspace, 'transect');

  const decision = desk.evaluate(bounds, run.id);
  assert.equal(decision.allowed, true);
  assert.equal(decision.connections.length, 1);
  assert.deepEqual(decision.assignments.map(item => [item.region, item.units]), [
    ['east', 163],
    ['west', 163],
  ]);

  const issued = desk.issue(bounds, run.id);
  assert.ok(issued.receipt);
  const receipt = issued.receipt;
  assert.equal(receipt.connections.length, 1);
  assert.equal(receipt.connections[0].id, 'east-west-indent');
  assert.equal(receipt.connections[0].units, 3);
  assert.equal(receipt.excerpts.length, 2);

  const grid = workspace.trace.grid;
  const excerptUnits = receipt.excerpts.reduce((total, excerpt) =>
    total + grid.interval(excerpt.generatedStart, excerpt.generatedEnd).length, 0);
  assert.equal(excerptUnits, 326);
  for (const excerpt of receipt.excerpts) {
    const range = grid.interval(excerpt.generatedStart, excerpt.generatedEnd);
    assert.ok(range.until <= 177 || range.from >= 180);
    assert.equal(excerpt.text, workspace.catalog.excerpt(excerpt.source, excerpt.start, excerpt.end).text);
  }
  assert.equal(checkReceipt(workspace, receipt).valid, true);

  // Removing the connection from the packet is detected against the classifier.
  const dropped = structuredClone(receipt);
  dropped.connections = [];
  const droppedCheck = checkReceipt(workspace, dropped);
  assert.equal(droppedCheck.valid, false);
  assert.ok(droppedCheck.issues.some(issue => issue.code === 'receipt-connection-classification'));

  // Moving the connection range is detected against the manifest record.
  const shifted = structuredClone(receipt);
  shifted.connections[0].generatedStart = point(5, 1);
  const shiftedCheck = checkReceipt(workspace, shifted);
  assert.equal(shiftedCheck.valid, false);
  assert.ok(shiftedCheck.issues.some(issue => issue.code === 'receipt-connection-range'));
});

test('an edge-cut connection blocks issuance even with witnesses on both source regions', async () => {
  const workspace = await fixture();
  const log = new ObservationLog(workspace, resource);
  const run = log.collect(fullReadings(workspace));
  const desk = new HandoffDesk(workspace, log);
  const conn = workspace.manifest.connections[0];
  // Window starts inside the indentation and keeps the west segment fully.
  const edgeSelection = { build: workspace.id, start: point(6, 0), end: selection(workspace, 'transect').end };
  const decision = desk.evaluate(edgeSelection, run.id);
  assert.equal(decision.allowed, false);
  assert.equal(decision.connections.length, 0);
  assert.ok(decision.issues.some(issue =>
    issue.reason === 'connection-edge' && issue.connection === conn.id && issue.edge === 'start'));
  const output = desk.issue(edgeSelection, run.id);
  assert.equal(output.receipt, null);
  assert.equal(desk.inventory().length, 0);
});

test('readiness reports connection units and per-window carried and pending connections', async () => {
  const workspace = await fixture();
  const ready = readiness(workspace);
  assert.equal(ready.issues.length, 0);
  assert.equal(ready.connectionUnits, 3);
  const transect = ready.windows.find(item => item.id === 'transect');
  assert.deepEqual(transect.connections, [{
    id: 'east-west-indent', units: 3, first: 'east-copy', last: 'west-copy',
  }]);
  assert.deepEqual(transect.pendingConnections, []);
  assert.equal(transect.blockingIssues.length, 0);
  const crossMargin = ready.windows.find(item => item.id === 'cross-margin');
  assert.deepEqual(crossMargin.connections, []);
  assert.deepEqual(crossMargin.pendingConnections, []);
  assert.equal(crossMargin.blockingIssues[0].reason, 'unmapped');
});

test('the top-level connections registry shape places and carries a connection', () => {
  const workspace = createWorkspace(customDefinition(), customSources);
  const connection = workspace.manifest.connections[0];
  assert.equal(connection.id, 'c-glue');
  assert.equal(connection.text, '  ');
  const window = workspace.manifest.windows[0];
  const classification = classifyCoverage(
    workspace, workspace.trace.inspect(window.start, window.end),
  );
  assert.deepEqual(classification.carried.map(item => item.id), ['c-glue']);
  assert.equal(classification.carried[0].left.region, 'a');
  assert.equal(classification.carried[0].right.region, 'b');
  assert.equal(readiness(workspace).connectionUnits, 2);
});

test('recipe validation rejects unsafe connection registrations', () => {
  const throwsRecipe = (definition, fragment) =>
    assert.throws(() => createWorkspace(definition, customSources), fragment);

  throwsRecipe(customDefinition({
    steps: [
      { id: 'left', kind: 'copy', source: 'src/a.js' },
      { id: 'bad-glue', kind: 'connection', text: ' /* comment */ ', between: ['left', 'right'] },
      { id: 'right', kind: 'copy', source: 'src/b.js' },
    ],
    connections: [],
  }), /only spaces, tabs and line breaks/);

  throwsRecipe(customDefinition({
    connections: [
      { id: 'c', text: '  ', first: 'left', last: 'note' },
    ],
    steps: [
      { id: 'left', kind: 'copy', source: 'src/a.js' },
      { id: 'note', kind: 'literal', text: '\n' },
      { id: 'right', kind: 'copy', source: 'src/b.js' },
    ],
  }), /must join two copied source segments/);

  throwsRecipe(customDefinition({
    connections: [],
    steps: [
      { id: 'left', kind: 'copy', source: 'src/a.js' },
      { id: 'right', kind: 'copy', source: 'src/b.js' },
      { id: 'trail', kind: 'literal', text: 'tail\n' },
      { id: 'late-glue', kind: 'connection', text: '\n', between: ['left', 'right'] },
    ],
  }), /must lie exactly between its two source pieces/);

  throwsRecipe(customDefinition({
    connections: [
      { id: 'c', text: '\n', first: 'left', last: 'right' },
    ],
    steps: [
      { id: 'left', kind: 'copy', source: 'src/a.js' },
      { id: 'gap', kind: 'literal', text: '\n' },
      { id: 'right', kind: 'copy', source: 'src/b.js' },
    ],
  }), /must sit in one adjacency between its pieces/);

  throwsRecipe(customDefinition({
    connections: [
      { id: 'c1', text: ' ', first: 'left', last: 'right' },
      { id: 'c2', text: '\n', first: 'left', last: 'right' },
    ],
  }), /duplicate connection for adjacency left>right/);

  throwsRecipe(customDefinition({
    connections: [
      { id: 'c', text: ' ', first: 'left', last: 'ghost' },
    ],
  }), /references an unknown piece/);

  throwsRecipe(customDefinition({
    connections: [
      { id: 'left', text: ' ', first: 'left', last: 'right' },
    ],
  }), /duplicate connection or piece id: left/);
});

test('trace CLI parsing supports --connection and keeps the range modes exclusive', () => {
  const parsed = parseArguments(['trace', '--connection', 'east-west-indent']);
  assert.equal(parsed.options.connection, 'east-west-indent');
  assert.equal(parsed.options.window, undefined);
  assert.equal(parsed.options.from, undefined);

  assert.throws(
    () => parseArguments(['trace', '--connection', 'c', '--window', 'transect']),
    /exactly one of --window, --connection or both --from and --to/,
  );
  assert.throws(
    () => parseArguments(['trace', '--connection', 'c', '--from', '1:1']),
    /use both --from and --to/,
  );
  assert.throws(
    () => parseArguments(['trace', '--from', '1:2', '--to', '3:4', '--window', 'transect']),
    /exactly one/,
  );
});

test('custom connection workspace can issue and verify a receipt with its own witnesses', async () => {
  const definition = customDefinition({
    sites: [
      { label: 'a-check', region: 'a' },
      { label: 'b-check', region: 'b' },
    ],
  });
  const workspace = createWorkspace(definition, customSources);
  const resourceUrl = 'http://127.0.0.1:4177/owned/' + workspace.id + '/custom.js';
  const log = new ObservationLog(workspace, resourceUrl);
  const grid = workspace.trace.grid;
  const stackAt = pieceId => {
    const piece = workspace.manifest.pieces.find(item => item.id === pieceId);
    const observed = grid.position(piece.from + 1);
    return 'Error: custom\n'
      + '    at survey (' + resourceUrl + ':' + (observed.line + 1) + ':' + (observed.column + 1) + ')\n'
      + '    at shell (http://127.0.0.1:4177/client.mjs:1:1)';
  };
  const batch = readings(workspace, [
    { label: 'a-check', at: 4, stack: stackAt('left') },
    { label: 'b-check', at: 5, stack: stackAt('right') },
  ], resourceUrl);
  const run = log.collect(batch);
  const desk = new HandoffDesk(workspace, log);
  const window = workspace.manifest.windows[0];
  const issued = desk.issue({ build: workspace.id, start: window.start, end: window.end }, run.id);
  assert.ok(issued.receipt, issued.decision.issues.map(item => item.code || item.reason));
  assert.deepEqual(issued.receipt.connections.map(item => item.id), ['c-glue']);
  assert.equal(issued.receipt.excerpts.length, 2);
  assert.deepEqual(issued.receipt.assignments.map(item => item.region), ['a', 'b']);
  assert.equal(checkReceipt(workspace, issued.receipt).valid, true);
});
