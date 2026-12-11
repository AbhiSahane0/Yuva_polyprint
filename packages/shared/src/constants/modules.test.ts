import { describe, expect, it } from 'vitest';
import {
  APP_MODULES,
  MODULE_LABELS,
  MODULE_SECTIONS,
  isAppModule,
  type AppModule,
} from './modules.js';

/**
 * **A tick is access to one screen, so access can be handed out one screen at
 * a time.**
 *
 * Job cards and job sheets used to share a tick, and so did machines and
 * employees. That forced the owner to give a supervisor the costed sheet to
 * let them write a card. Each is now its own line.
 */
describe('the sections access is given in', () => {
  it('ticks job cards and job sheets apart', () => {
    expect(APP_MODULES).toContain('jobCards');
    expect(APP_MODULES).toContain('jobSheets');
    expect(MODULE_LABELS.jobCards).toBe('Job cards');
    expect(MODULE_LABELS.jobSheets).toBe('Job sheets');
  });

  it('ticks machines and employees apart', () => {
    expect(APP_MODULES).toContain('machines');
    expect(APP_MODULES).toContain('employees');
    expect(MODULE_LABELS.machines).toBe('Machines');
    expect(MODULE_LABELS.employees).toBe('Employees');
  });

  /*
   * A user row written before the split still says "jobs". The migration
   * rewrites those, and this is the other half of that promise: if one is
   * missed, the API refuses it rather than treating an unknown word as a
   * permission.
   */
  it('no longer knows the two names that covered a pair', () => {
    expect(isAppModule('jobs')).toBe(false);
    expect(isAppModule('resources')).toBe(false);
  });

  it('gives every module a label and a list of what it opens', () => {
    for (const module of APP_MODULES) {
      expect(MODULE_LABELS[module]?.trim()).toBeTruthy();
      expect(MODULE_SECTIONS[module]?.trim()).toBeTruthy();
    }
  });

  it('names no two modules alike', () => {
    expect(new Set(APP_MODULES).size).toBe(APP_MODULES.length);
    const labels = APP_MODULES.map((module) => MODULE_LABELS[module]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  /*
   * The tick list prints the section line only when it says something the
   * label does not. A module that opens one screen says its own name twice,
   * and the line is left off.
   */
  it('repeats the label as the section where a module opens one screen', () => {
    const oneScreen: AppModule[] = ['jobCards', 'jobSheets', 'machines', 'employees'];
    for (const module of oneScreen.filter((m) => m !== 'jobCards' && m !== 'machines')) {
      expect(MODULE_SECTIONS[module]).toBe(MODULE_LABELS[module]);
    }
    // Job cards and Machines carry one more right than their name suggests,
    // so theirs says so.
    expect(MODULE_SECTIONS.jobCards).toContain('floor');
    expect(MODULE_SECTIONS.machines).toContain('maintenance');
  });
});
