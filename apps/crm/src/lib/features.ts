// Feature flags. Flip a default here to bring a feature back for everyone.
// For a single browser (demos, tests), localStorage `igcrm.feature.<name>` = '1' or '0' overrides the default.
const DEFAULTS = {
  // Grow followers (First 1000): hidden for now because it relies on paid, unofficial third-party Instagram data.
  growFollowers: false,
};
export type Feature = keyof typeof DEFAULTS;
export function feature(name: Feature): boolean {
  try {
    const v = localStorage.getItem(`igcrm.feature.${name}`);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch { /* storage blocked: use the default */ }
  return DEFAULTS[name];
}
