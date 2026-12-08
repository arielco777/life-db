// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { screen } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { renderWithApp } from '../../tests/render';
import { HabitRoutes } from '@/features/habits/HabitPages';

/**
 * V2.0.1 page fixes (task 32.7, UI-5..11). jsdom has no layout, so the CSS fixes are checked
 * as rules in app.css, and the markup they rely on in the components.
 */
// jsdom gives import.meta.url an http: scheme here, so paths start at the project root.
const SRC = join(process.cwd(), 'src/');
const css = readFileSync(join(SRC, 'ui/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the rule with exactly this selector list. */
function rule(selector: string): string {
  const at = css.split(/(?<=\})/).find((block) => block.slice(0, block.indexOf('{')).trim() === selector);
  if (!at) throw new Error(`no rule ${selector}`);
  return at.slice(at.indexOf('{') + 1, at.lastIndexOf('}'));
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith('.tsx') && !name.includes('.test.') ? [path] : [];
  });
}
const sources = tsxFiles(SRC).map((path) => ({ path, text: readFileSync(path, 'utf8') }));

describe('UI-5: checkbox labels as wide as their text', () => {
  it('every checkbox sits in a label that hugs its text', () => {
    const loose: string[] = [];
    for (const { path, text } of sources) {
      for (const m of text.matchAll(/type="checkbox"/g)) {
        // The nearest opening <label before the checkbox.
        const label = text.slice(0, m.index).match(/<label className="([^"]*)"[^>]*>(?![\s\S]*<label)/);
        if (!label || !/\b(check-row|duty-check)\b/.test(label[1]!)) loose.push(path.slice(SRC.length));
      }
    }
    expect(loose).toEqual([]);
  });

  it('those labels take their content’s width, not the row’s', () => {
    expect(rule('.check-row')).toMatch(/width: max-content/);
    expect(rule('.duty-check')).toMatch(/flex: 0 1 auto/);
    expect(rule('.milestone-title')).not.toMatch(/flex: 1/);
  });
});

describe('UI-6: back links', () => {
  it('every page uses the BackLink component', () => {
    const adHoc = sources.filter(({ path, text }) => !path.endsWith('BackLink.tsx') && text.includes('← '));
    expect(adHoc.map(({ path }) => path.slice(SRC.length))).toEqual([]);
  });

  it('sits above the page title with a 44 px hit area, and passes axe', async () => {
    await renderWithApp(
      <main>
        <Routes>
          <Route path="/habits/*" element={<HabitRoutes />} />
        </Routes>
      </main>,
      { route: '/habits/new' },
    );
    const back = await screen.findByRole('link', { name: '← Habits' });
    expect(back).toHaveClass('back-link');
    expect(back).toHaveAttribute('href', '/habits');
    const title = screen.getByRole('heading', { level: 1, name: 'New habit' });
    expect(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rule('.back-link')).toMatch(/min-height: 44px/);
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('UI-7..11: layout rules', () => {
  it('UI-7: the period picker centres its parts on one line', () => {
    expect(rule('.period-picker')).toMatch(/align-items: center/);
    expect(rule('.period-picker .segmented')).toMatch(/align-self: center/);
    expect(rule('.period-label')).toMatch(/line-height: var\(--control-h\)/);
  });

  it('UI-8: a gap above "Show as table"', () => {
    expect(rule('.chart-table')).toMatch(/margin-top: var\(--gap-section\)/);
  });

  it('UI-9: the month grid input fills its cell, with a minimum and no fixed width', () => {
    expect(rule('.cell-editor:not(.popover)')).toMatch(/inset: 0/);
    const input = rule('.cell-editor:not(.popover) input');
    expect(input).toMatch(/width: 100%/);
    expect(input).toMatch(/height: 100%/);
    expect(input).toMatch(/min-width: 4ch/);
    expect(input).not.toMatch(/width: \d+px/);
  });

  it('UI-10: disabled controls and their text show the default cursor', () => {
    expect(rule(':disabled,\n:disabled + span,\nlabel:has(:disabled)')).toMatch(/cursor: default/);
  });

  it('UI-11: the tab row never scrolls up and down; the active tab’s mark sits inside it', () => {
    expect(rule('.tabs')).toMatch(/overflow-y: hidden/);
    expect(rule('.tab')).not.toMatch(/margin-bottom: -/);
    expect(rule('.tab.active')).toMatch(/box-shadow: inset/);
  });
});

describe('dialogs fit the window (hotfix: long release notes)', () => {
  it('a dialog is never taller than the window, and its body scrolls between title and buttons', () => {
    expect(rule('.dialog')).toMatch(/max-height:\s*calc\(100dvh/);
    expect(rule('.dialog')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.dialog')).toMatch(/flex-direction:\s*column/);
    const body = rule('.dialog > .dialog-body');
    expect(body).toMatch(/min-height:\s*0/);
    expect(body).toMatch(/overflow-y:\s*auto/);
    expect(rule('.dialog > h2,\n.dialog > .dialog-actions')).toMatch(/flex-shrink:\s*0/);
  });
});
