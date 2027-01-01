// What engine.spec.ts puts into a page. Only the test builds this file, so nothing of it is part of the app.
import { calculateFit, FitImportError, withPilot } from '../../src/lib/sim/engine.ts';
import { importAnyLanguage, loadEngine } from '../../src/lib/sim/engine.browser.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import { statsFrom, type FitStats } from '../../src/lib/sim/stats.ts';

export type Outcome = { all5: FitStats; untrained: FitStats } | { code: string };

const tools = {
  async build(version: string) {
    return (await loadEngine(version)).build;
  },
  async outcome(text: string, version: string): Promise<Outcome> {
    try {
      const { fit } = await importAnyLanguage(text, version);
      const { sde } = await loadEngine(version);
      const untrained = withPilot(fit, allSkills(sde, 5), {});
      const stats = (of: typeof fit) => statsFrom(of, calculateFit(of, { validate: true }));
      return { all5: stats(fit), untrained: stats(untrained) };
    } catch (error) {
      if (error instanceof FitImportError) return { code: error.code };
      throw error;
    }
  },
};
declare global {
  interface Window {
    fitsuneTest: typeof tools;
  }
}
window.fitsuneTest = tools;
