import { runGuest } from './package-guest.ts';

const [task, ...args] = process.argv.slice(2);
if (task === 'package:guest' || task === 'release:guest') {
  runGuest(args, task);
} else {
  console.error('Usage: bun run package:guest | release:guest [options] [OUTPUT]');
  process.exitCode = 2;
}
