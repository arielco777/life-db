import { setup } from './helpers';
import { naturalId } from '@/domain/ids';
import { parseExport } from '@/domain/importFile';
import type { ExportFile } from '@/domain/transfer';

type Ctx = Awaited<ReturnType<typeof setup>>;

const SAT = '2026-12-12';
const LONG_AGO = '2026-11-01';

const exportText = async ({ repos }: Ctx) =>
  JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.1.6' }));
const exportOf = async (ctx: Ctx) => parseExport(await exportText(ctx));
const withoutDate = ({ exportedAt: _, ...rest }: ExportFile) => rest;

/** Saturday and Wednesday duties, with checks, an unchecked check and a deleted duty. */
async function seedDuties(ctx: Ctx) {
  const { repos, clock } = ctx;
  const [mop, laundry, gone] = await repos.duties.saveDay(
    'sat',
    [{ title: 'Mop' }, { title: 'Laundry' }, { title: 'Windows' }],
    LONG_AGO,
  );
  const [bins] = await repos.duties.saveDay('wed', [{ title: 'Bins' }], LONG_AGO);
  await repos.duties.setCheck(mop!.id, '2026-12-05', true, '2026-12-05');
  await repos.duties.setCheck(laundry!.id, '2026-12-05', true, '2026-12-06'); // late
  await repos.duties.setCheck(bins!.id, '2026-12-09', true, '2026-12-09');
  await repos.duties.setCheck(bins!.id, '2026-12-09', false, '2026-12-09'); // unchecked → deleted check
  clock.advance();
  await repos.duties.saveDay(
    'sat',
    [
      { id: mop!.id, title: 'Mop' },
      { id: laundry!.id, title: 'Laundry' },
    ],
    SAT,
  );
  return { mop: mop!, laundry: laundry!, gone: gone!, bins: bins! };
}

describe('duties in export and import (Phase 23, DUTY-14)', () => {
  it('export → replace → export gives the same file, duties and history included (NFR-14)', async () => {
    const a = await setup('2026-12-12T10:00:00');
    const { gone } = await seedDuties(a);
    const file = await exportOf(a);
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.duties).toHaveLength(4);
    expect(file.dutyChecks).toHaveLength(3);
    // The deleted duty is a tombstone: no title (V1.5 §2.1).
    expect(Object.keys(file.duties.find((d) => d.id === gone.id)!).sort()).toEqual([
      'createdAt',
      'deletedAt',
      'id',
      'updatedAt',
    ]);

    const b = await setup('2026-12-20T10:00:00');
    await b.repos.duties.saveDay('mon', [{ title: 'Something else' }], LONG_AGO);
    const plan = await b.repos.transfer.plan(file, 'replace');
    expect(plan.counts.duties).toMatchObject({ add: 3, remove: 1 });
    expect(plan.counts.dutyChecks).toMatchObject({ add: 2 });
    await b.repos.transfer.apply(plan);
    expect(withoutDate(await exportOf(b))).toEqual(withoutDate(file));
    expect(await b.repos.duties.list()).toEqual(await a.repos.duties.list());
    expect(await b.repos.duties.checks('2026-01-01', '2026-12-31')).toEqual(
      await a.repos.duties.checks('2026-01-01', '2026-12-31'),
    );
  });

  it('a V1.5 export (format 1, no duties) still imports', async () => {
    const a = await setup('2026-12-12T10:00:00');
    await a.repos.habits.create({ name: 'Run', type: 'duration', startDate: '2026-01-01' });
    const rest = JSON.parse(await exportText(a));
    delete rest.duties;
    delete rest.dutyChecks;
    delete rest.goalProgress;
    const v15 = JSON.stringify({ ...rest, format: 1, schemaVersion: 3, appVersion: '1.1.5' });

    const file = parseExport(v15);
    expect(file).toMatchObject({ format: 7, duties: [], dutyChecks: [], goalProgress: [], transactions: [] });
    const b = await setup('2026-12-12T10:00:00');
    const [kept] = await b.repos.duties.saveDay('sat', [{ title: 'Mop' }], LONG_AGO);
    await b.repos.transfer.apply(await b.repos.transfer.plan(file, 'merge'));
    expect((await b.repos.habits.list()).map((h) => h.name)).toEqual(['Run']);
    expect((await b.repos.duties.list()).map((d) => d.id)).toEqual([kept!.id]);
  });

  it('merge: newest edit wins, deletions carry over, two Saturday lists become one card', async () => {
    const a = await setup('2026-12-12T10:00:00');
    const { mop, laundry, bins } = await seedDuties(a);
    const b = await setup('2026-12-12T10:00:00');
    await b.repos.transfer.apply(await b.repos.transfer.plan(await exportOf(a), 'replace'));
    a.clock.set('2026-12-12T11:00:00');
    b.clock.set('2026-12-12T11:00:00');

    // A: checks Mop today, deletes Wednesday. B, later: renames Laundry, adds its own Saturday duty.
    await a.repos.duties.setCheck(mop.id, SAT, true, SAT);
    await a.repos.duties.deleteDay('wed');
    b.clock.advance(60_000);
    await b.repos.duties.saveDay(
      'sat',
      [{ id: mop.id, title: 'Mop' }, { id: laundry.id, title: 'Laundry (dark)' }, { title: 'Plants' }],
      SAT,
    );

    const plan = await b.repos.transfer.plan(await exportOf(a), 'merge');
    expect(plan.counts.duties).toMatchObject({ remove: 1, update: 0 });
    expect(plan.counts.dutyChecks).toMatchObject({ add: 1 });
    await b.repos.transfer.apply(plan);

    expect((await b.repos.duties.list()).map((d) => [d.weekday, d.title])).toEqual([
      ['sat', 'Mop'],
      ['sat', 'Laundry (dark)'],
      ['sat', 'Plants'],
    ]);
    expect((await b.repos.duties.checks(SAT, SAT)).map((c) => c.dutyId)).toEqual([mop.id]);
    expect(await b.repos.duties.checks('2026-12-09', '2026-12-09')).toEqual([]);
    void bins;

    // Two devices that each made a Saturday list: both lists' duties, on one card (DUTY-1).
    const c = await setup('2026-12-12T10:00:00');
    await c.repos.duties.saveDay('sat', [{ title: 'Vacuum' }], LONG_AGO);
    await c.repos.transfer.apply(await c.repos.transfer.plan(await exportOf(b), 'merge'));
    const sat = (await c.repos.duties.list()).filter((d) => d.weekday === 'sat').map((d) => d.title);
    expect(sat.sort()).toEqual(['Laundry (dark)', 'Mop', 'Plants', 'Vacuum']);
  });

  it('rejects a duty check with a hand-edited ID or pointing to no duty (IMP-2)', async () => {
    const a = await setup('2026-12-12T10:00:00');
    const { mop } = await seedDuties(a);
    const raw = JSON.parse(await exportText(a));
    const edited = {
      ...raw,
      dutyChecks: raw.dutyChecks.map((c: { id: string }, i: number) => (i === 0 ? { ...c, id: mop.id } : c)),
    };
    expect(() => parseExport(JSON.stringify(edited))).toThrow('duty check #1');
    expect(() => parseExport(JSON.stringify(edited))).toThrow('has an ID that doesn’t match it');

    const orphan = { ...raw, duties: [] };
    const b = await setup('2026-12-12T10:00:00');
    await expect(b.repos.transfer.plan(parseExport(JSON.stringify(orphan)), 'merge')).rejects.toThrow(
      'a duty check refers to a duty that isn’t in the file or in Life DB',
    );
    expect(naturalId('duty_check', mop.id, '2026-12-05')).toBe(
      raw.dutyChecks.find((c: { dutyId: string }) => c.dutyId === mop.id).id,
    );
  });
});
