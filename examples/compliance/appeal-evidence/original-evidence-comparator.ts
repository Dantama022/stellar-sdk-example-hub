import { evidenceKey } from './appeal-evidence-normalizer';
import { ComparisonKind, EvidenceComparison, FieldDifference, NormalizedEvidence } from './types';

function facts(e: NormalizedEvidence): Map<string, string> {
  const map = new Map<string, string>();
  if (e.transactionHash) map.set('transactionHash', e.transactionHash);
  if (e.accountId) map.set('accountId', e.accountId);
  if (e.network) map.set('network', e.network);
  for (const claim of e.submitted.claims) map.set(`claim:${claim.field}`, claim.value.trim());
  return map;
}

function fingerprint(e: NormalizedEvidence): string {
  return JSON.stringify([e.submitted.evidenceType, [...facts(e)].sort()]);
}

function differences(before: NormalizedEvidence, after: NormalizedEvidence): FieldDifference[] {
  const a = facts(before);
  const b = facts(after);
  return [...new Set([...a.keys(), ...b.keys()])]
    .sort()
    .filter((field) => a.get(field) !== b.get(field))
    .map((field) => ({ field, before: a.get(field) ?? null, after: b.get(field) ?? null }));
}

/** Records describe the same subject when they cite the same transaction, or else account. */
function sameSubject(a: NormalizedEvidence, b: NormalizedEvidence): boolean {
  if (a.transactionHash && b.transactionHash) return a.transactionHash === b.transactionHash;
  return !!a.accountId && a.accountId === b.accountId;
}

function compareOne(
  record: NormalizedEvidence,
  earlier: readonly NormalizedEvidence[],
): EvidenceComparison {
  const key = evidenceKey(record.submitted);
  const kinds: ComparisonKind[] = [];
  const related = new Set<string>();
  const diffs: FieldDifference[] = [];
  const notes: string[] = [];
  const relate = (kind: ComparisonKind, other: NormalizedEvidence, note: string): void => {
    if (!kinds.includes(kind)) kinds.push(kind);
    related.add(evidenceKey(other.submitted));
    notes.push(note);
  };

  for (const other of earlier) {
    const otherKey = evidenceKey(other.submitted);
    const identical = fingerprint(other) === fingerprint(record);
    const sameId = other.submitted.evidenceId === record.submitted.evidenceId;
    if (identical) {
      relate('duplicate', other, `Same type and facts as ${otherKey}.`);
    } else if (sameId && other.submitted.revisionId === record.submitted.revisionId) {
      relate('revision_conflict', other, `Reuses revision ${otherKey} with different content.`);
      diffs.push(...differences(other, record));
    } else if (sameId && other.submitted.revisionId === record.submitted.supersedesRevisionId) {
      const changed = differences(other, record);
      relate(
        'corrected',
        other,
        `Supersedes ${otherKey}; changed: ${changed.map((d) => d.field).join(', ') || 'nothing'}.`,
      );
      diffs.push(...changed);
    } else if (sameSubject(other, record)) {
      const theirs = facts(other);
      const clashes = [...facts(record)].filter(
        ([field, value]) => theirs.has(field) && theirs.get(field) !== value,
      );
      if (clashes.length > 0) {
        relate(
          'contradictory',
          other,
          `Disagrees with ${otherKey} on ${clashes.map(([f]) => f).join(', ')}.`,
        );
        diffs.push(
          ...clashes.map(([field, after]) => ({ field, before: theirs.get(field)!, after })),
        );
      }
    }
  }
  if (kinds.length === 0) {
    kinds.push('new');
    notes.push('Not previously considered; no conflicting values found.');
  }
  return {
    evidenceKey: key,
    kinds,
    relatedKeys: [...related].sort(),
    differences: diffs,
    explanation: notes.join(' '),
  };
}

/** Compares each appeal record with the originals and the appeal records before it. */
export function compareEvidence(
  original: readonly NormalizedEvidence[],
  appeal: readonly NormalizedEvidence[],
): EvidenceComparison[] {
  return appeal.map((record, i) => compareOne(record, [...original, ...appeal.slice(0, i)]));
}
