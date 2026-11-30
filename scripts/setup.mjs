import { check, configureLauncher, context, finish, linkPreset, prepare } from './preset.mjs';

const ctx = context();
const actions = { prepare, link: linkPreset, launcher: configureLauncher, finish, check };
const action = actions[process.argv[2]];
if (!action) throw new Error('usage: node scripts/setup.mjs prepare|link|launcher|finish|check');
const flags = process.argv.slice(3);
if (flags.length && (action !== linkPreset || flags.length !== 1 || flags[0] !== '--migrate-skills'))
  throw new Error('only link accepts --migrate-skills');
try { await action(ctx, { migrateSkills: flags.length > 0 }); }
catch (error) {
  console.error(error.message);
  process.exitCode = error.exitCode ?? 1;
}
