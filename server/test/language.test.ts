import { describe, expect, it } from 'vitest';
import { isLikelyEnglish } from '../src/music/language.js';

describe('isLikelyEnglish', () => {
  it.each([
    ['Bohemian Rhapsody', 'Queen'],
    ["Don't Stop Me Now - Remastered 2011", 'Queen'],
    ['Wonderwall', 'Oasis'],
    ['...Baby One More Time', 'Britney Spears'],
    ['Viva La Vida', 'Coldplay'],
    ["Livin' la Vida Loca", 'Ricky Martin'],
    ['Hips Don’t Lie (feat. Wyclef Jean)', 'Shakira'],
    ['La Isla Bonita', 'Madonna'],
    ['Le Freak', 'Chic'],
    ['De Do Do Do, De Da Da Da', 'The Police'],
    ["That's Amore", 'Dean Martin'],
    ['Mambo No. 5 (a Little Bit of...)', 'Lou Bega'],
    ['Señorita', 'Shawn Mendes'],
    ['Crazy in Love (feat. JAY-Z)', 'Beyoncé'],
    ['Kickstart My Heart', 'Mötley Crüe'],
    ['Smells Like Teen Spirit', 'Nirvana'],
    ['Mr. Brightside', 'The Killers'],
    ['Umbrella', 'Rihanna'],
    ["C'est La Vie", 'B*Witched'],
    ['Shower', 'Becky G'],
  ])('keeps "%s" by %s', (title, artist) => {
    expect(isLikelyEnglish(title, artist)).toBe(true);
  });

  it.each([
    ['Despacito - Remix', 'Luis Fonsi'],
    ['Macarena', 'Los del Río'],
    ['FLÜGEL', 'Ski Aggu'],
    ['Dragostea Din Tei', 'O-Zone'],
    ['99 Luftballons', 'Nena'],
    ['Je veux', 'Zaz'],
    ['Alors on danse', 'Stromae'],
    ['Corazón Espinado', 'Santana'],
    ['Mi Gente', 'J Balvin'],
    ['Tití Me Preguntó', 'Bad Bunny'],
    ['Ich will', 'Rammstein'],
    ['Liebe ist alles', 'Rosenstolz'],
    ['Ti amo', 'Umberto Tozzi'],
    ['강남스타일', 'PSY'],
    ['Кукушка', 'Кино'],
    ['Szerelem', 'Anyone'],
  ])('drops "%s" by %s', (title, artist) => {
    expect(isLikelyEnglish(title, artist)).toBe(false);
  });

  it('keeps titles that give no clue either way (a known limit: Deezer has no language data)', () => {
    expect(isLikelyEnglish('Strobo', 'Ski Aggu')).toBe(true);
  });
});
