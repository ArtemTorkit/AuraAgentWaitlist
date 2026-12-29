import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoCharacterAssets } from './types';

/** Demo-only fixture loader. Remove this file and its IPC/menu references to remove the demo. */
export function loadMaomaoDemoAssets(charactersRoot: string): DemoCharacterAssets {
  const root = join(charactersRoot, 'maomao');
  const files: Record<string, string> = {
    portrait: 'default.gif', waiting: 'waiting.gif', happy: 'happy.gif', shy: 'shy.gif', surprised: 'surprised.gif', angry: 'angry.gif', bored: 'bored.gif',
    listening: join('listening', 'loop.gif'), thinking: join('thinking', 'loop.gif'), answering: join('answering', 'loop.gif'),
  };
  return Object.fromEntries(Object.entries(files).flatMap(([name, relativePath]) => {
    const path = join(root, relativePath);
    return existsSync(path) ? [[name, `data:image/gif;base64,${readFileSync(path).toString('base64')}`]] : [];
  }));
}
