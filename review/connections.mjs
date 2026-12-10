// Registered typographic connections.
//
// A connection is recipe-registered typographic glue (indentation, line
// breaks and other whitespace) that the assembler inserts at one fixed
// adjacency between two copied source pieces. It has no original manuscript
// of its own, so it can never become a source excerpt or a responsibility
// length. A window may carry a connection only when the whole registered
// range is selected and the gap is directly flanked by two verified,
// region-registered source segments. A connection cut by a selection edge
// is only reported for manual review; ordinary assembly literals (comments,
// banners, launch code) keep producing plain coverage gaps and block.

export const CONNECTION_EDGE_REASON = 'connection-edge';

export function connectionRecords(workspace) {
  return workspace.manifest.connections ?? [];
}

export function requireConnection(workspace, id) {
  const connection = connectionRecords(workspace).find(item => item.id === id);
  if (!connection) {
    throw new Error('connection not registered in this build: ' + id);
  }
  return connection;
}

function sameReasonSpans(parts) {
  const spans = [];
  for (let index = 0; index < parts.length; ) {
    const part = parts[index];
    if (!part.reason) {
      index += 1;
      continue;
    }
    let end = index + 1;
    let units = part.length;
    while (end < parts.length && parts[end].reason === part.reason) {
      units += parts[end].length;
      end += 1;
    }
    spans.push({
      reason: part.reason,
      from: part.from,
      until: parts[end - 1].until,
      start: part.start,
      end: parts[end - 1].end,
      units,
      partStart: index,
      partEnd: end,
    });
    index = end;
  }
  return spans;
}

function pieceById(workspace, id) {
  return workspace.manifest.pieces.find(piece => piece.id === id) ?? null;
}

function flankIsVerified(part, piece, boundary, side) {
  const adjacent = side === 'left' ? part?.until === boundary : part?.from === boundary;
  return Boolean(adjacent && part && !part.reason && part.originalStart && part.region
    && part.source === piece?.source
    && part.from >= piece.from && part.until <= piece.until);
}

function edgeKind(connection, span, leftPart, rightPart) {
  const cutsStart = span.from > connection.from;
  const cutsEnd = span.until < connection.until;
  if (cutsStart && cutsEnd) {
    return 'inside';
  }
  if (cutsStart) {
    // The selection start boundary falls inside the registered range, so the
    // connection's left edge (and its left source segment) is outside the window.
    return 'start';
  }
  if (cutsEnd) {
    // The selection end boundary falls inside the registered range.
    return 'end';
  }
  // The whole registered range is selected; the window boundary sits exactly
  // on one of the connection's own edges and excluded a flanking source part.
  const leftPresent = Boolean(leftPart && !leftPart.reason && leftPart.region);
  const rightPresent = Boolean(rightPart && !rightPart.reason && rightPart.region);
  if (!leftPresent && !rightPresent) {
    return 'both';
  }
  if (!leftPresent) {
    return 'start';
  }
  if (!rightPresent) {
    return 'end';
  }
  return 'flanks';
}

function carriedRecord(connection, leftPart, rightPart, workspace) {
  const leftRegion = workspace.regions.require(leftPart.region);
  const rightRegion = workspace.regions.require(rightPart.region);
  return {
    id: connection.id,
    title: connection.title,
    text: connection.text,
    first: connection.first,
    last: connection.last,
    start: connection.start,
    end: connection.end,
    from: connection.from,
    until: connection.until,
    units: connection.until - connection.from,
    left: {
      piece: connection.first,
      source: leftPart.source,
      region: leftPart.region,
      owner: leftRegion.owner,
      generatedEnd: leftPart.end,
    },
    right: {
      piece: connection.last,
      source: rightPart.source,
      region: rightPart.region,
      owner: rightRegion.owner,
      generatedStart: rightPart.start,
    },
  };
}

function pendingIssue(connection, span, edge, leftPart, rightPart) {
  return {
    type: 'connection',
    reason: CONNECTION_EDGE_REASON,
    connection: connection.id,
    title: connection.title,
    edge,
    start: span.start,
    end: span.end,
    from: span.from,
    until: span.until,
    units: span.units,
    connectionStart: connection.start,
    connectionEnd: connection.end,
    connectionFrom: connection.from,
    connectionUntil: connection.until,
    connectionUnits: connection.until - connection.from,
    leftRegion: leftPart?.region ?? null,
    rightRegion: rightPart?.region ?? null,
  };
}

// Classify every unattributed span of an inspected selection against the
// recipe registry. Returns blocking issues plus the connections that may
// ride along with the window.
export function classifyCoverage(workspace, coverage) {
  const connections = connectionRecords(workspace);
  const issues = [];
  const carried = [];
  for (const span of sameReasonSpans(coverage.parts)) {
    const overlaps = connections.filter(connection =>
      connection.from < span.until && connection.until > span.from);
    if (overlaps.length === 0) {
      issues.push({
        type: 'coverage',
        reason: span.reason,
        start: span.start,
        end: span.end,
        from: span.from,
        until: span.until,
        units: span.units,
      });
      continue;
    }
    const connection = overlaps[0];
    const leftPiece = pieceById(workspace, connection.first);
    const rightPiece = pieceById(workspace, connection.last);
    const leftPart = coverage.parts[span.partStart - 1] ?? null;
    const rightPart = coverage.parts[span.partEnd] ?? null;
    const exactRange = span.from === connection.from && span.until === connection.until;
    const leftOk = exactRange && flankIsVerified(leftPart, leftPiece, connection.from, 'left');
    const rightOk = exactRange && flankIsVerified(rightPart, rightPiece, connection.until, 'right');
    if (leftOk && rightOk) {
      carried.push(carriedRecord(connection, leftPart, rightPart, workspace));
      continue;
    }
    issues.push(pendingIssue(
      connection,
      span,
      edgeKind(connection, span, leftPart, rightPart),
      leftPart,
      rightPart,
    ));
  }
  return { issues, carried };
}

// Review one registered connection on its own, independent of a ticket.
export function describeConnection(workspace, id) {
  const connection = requireConnection(workspace, id);
  const inspection = workspace.trace.inspect(connection.start, connection.end);
  return {
    connection,
    inspection,
    endpoints: {
      first: pieceById(workspace, connection.first),
      last: pieceById(workspace, connection.last),
    },
  };
}
