#!/usr/bin/env node
/**
 * Regenerates the RBAC section of DOCUMENTATION.md (between the RBAC:START/END markers) from the
 * permission catalog and role templates in
 * @school/shared, so the documented matrix can never drift from the enforced one.
 *   pnpm --filter @school/shared build && node scripts/generate-rbac-matrix.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PERMISSION_ACTION_LABELS,
  PERMISSION_MODULES,
  SYSTEM_ROLE_TEMPLATES,
} from '../packages/shared/dist/index.js';

const abbreviations = {
  view: 'V', create: 'C', edit: 'E', delete: 'D', approve: 'A', reject: 'R',
  export: 'X', import: 'I', print: 'P', download: 'DL', manage: 'M', configure: 'CF',
};

const lines = [];
lines.push('_Generated from `packages/shared` by `scripts/generate-rbac-matrix.mjs`. Do not edit this section by hand._');
lines.push('');
lines.push('Every permission is enforced by the API guard (deny-by-default). Each cell lists the actions a system role holds on a module:');
lines.push('');
lines.push(Object.entries(abbreviations).map(([a, s]) => `**${s}** = ${PERMISSION_ACTION_LABELS[a]}`).join(' · '));
lines.push('');
lines.push('Default scope: **Org** = granted organization-wide by default, **Campus** = normally bound to one campus. Any role can be assigned at either scope.');
lines.push('');

const roles = SYSTEM_ROLE_TEMPLATES;
lines.push(`| Module | ${roles.map((r) => `${r.name}<br/><sub>${r.defaultScope === 'ORGANIZATION' ? 'Org' : 'Campus'}</sub>`).join(' | ')} |`);
lines.push(`|---|${roles.map(() => ':-:').join('|')}|`);
for (const m of PERMISSION_MODULES) {
  const cells = roles.map((r) => {
    const held = m.actions.filter((a) => r.permissions.includes(`${m.key}:${a}`));
    if (held.length === 0) return '—';
    if (held.length === m.actions.length) return '**all**';
    return held.map((a) => abbreviations[a]).join(' ');
  });
  lines.push(`| ${m.label}${m.sensitive ? ' 🔒' : ''} | ${cells.join(' | ')} |`);
}
lines.push('');
lines.push('🔒 = sensitive module (medical, salary). Platform permissions are only ever effective for platform administrators, even if a tenant role contains them.');
lines.push('');
lines.push('### Module catalog');
lines.push('');
lines.push('| Group | Module | Key | Actions | Description |');
lines.push('|---|---|---|---|---|');
for (const m of PERMISSION_MODULES) {
  lines.push(`| ${m.group} | ${m.label} | \`${m.key}\` | ${m.actions.map((a) => PERMISSION_ACTION_LABELS[a]).join(', ')} | ${m.description} |`);
}
lines.push('');

const docPath = resolve(import.meta.dirname, '..', 'DOCUMENTATION.md');
const doc = readFileSync(docPath, 'utf8');
const start = '<!-- RBAC:START -->';
const end = '<!-- RBAC:END -->';
if (!doc.includes(start) || !doc.includes(end)) throw new Error('RBAC markers not found in DOCUMENTATION.md');
const updated =
  doc.slice(0, doc.indexOf(start) + start.length) + '\n' + lines.join('\n').trim() + '\n' + doc.slice(doc.indexOf(end));
writeFileSync(docPath, updated);
console.info(`Updated RBAC section in DOCUMENTATION.md (${PERMISSION_MODULES.length} modules x ${roles.length} roles)`);
