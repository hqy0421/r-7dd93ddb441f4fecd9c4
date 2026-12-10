import { digest } from '../origin/catalog.mjs';
import { comparePoints } from '../origin/text.mjs';
import { assess } from './decision.mjs';
import { checkReceipt } from './receipt-check.mjs';

function collate(parts) {
  const spans = [];
  for (const part of parts) {
    if (part.reason || !part.originalStart) {
      throw new Error('handoff includes a position without a copied origin');
    }
    const last = spans.at(-1);
    if (last && last.region === part.region && last.source === part.source
        && comparePoints(last.end, part.originalStart) === 0
        && comparePoints(last.generatedEnd, part.start) === 0) {
      last.end = part.originalEnd;
      last.generatedEnd = part.end;
      continue;
    }
    spans.push({
      source: part.source,
      region: part.region,
      start: part.originalStart,
      end: part.originalEnd,
      generatedStart: part.start,
      generatedEnd: part.end,
    });
  }
  return spans;
}

function makePacket(workspace, decision, run) {
  const { start, end } = decision.selection;
  const parts = workspace.trace.window(start, end);
  // Registered connections are unattributed typographic glue: they ride with
  // the ticket as connection ranges, never as source excerpts. Only positions
  // with a real copied origin feed collate and the responsibility lengths.
  const copiedParts = parts.filter(part => !part.reason && part.originalStart);
  const spans = collate(copiedParts);
  const excerpts = spans.map(span => {
    const source = workspace.catalog.excerpt(span.source, span.start, span.end);
    const emitted = workspace.trace.grid.slice(span.generatedStart, span.generatedEnd);
    if (emitted !== source.text) {
      throw new Error('receipt text cannot be explained by its origin');
    }
    return {
      ...source,
      region: span.region,
      generatedStart: span.generatedStart,
      generatedEnd: span.generatedEnd,
    };
  });
  const connections = decision.connections.map(connection => ({
    id: connection.id,
    title: connection.title,
    text: connection.text,
    first: connection.first,
    last: connection.last,
    generatedStart: connection.start,
    generatedEnd: connection.end,
    units: connection.units,
    left: connection.left,
    right: connection.right,
  }));
  const ids = new Set(decision.assignments.flatMap(item => item.evidence));
  const witnesses = run.events.filter(event => ids.has(event.id)).map(event => ({
    id: event.id,
    label: event.label,
    region: event.primary.region,
    generated: event.primary.position,
    original: event.primary.original,
  }));
  return {
    build: workspace.id,
    file: workspace.manifest.file,
    run: run.id,
    selection: decision.selection,
    assignments: decision.assignments,
    connections,
    excerpts,
    witnesses,
  };
}

export class HandoffDesk {
  constructor(workspace, observations) {
    this.workspace = workspace;
    this.observations = observations;
    this.packets = new Map();
  }

  evaluate(selection, runId) {
    const run = runId ? this.observations.get(runId) : null;
    return assess(this.workspace, selection, run);
  }

  issue(selection, runId) {
    const run = runId ? this.observations.get(runId) : null;
    const decision = assess(this.workspace, selection, run);
    if (!decision.allowed) {
      return { decision, receipt: null };
    }
    const packet = makePacket(this.workspace, decision, run);
    const id = digest(JSON.stringify(packet));
    if (!this.packets.has(id)) {
      if (this.packets.size >= 512) {
        throw new Error('handoff notebook full');
      }
      const receipt = { id, ...packet };
      if (!checkReceipt(this.workspace, receipt).valid) {
        throw new Error('handoff packet failed consistency check');
      }
      this.packets.set(id, receipt);
    }
    return {
      decision,
      receipt: this.pickup(id),
    };
  }

  pickup(id) {
    const packet = this.packets.get(id);
    if (!packet) {
      throw new Error('handoff was not issued');
    }
    return structuredClone(packet);
  }

  inventory() {
    return [...this.packets.values()].map(packet => ({
      id: packet.id,
      run: packet.run,
      start: packet.selection.start,
      end: packet.selection.end,
      owners: [...new Set(packet.assignments.map(item => item.owner))],
      excerpts: packet.excerpts.length,
    }));
  }
}
