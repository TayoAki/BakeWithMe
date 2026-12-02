import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS, H, W, buildDesign, checkDesign, setRoleText } from '../modules/design.js';

const slides = [
  { eyebrow: 'Just listed', headline: '12 Oak Street', sub: 'Atlanta, GA · $450,000', footer: '3 bed · 2 bath', photoAssetId: 'a1' },
  { eyebrow: 'Inside', headline: 'A kitchen made for long weekends and slow mornings', sub: '', footer: '', photoAssetId: 'a2' },
] as any;

describe('post designs', () => {
  it.each(BUILTIN_PRESETS)('builds a valid design in the $name style', (preset) => {
    const d = buildDesign({ title: 'Test', preset, slides, brand: { displayName: 'Ada Agent' } as any, photoUrl: (id) => `/img/${id}` });
    expect(checkDesign(d)).toBeNull();
    expect(d.pages).toHaveLength(2);
    expect(d.ros).toEqual({ auto: true, preset: preset.id });
    for (const page of d.pages) {
      for (const el of page.elements) {
        expect(el.x).toBeGreaterThanOrEqual(0);
        expect(el.x + el.w).toBeLessThanOrEqual(W + 0.5);
        expect(el.y + el.h).toBeLessThanOrEqual(H);
      }
      const stack = page.elements.filter((e: any) => e.ros?.stack !== undefined);
      for (let i = 1; i < stack.length; i++) expect(stack[i].y).toBeGreaterThanOrEqual(stack[i - 1].y + stack[i - 1].h);
    }
    expect(d.pages[0].elements.find((e: any) => e.ros.role === 'photo').src).toBe('/img/a1');
  });

  it('finds layers by role and rejects designs of the wrong size', () => {
    const d = buildDesign({ title: 'Test', preset: BUILTIN_PRESETS[0], slides, brand: {} as any, photoUrl: (id) => id });
    expect(setRoleText(d, 'headline', 'New headline')).toBe(true);
    expect(d.pages[0].elements.find((e: any) => e.ros.role === 'headline').text).toBe('New headline');
    expect(setRoleText(d, 'missing', 'x')).toBe(false);
    expect(checkDesign({ ...d, width: 500 })).toMatch(/1080/);
    expect(checkDesign({ ...d, pages: [] })).toBeTruthy();
  });
});
