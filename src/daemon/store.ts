import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STATE_FILE, log, writeFileAtomic } from './paths';
import { defaultLayout, isValidLayout } from '../shared/layout';
import { defaultSettings } from '../shared/defaults';
import type { LayoutState, Note, SessionGroup, SessionInfo, Settings, UsageLimits } from '../shared/types';

interface Persisted {
  version: 1;
  sessions: SessionInfo[];
  layout: LayoutState;
  settings: Settings;
  notes: Note[];
  groups: SessionGroup[];
  limits?: UsageLimits | null;
}

export class Store {
  layout: LayoutState;
  settings: Settings;
  loadedSessions: SessionInfo[];
  notes: Note[];
  groups: SessionGroup[];
  limits: UsageLimits | null;
  getSessions: () => SessionInfo[] = () => [];
  private timer: NodeJS.Timeout | null = null;

  constructor() {
    let raw: any = null;
    try {
      raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch (e: any) {
      if (e?.code !== 'ENOENT') {
        log('state.json unreadable, backing up', e);
        try {
          fs.copyFileSync(STATE_FILE, `${STATE_FILE}.bak-${Date.now()}`);
        } catch {}
      }
    }
    const defaults = defaultSettings();
    this.settings = { ...defaults, ...(raw?.settings ?? {}) };
    if (!Array.isArray(this.settings.presets) || this.settings.presets.length === 0) this.settings.presets = defaults.presets;
    // Default working folder: ~/Workspace when it exists, else the home folder.
    if (!this.settings.defaultCwd) {
      const ws = path.join(os.homedir(), 'Workspace');
      if (fs.existsSync(ws)) this.settings.defaultCwd = ws;
    }
    this.notes = Array.isArray(raw?.notes) ? raw.notes : [];
    this.groups = Array.isArray(raw?.groups) ? raw.groups : [];
    this.limits = raw?.limits && typeof raw.limits === 'object' ? raw.limits : null;
    this.layout = isValidLayout(raw?.layout) ? raw.layout : defaultLayout();
    this.loadedSessions = Array.isArray(raw?.sessions) ? raw.sessions : [];
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.saveNow();
    }, 400);
  }

  saveNow() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const data: Persisted = { version: 1, sessions: this.getSessions(), layout: this.layout, settings: this.settings, notes: this.notes, groups: this.groups, limits: this.limits };
    try {
      writeFileAtomic(STATE_FILE, JSON.stringify(data, null, 1));
    } catch (e) {
      log('failed to save state', e);
    }
  }
}
