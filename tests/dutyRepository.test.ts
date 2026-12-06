import { setup } from './helpers';
import { naturalId } from '@/domain/ids';

// 2026-12-12 is a Saturday.
const SAT = '2026-12-12';
const SUN = '2026-12-13';

const titles = (ds: { title: string }[]) => ds.map((d) => d.title);

describe('duty repository (task 20.3)', () => {
  it('saveDay adds, edits, reorders and removes in one go (DUTY-1, DUTY-3, DUTY-4)', async () => {
    const { repos, clock } = await setup('2026-12-12T10:00:00');
    const day = await repos.duties.saveDay(
      'sat',
      [{ title: ' Clean the bathroom ' }, { title: '' }, { title: 'Clean the kitchen' }, { title: 'Mop' }],
      SAT,
    );
    // Trimmed, empty lines skipped, in the order given, counting from today.
    expect(titles(day)).toEqual(['Clean the bathroom', 'Clean the kitchen', 'Mop']);
    expect(day.map((d) => [d.weekday, d.sortOrder, d.countsFrom])).toEqual([
      ['sat', 0, SAT],
      ['sat', 1, SAT],
      ['sat', 2, SAT],
    ]);

    clock.advance();
    const [bath, kitchen, mop] = day;
    await repos.duties.setCheck(mop!.id, SAT, true, SAT);
    const edited = await repos.duties.saveDay(
      'sat',
      [{ id: kitchen!.id, title: 'Kitchen' }, { id: bath!.id, title: bath!.title }, { title: 'Laundry' }],
      SAT,
    );
    expect(titles(edited)).toEqual(['Kitchen', 'Clean the bathroom', 'Laundry']);
    expect(edited[0]!.id).toBe(kitchen!.id);
    expect(edited[0]!.countsFrom).toBe(SAT); // editing doesn't reset it
    // Mop was removed, and its history with it.
    expect(await repos.duties.checks(SAT, SAT)).toEqual([]);

    // An empty list deletes the day.
    await repos.duties.saveDay('sat', [{ title: '   ' }], SAT);
    expect(await repos.duties.list()).toEqual([]);
  });

  it('lists days in weekday order, and refuses more than 50 duties or overlong text', async () => {
    const { repos } = await setup('2026-12-12T10:00:00');
    await repos.duties.saveDay('sun', [{ title: 'Plan the week' }], SAT);
    await repos.duties.saveDay('wed', [{ title: 'Bins' }], SAT);
    expect((await repos.duties.list()).map((d) => d.weekday)).toEqual(['wed', 'sun']);
    const many = Array.from({ length: 51 }, (_, i) => ({ title: `Task ${i}` }));
    await expect(repos.duties.saveDay('mon', many, SAT)).rejects.toThrow('at most 50 duties');
    await expect(repos.duties.saveDay('mon', [{ title: 'x'.repeat(201) }], SAT)).rejects.toThrow(
      /200 characters/,
    );
    await expect(repos.duties.saveDay('mon', [{ id: 'gone', title: 'x' }], SAT)).rejects.toThrow(
      'no longer exists',
    );
  });

  it('moveDay starts the duties fresh on their new day, after its own (DUTY-3)', async () => {
    const { repos } = await setup('2026-12-12T10:00:00');
    await repos.duties.saveDay('sun', [{ title: 'Plan the week' }], '2026-11-01');
    const sat = await repos.duties.saveDay('sat', [{ title: 'Bathroom' }, { title: 'Mop' }], '2026-11-01');
    await repos.duties.setCheck(sat[0]!.id, SAT, true, SAT);

    await repos.duties.moveDay('sat', 'sun', SAT);
    const all = await repos.duties.list();
    expect(all.map((d) => [d.weekday, d.title, d.sortOrder, d.countsFrom])).toEqual([
      ['sun', 'Plan the week', 0, '2026-11-01'],
      ['sun', 'Bathroom', 1, SAT],
      ['sun', 'Mop', 2, SAT],
    ]);
    // The old check stays in the table, but is on a Saturday, where the duty no longer is.
    await expect(repos.duties.setCheck(sat[0]!.id, SAT, false, SAT)).rejects.toThrow('isn’t on today');
  });

  it('setCheck: on the day or the day after, never before, and re-checking revives the row (DUTY-7)', async () => {
    const { repos, db } = await setup('2026-12-12T10:00:00');
    const [mop] = await repos.duties.saveDay('sat', [{ title: 'Mop' }], '2026-11-01');
    const id = mop!.id;
    await expect(repos.duties.setCheck(id, SAT, true, '2026-12-11')).rejects.toThrow('before its day');
    await expect(repos.duties.setCheck(id, SAT, true, '2026-12-14')).rejects.toThrow('closed');
    await expect(repos.duties.setCheck(id, SUN, true, SUN)).rejects.toThrow('isn’t on today');

    await repos.duties.setCheck(id, SAT, true, SAT);
    await repos.duties.setCheck(id, SAT, false, SAT);
    await repos.duties.setCheck(id, SAT, true, SUN); // late
    await repos.duties.setCheck(id, SAT, true, SUN); // again: keeps its checkedOn
    expect(await repos.duties.checks(SAT, SUN)).toEqual([{ dutyId: id, date: SAT, checkedOn: SUN }]);
    // One row, with the natural ID (FC-5).
    expect(db.prepare('SELECT id FROM duty_checks').all()).toEqual([
      { id: naturalId('duty_check', id, SAT) },
    ]);
  });

  it('deleteDay removes the duties and their history from every read (DUTY-4)', async () => {
    const { repos, db } = await setup('2026-12-12T10:00:00');
    const [mop] = await repos.duties.saveDay('sat', [{ title: 'Mop' }], '2026-11-01');
    await repos.duties.setCheck(mop!.id, SAT, true, SAT);
    await repos.duties.deleteDay('sat');
    expect(await repos.duties.list()).toEqual([]);
    expect(await repos.duties.checks('2026-01-01', '2026-12-31')).toEqual([]);
    // Soft underneath, so a merge or sync can carry the deletion.
    expect(db.prepare('SELECT count(*) AS n FROM duties WHERE deleted_at IS NOT NULL').get()).toEqual({
      n: 1,
    });
  });
});
