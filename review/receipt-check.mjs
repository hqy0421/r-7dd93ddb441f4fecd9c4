import { isDeepStrictEqual } from 'node:util';
import { digest, list } from '../origin/catalog.mjs';
import { point } from '../origin/text.mjs';
import { readSelection } from './decision.mjs';
import { classifyCoverage } from './connections.mjs';

function addIssue(issues, code, detail) {
  issues.push({ code, detail });
}

function checkExcerpts(workspace, packet, bounds, issues) {
  const declared = list(packet.excerpts, 'receipt excerpts');
  const grid = workspace.trace.grid;
  const totals = new Map();
  const segments = [];
  for (const excerpt of declared) {
    const generated = grid.interval(excerpt.generatedStart, excerpt.generatedEnd);
    segments.push({ kind: 'excerpt', from: generated.from, until: generated.until, excerpt, generated });
    const original = workspace.catalog.excerpt(excerpt.source, excerpt.start, excerpt.end);
    if (original.text !== excerpt.text || original.digest !== excerpt.digest) {
      addIssue(issues, 'receipt-source-stale', excerpt.source);
    }
    if (grid.text.slice(generated.from, generated.until) !== original.text) {
      addIssue(issues, 'receipt-copy-mismatch', excerpt.generatedStart);
    }
    const trace = workspace.trace.window(generated.start, generated.end);
    const sourceGrid = workspace.catalog.require(excerpt.source).grid;
    const origin = sourceGrid.offset(excerpt.start);
    for (const part of trace) {
      if (part.reason || part.source !== excerpt.source || part.region !== excerpt.region
          || sourceGrid.offset(part.originalStart) !== origin + part.from - generated.from) {
        addIssue(issues, 'receipt-origin-mismatch', part.start);
        break;
      }
    }
    totals.set(excerpt.region, (totals.get(excerpt.region) || 0) + generated.length);
  }
  return { totals, segments };
}

function checkConnections(workspace, packet, bounds, issues, excerptSegments) {
  const declared = list(packet.connections ?? [], 'receipt connections');
  const registry = new Map((workspace.manifest.connections ?? []).map(item => [item.id, item]));
  const segments = [...excerptSegments];
  const declaredIds = new Set();
  for (const item of declared) {
    if (typeof item?.id !== 'string' || declaredIds.has(item.id)) {
      addIssue(issues, 'receipt-connection-repeated', item?.id ?? null);
      continue;
    }
    declaredIds.add(item.id);
    const connection = registry.get(item.id);
    if (!connection) {
      addIssue(issues, 'receipt-connection-unknown', item.id);
      continue;
    }
    const range = workspace.trace.grid.interval(item.generatedStart, item.generatedEnd);
    segments.push({ kind: 'connection', from: range.from, until: range.until, item, connection });
    if (range.from !== connection.from || range.until !== connection.until
        || !isDeepStrictEqual(item.generatedStart, connection.start)
        || !isDeepStrictEqual(item.generatedEnd, connection.end)) {
      addIssue(issues, 'receipt-connection-range', item.id);
    }
    if (item.text !== connection.text
        || workspace.trace.grid.text.slice(range.from, range.until) !== connection.text) {
      addIssue(issues, 'receipt-connection-text', item.id);
    }
    const trace = workspace.trace.window(item.generatedStart, item.generatedEnd);
    if (trace.some(part => !part.reason)) {
      addIssue(issues, 'receipt-connection-origin', item.id);
    }
  }
  // Excerpts carry every real-origin span; connections carry the registered
  // typographic gaps. Together they must tile the whole selected window.
  segments.sort((left, right) => left.from - right.from);
  const limit = workspace.trace.grid.offset(bounds.end);
  let cursor = workspace.trace.grid.offset(bounds.start);
  for (const segment of segments) {
    if (segment.from !== cursor || segment.until <= segment.from || segment.until > limit) {
      addIssue(issues, 'receipt-gap', workspace.trace.grid.position(cursor));
      break;
    }
    cursor = segment.until;
  }
  if (cursor !== limit || (declared.length === 0 && packet.excerpts.length === 0)) {
    addIssue(issues, 'receipt-incomplete', workspace.trace.grid.position(cursor));
  }
  // The ticket's connection set must be exactly what the publication and the
  // selected range classify as carryable, so a connection cannot be smuggled.
  const coverage = workspace.trace.inspect(bounds.start, bounds.end);
  const classification = classifyCoverage(workspace, coverage);
  const carryableIds = classification.carried.map(item => item.id).sort();
  const packetIds = [...declaredIds].sort();
  if (!isDeepStrictEqual(packetIds, carryableIds)) {
    addIssue(issues, 'receipt-connection-classification', { packet: packetIds, carryable: carryableIds });
  }
  return segments;
}

function verifyWitnesses(workspace, packet, issues) {
  const declared = list(packet.witnesses, 'receipt witnesses');
  const sites = new Map(workspace.manifest.sites.map(site => [site.label, site.region]));
  const seen = new Map();
  for (const item of declared) {
    if (seen.has(item.id)) {
      addIssue(issues, 'receipt-witness-repeated', item.id);
    }
    const location = workspace.trace.locate(point(item.generated.line, item.generated.column));
    if (location.reason || location.region !== item.region || sites.get(item.label) !== item.region
        || !isDeepStrictEqual(location.originalStart, item.original)) {
      addIssue(issues, 'receipt-witness-mismatch', item.id);
    }
    seen.set(item.id, item);
  }
  return seen;
}

function checkAssignments(workspace, packet, totals, witnesses, issues) {
  const regions = new Set();
  const used = new Set();
  for (const assignment of list(packet.assignments, 'receipt assignments')) {
    if (regions.has(assignment.region)) {
      addIssue(issues, 'receipt-region-repeated', assignment.region);
    }
    regions.add(assignment.region);
    const region = workspace.regions.require(assignment.region);
    if (region.owner !== assignment.owner || region.source !== assignment.source
        || assignment.units !== totals.get(assignment.region)) {
      addIssue(issues, 'receipt-assignment-mismatch', assignment.region);
    }
    const ids = list(assignment.evidence, 'assignment witness ids');
    if (!ids.length) {
      addIssue(issues, 'receipt-witness-missing', assignment.region);
    }
    for (const id of ids) {
      if (used.has(id) || witnesses.get(id)?.region !== assignment.region) {
        addIssue(issues, 'receipt-invalid-witness-use', id);
      }
      used.add(id);
    }
  }
  for (const region of totals.keys()) {
    if (!regions.has(region)) {
      addIssue(issues, 'receipt-region-missing', region);
    }
  }
  for (const id of witnesses.keys()) {
    if (!used.has(id)) {
      addIssue(issues, 'receipt-witness-unused', id);
    }
  }
}

export function checkReceipt(workspace, packet) {
  const { id, ...content } = packet;
  const issues = [];
  if (id !== digest(JSON.stringify(content))) {
    addIssue(issues, 'receipt-digest', id);
  }
  if (packet.file !== workspace.manifest.file || packet.build !== workspace.id) {
    addIssue(issues, 'receipt-build', packet.build);
    return { valid: false, issues };
  }
  try {
    const bounds = readSelection(workspace, packet.selection);
    if (bounds.units !== packet.selection.units) {
      addIssue(issues, 'receipt-length', packet.selection.units);
    }
    const { totals, segments } = checkExcerpts(workspace, packet, bounds, issues);
    checkConnections(workspace, packet, bounds, issues, segments);
    const witnesses = verifyWitnesses(workspace, packet, issues);
    checkAssignments(workspace, packet, totals, witnesses, issues);
  } catch (error) {
    addIssue(issues, 'receipt-invalid', error.message);
  }
  return {
    valid: issues.length === 0,
    build: workspace.id,
    receipt: id,
    issues,
  };
}
