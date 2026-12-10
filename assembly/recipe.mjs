import { distinct, key, list, localSource } from '../origin/catalog.mjs';

function literalStep(value) {
  if (typeof value.text !== 'string' || !value.text.length || value.text.includes('\r')) {
    throw new Error('expected nonempty LF-normalized glue');
  }
  return {
    id: key(value.id, 'piece'),
    kind: 'literal',
    text: value.text,
    source: null,
  };
}

function connectionText(value) {
  if (typeof value.text !== 'string' || !value.text.length || value.text.includes('\r')) {
    throw new Error('expected nonempty LF-normalized typographic connection text');
  }
  if (!/^[ \t\n]+$/.test(value.text)) {
    throw new Error('typographic connection must contain only spaces, tabs and line breaks: ' + value.id);
  }
  return value.text;
}

function endpointPair(raw, label) {
  const pair = raw.between ?? (raw.first !== undefined && raw.last !== undefined
    ? [raw.first, raw.last]
    : null);
  if (!Array.isArray(pair) || pair.length !== 2 || pair.some(id => typeof id !== 'string')) {
    throw new Error(label + ' needs a between: [left-piece, right-piece] pair');
  }
  return pair;
}

function connectionStep(value) {
  return {
    id: key(value.id, 'connection piece'),
    kind: 'connection',
    title: typeof value.title === 'string' && value.title.trim() ? value.title : value.id,
    text: connectionText(value),
    betweenRaw: value.between ?? null,
    firstRaw: value.first ?? null,
    lastRaw: value.last ?? null,
    first: null,
    last: null,
  };
}

function sourceStep(value, catalog) {
  const source = catalog.require(localSource(value.source));
  const start = value.start ?? source.grid.position(0);
  const end = value.end ?? source.grid.position(source.text.length);
  const range = source.grid.interval(start, end);
  return {
    id: key(value.id, 'piece'),
    kind: 'copy',
    text: source.text.slice(range.from, range.until),
    source: source.name,
    start: range.start,
    end: range.end,
  };
}

function validateWindow(raw, byId) {
  const id = key(raw.id, 'window');
  const first = byId.get(raw.first);
  const last = byId.get(raw.last);
  if (first === undefined || last === undefined || last < first) {
    throw new Error('window ' + id + ' has invalid piece bounds');
  }
  return {
    id,
    title: String(raw.title || id),
    first: raw.first,
    last: raw.last,
  };
}

// A connection must sit exactly in the gap between two copy steps. When the
// endpoints are explicit they have to name the two steps surrounding the
// connection itself; otherwise the neighboring steps are inferred.
function finalizeStepConnections(steps, byId) {
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step.kind !== 'connection') {
      continue;
    }
    let firstId;
    let lastId;
    if (step.betweenRaw || (step.firstRaw !== null && step.lastRaw !== null)) {
      const pair = step.betweenRaw ?? [step.firstRaw, step.lastRaw];
      if (!Array.isArray(pair) || pair.length !== 2) {
        throw new Error('connection ' + step.id + ' needs between endpoints');
      }
      [firstId, lastId] = pair;
      if (typeof firstId !== 'string' || typeof lastId !== 'string') {
        throw new Error('connection ' + step.id + ' endpoints must be piece ids');
      }
    } else {
      firstId = steps[index - 1]?.id ?? null;
      lastId = steps[index + 1]?.id ?? null;
    }
    const firstIndex = byId.get(firstId);
    const lastIndex = byId.get(lastId);
    if (firstIndex === undefined || lastIndex === undefined) {
      throw new Error('connection ' + step.id + ' references an unknown piece');
    }
    if (steps[firstIndex].kind !== 'copy' || steps[lastIndex].kind !== 'copy') {
      throw new Error('connection ' + step.id + ' must join two copied source segments');
    }
    if (firstIndex !== index - 1 || lastIndex !== index + 1) {
      throw new Error('connection ' + step.id + ' must lie exactly between its two source pieces');
    }
    step.first = firstId;
    step.last = lastId;
    delete step.betweenRaw;
    delete step.firstRaw;
    delete step.lastRaw;
  }
}

function parseRegistryConnections(raw, stepIds) {
  if (raw.connections === undefined) {
    return [];
  }
  const registry = list(raw.connections, 'recipe connections');
  const seen = new Set(stepIds);
  return registry.map(rawConnection => {
    const id = key(rawConnection.id, 'connection');
    if (seen.has(id)) {
      throw new Error('duplicate connection or piece id: ' + id);
    }
    seen.add(id);
    const [first, last] = endpointPair(rawConnection, 'connection ' + id);
    return {
      id,
      title: typeof rawConnection.title === 'string' && rawConnection.title.trim()
        ? rawConnection.title : id,
      text: connectionText({ ...rawConnection, id }),
      first,
      last,
    };
  });
}

export class AssemblyRecipe {
  constructor(raw, catalog, regions) {
    this.label = String(raw.label || 'Workspace rehearsal');
    this.file = localSource(raw.file);
    if (this.file.includes('/')) {
      throw new Error('bundle name must be a leaf filename');
    }
    this.steps = list(raw.steps, 'assembly steps').map(step => {
      if (step.kind === 'copy') {
        return sourceStep(step, catalog);
      }
      if (step.kind === 'literal') {
        return literalStep(step);
      }
      if (step.kind === 'connection') {
        return connectionStep(step);
      }
      throw new Error('unknown assembly step: ' + step.kind);
    });
    if (!this.steps.length) {
      throw new Error('empty assembly plan');
    }
    const ids = distinct(this.steps.map(step => step.id), 'piece');
    const byId = new Map(ids.map((id, index) => [id, index]));
    finalizeStepConnections(this.steps, byId);
    this.registryConnections = parseRegistryConnections(raw, ids);
    distinct([...ids, ...this.registryConnections.map(item => item.id)], 'connection');
    for (const connection of this.registryConnections) {
      const firstIndex = byId.get(connection.first);
      const lastIndex = byId.get(connection.last);
      if (firstIndex === undefined || lastIndex === undefined) {
        throw new Error('connection ' + connection.id + ' references an unknown piece');
      }
      if (this.steps[firstIndex].kind !== 'copy' || this.steps[lastIndex].kind !== 'copy') {
        throw new Error('connection ' + connection.id + ' must join two copied source segments');
      }
      if (lastIndex !== firstIndex + 1) {
        throw new Error('connection ' + connection.id + ' must sit in one adjacency between its pieces');
      }
      connection.firstIndex = firstIndex;
    }
    const adjacencies = new Set();
    for (const step of this.steps) {
      if (step.kind === 'connection') {
        const keyPair = step.first + '>' + step.last;
        if (adjacencies.has(keyPair)) {
          throw new Error('duplicate connection for adjacency ' + keyPair);
        }
        adjacencies.add(keyPair);
      }
    }
    for (const connection of this.registryConnections) {
      const keyPair = connection.first + '>' + connection.last;
      if (adjacencies.has(keyPair)) {
        throw new Error('duplicate connection for adjacency ' + keyPair);
      }
      adjacencies.add(keyPair);
    }
    this.windows = list(raw.windows, 'workbench windows').map(rawWindow => validateWindow(rawWindow, byId));
    distinct(this.windows.map(window => window.id), 'window');
    this.sites = list(raw.sites, 'diagnostic sites').map(site => {
      const region = regions.require(site.region);
      return {
        label: key(site.label, 'site label'),
        region: region.id,
      };
    });
    distinct(this.sites.map(site => site.label), 'site label');
  }

  // All registered connections in emission order: connection steps travel
  // with the step stream; registry connections are woven into one adjacency.
  connectionDefinitions() {
    const stepConnections = this.steps
      .filter(step => step.kind === 'connection')
      .map(step => ({
        id: step.id,
        title: step.title,
        text: step.text,
        first: step.first,
        last: step.last,
      }));
    return [...stepConnections, ...this.registryConnections];
  }

  registryConnectionsAfter(pieceId) {
    return this.registryConnections.filter(connection => connection.first === pieceId);
  }

  placeWindows(pieces) {
    const byId = new Map(pieces.map(piece => [piece.id, piece]));
    return this.windows.map(window => ({
      id: window.id,
      title: window.title,
      start: byId.get(window.first).start,
      end: byId.get(window.last).end,
    }));
  }

  placeConnections(pieces) {
    const byId = new Map(pieces.map(piece => [piece.id, piece]));
    return this.connectionDefinitions().map(definition => {
      const piece = byId.get(definition.id);
      if (!piece || piece.kind !== 'connection') {
        throw new Error('connection was not placed by the assembler: ' + definition.id);
      }
      return {
        id: definition.id,
        title: definition.title,
        text: definition.text,
        first: definition.first,
        last: definition.last,
        start: piece.start,
        end: piece.end,
        from: piece.from,
        until: piece.until,
      };
    });
  }
}
