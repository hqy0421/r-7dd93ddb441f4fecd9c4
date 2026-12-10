import { distinct, key, list, localSource } from '../origin/catalog.mjs';

function requireDigest(value, label) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new Error('invalid digest for ' + label);
  }
}

function verifyCatalog(entries, catalog) {
  const declared = new Set();
  for (const descriptor of list(entries, 'catalog entries')) {
    const name = localSource(descriptor.name);
    if (declared.has(name)) {
      throw new Error('publication repeats source: ' + name);
    }
    declared.add(name);
    const source = catalog.require(name);
    requireDigest(descriptor.digest, name);
    if (descriptor.digest !== source.hash) {
      throw new Error('source body differs from publication: ' + name);
    }
    if (descriptor.lines !== source.grid.lines.length || descriptor.units !== source.text.length) {
      throw new Error('source dimensions differ from publication: ' + name);
    }
  }
  for (const source of catalog.documents.keys()) {
    if (!declared.has(source)) {
      throw new Error('source missing from publication inventory: ' + source);
    }
  }
}

function verifyPieces(manifest, document, catalog) {
  const byId = new Map();
  const generated = document.generated;
  let cursor = 0;
  for (const piece of list(manifest.pieces, 'placed pieces')) {
    key(piece.id, 'placed piece');
    if (byId.has(piece.id)) {
      throw new Error('publication repeats piece: ' + piece.id);
    }
    const range = generated.interval(piece.start, piece.end);
    if (range.from !== cursor || piece.from !== range.from || piece.until !== range.until) {
      throw new Error('piece is not at its recorded position: ' + piece.id);
    }
    if (piece.kind === 'literal') {
      if (piece.source !== null || piece.originalStart !== null || piece.originalEnd !== null) {
        throw new Error('literal cannot declare a source interval');
      }
    } else if (piece.kind === 'connection') {
      if (piece.source !== null || piece.originalStart !== null || piece.originalEnd !== null) {
        throw new Error('connection cannot declare a source interval: ' + piece.id);
      }
      if (typeof piece.first !== 'string' || typeof piece.last !== 'string') {
        throw new Error('connection is missing its endpoint pieces: ' + piece.id);
      }
    } else if (piece.kind === 'copy') {
      const source = catalog.require(piece.source);
      const original = source.grid.slice(piece.originalStart, piece.originalEnd);
      if (original !== generated.text.slice(range.from, range.until)) {
        throw new Error('piece differs from assembly input: ' + piece.id);
      }
    } else {
      throw new Error('unknown piece type');
    }
    byId.set(piece.id, piece);
    cursor = range.until;
  }
  if (!byId.size) {
    throw new Error('publication has no placed pieces');
  }
  const footer = '\n//# sourceMappingURL=' + manifest.file + '.map\n';
  if (generated.text.slice(cursor) !== footer) {
    throw new Error('unexpected text after last assembly piece');
  }
  return byId;
}

function verifyWindows(windows, document, pieces) {
  const ids = [];
  const starts = new Set([...pieces.values()].map(piece => piece.from));
  const ends = new Set([...pieces.values()].map(piece => piece.until));
  for (const window of list(windows, 'windows')) {
    const id = key(window.id, 'published window');
    if (typeof window.title !== 'string' || !window.title.trim()) {
      throw new Error('window has no display title: ' + id);
    }
    const range = document.generated.interval(window.start, window.end);
    if (!starts.has(range.from) || !ends.has(range.until)) {
      throw new Error('window does not start and end at pieces: ' + id);
    }
    ids.push(id);
  }
  distinct(ids, 'published window');
  if (!ids.length) {
    throw new Error('publication needs a starting window');
  }
}

function verifyConnections(manifest, document, pieces) {
  const declared = list(manifest.connections ?? [], 'connections');
  const ids = [];
  const connectionPieces = new Set();
  for (const connection of declared) {
    const id = key(connection.id, 'published connection');
    ids.push(id);
    if (typeof connection.title !== 'string' || !connection.title.trim()) {
      throw new Error('connection has no display title: ' + id);
    }
    if (typeof connection.text !== 'string' || !/^[ \t\n]+$/.test(connection.text)) {
      throw new Error('connection must be whitespace-only typographic glue: ' + id);
    }
    const piece = pieces.get(id);
    if (!piece || piece.kind !== 'connection') {
      throw new Error('connection is not placed as a connection piece: ' + id);
    }
    connectionPieces.add(id);
    const range = document.generated.interval(connection.start, connection.end);
    if (range.from !== piece.from || range.until !== piece.until
        || range.from !== connection.from || range.until !== connection.until) {
      throw new Error('connection is not at its recorded position: ' + id);
    }
    if (document.generated.text.slice(range.from, range.until) !== connection.text) {
      throw new Error('connection text differs from the bundle: ' + id);
    }
    const first = pieces.get(connection.first);
    const last = pieces.get(connection.last);
    if (!first || first.kind !== 'copy' || !last || last.kind !== 'copy') {
      throw new Error('connection ' + id + ' must join two copied pieces');
    }
    const ordered = list(manifest.pieces, 'placed pieces');
    const indexOf = new Map(ordered.map((item, index) => [item.id, index]));
    const at = indexOf.get(id);
    if (indexOf.get(connection.first) !== at - 1 || indexOf.get(connection.last) !== at + 1) {
      throw new Error('connection ' + id + ' is not exactly between its source pieces');
    }
    if (first.until !== piece.from || piece.until !== last.from) {
      throw new Error('connection ' + id + ' does not bridge its endpoint ranges');
    }
  }
  distinct(ids, 'published connection');
  for (const piece of list(manifest.pieces, 'placed pieces')) {
    if (piece.kind === 'connection' && !connectionPieces.has(piece.id)) {
      throw new Error('connection piece missing from connection registry: ' + piece.id);
    }
  }
}

function verifySites(sites, regions) {
  const labels = [];
  for (const site of list(sites, 'sites')) {
    labels.push(key(site.label, 'diagnostic site'));
    regions.require(site.region);
  }
  distinct(labels, 'diagnostic site');
  if (!labels.length) {
    throw new Error('publication has no rehearsal sites');
  }
}

export function verifyPublication(manifest, document, catalog, regions) {
  if (document.file.includes('/')) {
    throw new Error('published script must have a leaf filename');
  }
  if (typeof manifest.title !== 'string' || !manifest.title.trim()) {
    throw new Error('publication needs a title');
  }
  verifyCatalog(manifest.catalog, catalog);
  const pieces = verifyPieces(manifest, document, catalog);
  verifyWindows(manifest.windows, document, pieces);
  verifyConnections(manifest, document, pieces);
  verifySites(manifest.sites, regions);
}
