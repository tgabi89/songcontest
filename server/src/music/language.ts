// Deezer doesn't say what language a song is in, so this is a best-effort
// guess from the title (and a few artists). It errs on the side of dropping
// a song when the title is clearly in another language.

import { answerKey, cleanTitle } from './text.js';

/** Scripts that are never English: Greek, Cyrillic, Hebrew, Arabic, Indic, Thai, CJK, Korean. */
const NON_LATIN = /[Ͱ-ϿЀ-ԯ֐-׿؀-ۿऀ-෿฀-๿ᄀ-ᇿ぀-ヿ㐀-鿿가-힯]/;
/** Accented Latin letters (é, ñ, ü, ő…), rare in English titles. */
const ACCENTED = /[À-ÖØ-öø-ÿĀ-ſ]/;

const ENGLISH_WORDS = new Set(
  `the a an i i'm i'll i've i'd you you're your you'll me my mine we we're our us he she it it's its they them their
  love of and to in on at for with from by all be is are was were been don't can't won't ain't isn't didn't can could would
  should just what when where who why how this that that's these those there here baby night heart girl girls boy boys like
  never ever get got go going gonna wanna come back up down time way life world man one out let let's say think feel want
  need know take make tonight dance song little good bad every only still without oh yeah so if but not more my some
  home over under again always forever into through around every everybody somebody nobody something nothing`.split(/\s+/),
);

/** Common words that only appear in other languages' titles (Spanish, French, German, Italian, Portuguese, Dutch, Hungarian, Nordic). */
const FOREIGN_WORDS = new Set(
  `el una que qué por para con sin yo eres soy quiero todo nada noche corazón corazon amor te mucho contigo pero cuando
  je moi toi pas pour avec une est et c'est mon ton amour toujours rien qui dans nous vous cette elle ne oui tout jamais j'ai l'amour ça quand
  der das und ich du nicht ein eine mit mein meine liebe für auf ist nur wie wir ihr sie dich mich mir dir kein keine zeit herz nacht immer noch schon auch wenn bist habe alles
  il gli che non sei sono amore ti cuore della nel mia mio bella
  você voce não nao meu minha eu coração saudade sem
  het een ik niet jij mijn wij
  és nem egy szerelem vagy már még csak szeretlek
  och jag inte att det`.split(/\s+/),
);

/** Famous non-English hits that show up on English charts and playlists anyway. */
const NON_ENGLISH_TITLES = new Set(
  [
    'Despacito', 'Macarena', 'Gangnam Style', 'Dragostea Din Tei', '99 Luftballons', 'La Bamba', 'Rock Me Amadeus',
    'Asereje', 'The Ketchup Song (Asereje)', 'Danza Kuduro', 'Ai Se Eu Te Pego', 'Lambada', 'Gasolina', 'Mi Gente',
    'Bailando', 'Con Calma', 'Tusa', 'Alors on danse', 'Papaoutai', 'Sukiyaki', 'Volare', 'Nessun Dorma', 'Ella, elle l\'a',
    'Voyage, voyage', 'Du hast', 'Sonne', 'Ich will', 'Atemlos durch die Nacht', 'Felicità', 'Bella Ciao', 'Dákiti', 'Calma',
    'Taki Taki', 'La Isla Bonita (Spanish Version)', 'Waka Waka (Esto es África)', 'Tití Me Preguntó', 'Me Porto Bonito',
    'Pepas', 'Hawái', 'Dákiti', 'La Gozadera', 'Vivir Mi Vida', 'Propuesta Indecente', 'Bamboleo', 'Volare (Nel blu dipinto di blu)',
  ].map(answerKey),
);

/** Artists who (almost) only release songs in other languages. */
const NON_ENGLISH_ARTISTS = new Set(
  [
    'Bad Bunny', 'J Balvin', 'Daddy Yankee', 'Ozuna', 'Maluma', 'Karol G', 'Rosalía', 'Rauw Alejandro', 'Anuel AA', 'Nicky Jam',
    'Romeo Santos', 'Aventura', 'Juanes', 'Manu Chao', 'Stromae', 'Indila', 'Rammstein', 'Nena', 'Falco', 'Laura Pausini',
    'Eros Ramazzotti', 'Andrea Bocelli', 'Zaz', 'Kendji Girac', 'O-Zone', 'Los del Río', 'Las Ketchup', 'Gipsy Kings',
    'Peso Pluma', 'Feid', 'Myke Towers', 'Sech', 'Tini', 'Aitana', 'Helene Fischer', 'Andreas Bourani', 'Mark Forster',
    'Herbert Grönemeyer', 'Die Toten Hosen', 'Kollegah', 'Capital Bra', 'Bonez MC', 'RAF Camora', 'Apache 207', 'Luciano',
    'Sido', 'Bushido', 'Cro', 'Mylène Farmer', 'Jul', 'Ninho', 'Aya Nakamura', 'PNL', 'Gims',
    'Vegedream', 'Tiziano Ferro', 'Ricchi e Poveri', 'Al Bano & Romina Power', 'Wolfgang Petry',
  ].map(answerKey),
);

/** Well-known English songs whose titles would otherwise look foreign. */
const ENGLISH_ANYWAY = new Set(
  ['Viva La Vida', "Livin' la Vida Loca", "C'est La Vie", 'Señorita', 'Déjà Vu', "That's Amore", 'Que Sera, Sera', 'La Isla Bonita', 'Café', 'Pokémon Theme', 'Rosé'].map(answerKey),
);

export function isLikelyEnglish(rawTitle: string, artist = ''): boolean {
  const title = cleanTitle(rawTitle).replace(/[’‘`]/g, "'");
  const key = answerKey(title);
  if (ENGLISH_ANYWAY.has(key)) return true;
  if (NON_LATIN.test(title) || NON_LATIN.test(artist)) return false;
  if (NON_ENGLISH_TITLES.has(key)) return false;
  if (artist && NON_ENGLISH_ARTISTS.has(answerKey(artist))) return false;

  const words = title.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  let english = 0;
  let foreign = 0;
  for (const raw of words) {
    const w = raw.replace(/^'+|'+$/g, '');
    if (ENGLISH_WORDS.has(w)) english++;
    if (FOREIGN_WORDS.has(w)) foreign++;
  }
  if (foreign > english) return false;
  if (ACCENTED.test(title) && english === 0) return false;
  return true;
}
