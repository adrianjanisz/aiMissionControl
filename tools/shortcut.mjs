// Puts "AI Mission Control" on the desktop.  npm run shortcut
import { app, shell } from 'electron';
import { tmpdir } from 'node:os';
import path from 'node:path';

app.setPath('userData', path.join(tmpdir(), `mission-control-shortcut-${process.pid}`));
const root = path.resolve('.');
const link = path.join(app.getPath('desktop'), 'AI Mission Control.lnk');
const made = shell.writeShortcutLink(link, 'create', {
  target: process.execPath,
  args: `"${root}"`,
  cwd: root,
  icon: path.join(root, 'assets', 'icon.ico'),
  iconIndex: 0,
  appUserModelId: 'AIMissionControl.AgentMap', // same as APP_ID in main.js, so the taskbar groups them
  description: 'Your Claude agents, on a star map',
});
console.log(made ? `Created ${link}` : 'Could not create the shortcut.');
app.exit(made ? 0 : 1);
