import { describe, expect, it } from 'vitest';
import { mergeAdmins, readSheetRows, sheetValues, STATUS } from './merge';

describe('mergeAdmins', () => {
  it('first sync: everyone on either side, nobody removed', () => {
    const m = mergeAdmins([], ['a@x.com', 'b@x.com'], ['b@x.com', 'c@x.com']);
    expect(m.admins).toEqual(['a@x.com', 'b@x.com', 'c@x.com']);
    expect(m.promoteInApp).toEqual(['a@x.com']);
    expect(m.addToSheet).toEqual(['c@x.com']);
    expect(m.demoteInApp).toEqual([]);
    expect(m.removeFromSheet).toEqual([]);
  });

  it('nothing changed: nothing to do', () => {
    const m = mergeAdmins(['a@x.com', 'b@x.com'], ['a@x.com', 'b@x.com'], ['b@x.com', 'a@x.com']);
    expect(m).toMatchObject({ promoteInApp: [], demoteInApp: [], addToSheet: [], removeFromSheet: [] });
  });

  it('added in the sheet → admin in the app', () => {
    const m = mergeAdmins(['a@x.com'], ['a@x.com', 'New@X.com '], ['a@x.com']);
    expect(m.admins).toEqual(['a@x.com', 'new@x.com']);
    expect(m.promoteInApp).toEqual(['new@x.com']);
  });

  it('removed from the sheet → demoted in the app', () => {
    const m = mergeAdmins(['a@x.com', 'b@x.com'], ['a@x.com'], ['a@x.com', 'b@x.com']);
    expect(m.admins).toEqual(['a@x.com']);
    expect(m.demoteInApp).toEqual(['b@x.com']);
    expect(m.removeFromSheet).toEqual([]);
  });

  it('added in the app → added to the sheet', () => {
    const m = mergeAdmins(['a@x.com'], ['a@x.com'], ['a@x.com', 'c@x.com']);
    expect(m.addToSheet).toEqual(['c@x.com']);
  });

  it('demoted in the app → removed from the sheet', () => {
    const m = mergeAdmins(['a@x.com', 'b@x.com'], ['a@x.com', 'b@x.com'], ['a@x.com']);
    expect(m.admins).toEqual(['a@x.com']);
    expect(m.removeFromSheet).toEqual(['b@x.com']);
    expect(m.demoteInApp).toEqual([]);
  });

  it('changes on both sides at once are all kept', () => {
    const m = mergeAdmins(
      ['a@x.com', 'b@x.com', 'c@x.com'],
      ['a@x.com', 'c@x.com', 'd@x.com'], // b removed, d added in the sheet
      ['a@x.com', 'b@x.com', 'e@x.com'], // c demoted, e added in the app
    );
    expect(m.admins).toEqual(['a@x.com', 'd@x.com', 'e@x.com']);
    expect(m.promoteInApp).toEqual(['d@x.com']);
    expect(m.demoteInApp).toEqual(['b@x.com']);
    expect(m.addToSheet).toEqual(['e@x.com']);
    expect(m.removeFromSheet).toEqual(['c@x.com']);
  });

  it('a removal on either side wins over the other side keeping it', () => {
    expect(mergeAdmins(['a@x.com'], [], ['a@x.com']).admins).toEqual([]);
    expect(mergeAdmins(['a@x.com'], ['a@x.com'], []).admins).toEqual([]);
  });
});

describe('sheet rows', () => {
  it('reads emails, names and keeps invalid rows aside', () => {
    const r = readSheetRows([['A@x.com', 'Dana'], [''], ['not an email', 'Yossi'], ['a@x.com', 'dup'], ['b@x.com']]);
    expect(r.emails).toEqual(['a@x.com', 'b@x.com']);
    expect(r.names).toEqual({ 'a@x.com': 'Dana' });
    expect(r.invalid).toEqual([{ email: 'not an email', name: 'Yossi' }]);
  });

  it('writes header, admins, invalid rows, and blanks over leftover rows', () => {
    const v = sheetValues(
      ['a@x.com'],
      () => ({ name: 'Dana', status: STATUS.active }),
      [{ email: 'oops', name: '' }],
      4,
    );
    expect(v).toHaveLength(5);
    expect(v[1]).toEqual(['a@x.com', 'Dana', STATUS.active]);
    expect(v[2]).toEqual(['oops', '', STATUS.invalid]);
    expect(v[4]).toEqual(['', '', '']);
  });
});
