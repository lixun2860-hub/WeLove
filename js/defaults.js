/** Personalize a first shared journal without discarding existing user records. */
export function personalizeState(state) {
  const result = structuredClone(state);
  const profile = result.profile;
  if (profile.nameA === '阿屿' && profile.nameB === '小满') {
    Object.assign(profile, { nameA: 'wwb', nameB: 'wsy' });
  }
  // The explicitly provided relationship date takes priority during migration.
  profile.startDate = '2023-04-26';
  const obsolete = new Set(['sample-start', 'sample-christmas', 'sample-newyear']);
  result.anniversaries = result.anniversaries.filter((event) => !obsolete.has(event.id));
  const defaults = [
    { id: 'anniversary-0426', title: '我们的恋爱纪念日', date: '2023-04-26', repeat: 'yearly', emoji: '♡' },
    // These years anchor recurrence only; neither birthday's birth year is known.
    { id: 'birthday-girl', title: '她的生日', date: '2026-12-12', repeat: 'yearly', emoji: '🎂' },
    { id: 'birthday-boy', title: '他的生日', date: '2026-06-13', repeat: 'yearly', emoji: '🎂' },
  ];
  const ids = new Set(result.anniversaries.map((event) => event.id));
  result.anniversaries.push(...defaults.filter((event) => !ids.has(event.id)));
  return result;
}
