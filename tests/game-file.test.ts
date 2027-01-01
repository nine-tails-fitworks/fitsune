import { expect, test } from 'vitest';
import { fitsInFile } from '../src/lib/server/fits/game-file.ts';
import { togetherIn } from '../src/lib/ships/fits.ts';
import { within } from './limit.ts';

const file = (inside: string) => `<?xml version="1.0" ?>\n\t<fittings>\n${inside}\n\t</fittings>\n`;

test('the file of the game gives each fit with its places and amounts', () => {
  const fits = fitsInFile(file(`
    <fitting name="Roam &lt;&amp;&gt; &#8364;">
      <description value="a &quot;note&quot;"/>
      <shipType value="Rifter"/>
      <hardware slot="low slot 0" type="Damage Control II"/>
      <hardware qty="5" slot="drone bay" type="Hobgoblin II"/>
    </fitting>
    <fitting name='Zweiter'><description value=""/><shipType value="Vexor"/></fitting>`));
  expect(fits).toEqual([
    { name: 'Roam <&> €', description: 'a "note"', ship: 'Rifter', items: [{ slot: 'low slot 0', name: 'Damage Control II', quantity: 1 }, { slot: 'drone bay', name: 'Hobgoblin II', quantity: 5 }] },
    { name: 'Zweiter', description: '', ship: 'Vexor', items: [] },
  ]);
});

test('a game in another language also gives the English names, and those count', () => {
  const [fit] = fitsInFile(file('<fitting name="x"><shipType value="&lt;localized hint=&quot;Rifter&quot;&gt;Rifter*&lt;/localized&gt;"/><hardware slot="low slot 0" type="&lt;localized hint=&quot;Damage Control II&quot;&gt;Schadenskontrolle II*&lt;/localized&gt;"/></fitting>'))!;
  expect([fit!.ship, fit!.items[0]!.name]).toEqual(['Rifter', 'Damage Control II']);
});

test('what is no such file, is broken or defines something of its own does no harm', () => {
  expect(fitsInFile('[Rifter, x]')).toBeNull();
  expect(fitsInFile('')).toBeNull();
  expect(fitsInFile(file(''))).toEqual([]);
  // What is in a comment or belongs to no fit is not there.
  expect(fitsInFile(file('<shipType value="Rifter"/><!-- <fitting name="x"> --><hardware type="x"/>'))).toEqual([]);
  const bomb = `<!DOCTYPE x [<!ENTITY a "${'z'.repeat(99)}"><!ENTITY b SYSTEM "file:///etc/passwd">]>${file('<fitting name="&a;&b;&#1114112;"><shipType value="Rifter"/></fitting>')}`;
  expect(fitsInFile(bomb)![0]!.name).toBe('&a;&b;&#1114112;');
  expect(fitsInFile(file('<fitting name="x"><shipType value="Rifter"/><hardware slot="__proto__ slot 0" qty="-1" type="y"/>'))![0]!.items).toEqual([{ slot: '__proto__ slot 0', name: 'y', quantity: 1 }]);
});

test.each([['<'], ['<fitting '], ['a'], ['<hardware a="'], ['&#'], ['<!--'], ['&lt;localized hint=&quot;'], ['<fitting name="x" '], [' a'], ['= ']])('a file of 500 KB with nothing but %s is read at once', (piece) => {
  const start = performance.now();
  fitsInFile(`<fittings><fitting ${piece.repeat(500_000 / piece.length)}`);
  fitsInFile(`<fittings><fitting name="${piece.replaceAll(/["<]/g, '').repeat(100_000)}"><shipType value="${piece.replaceAll(/["<]/g, '').repeat(50_000)}"/>`);
  expect(performance.now() - start).toBeLessThan(within(500));
});

test('the lists of all characters are one, and it says whose is missing', () => {
  const list = (fits: number[], message: string | null = null) => ({ fits, message });
  expect(togetherIn([list([1, 2]), list([], 'aus'), list([3]), list([], 'aus')], '')).toEqual({ characterId: 0, name: '', fits: [1, 2, 3], message: null, problems: ['aus'] });
  expect(togetherIn([list([], 'aus'), list([], 'weg')], '')).toEqual({ characterId: 0, name: '', fits: [], message: 'aus weg' });
  expect(togetherIn([list([])], '')).toMatchObject({ message: null, problems: [] });
});
