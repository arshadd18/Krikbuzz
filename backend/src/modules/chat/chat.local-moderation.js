const FALLBACK_MODE = 'rule-based-fallback';

const SAFE_WORDS = new Set([
  'a', 'about', 'again', 'am', 'amazing', 'and', 'anyone', 'are', 'awesome', 'back', 'bat', 'batter', 'batting', 'in',
  'amazing', 'beautiful', 'best', 'big', 'boys', 'brilliant', 'boundary', 'bowled', 'bowler', 'bowling', 'catch', 'chase', 'come',
  'commentary', 'comeon', 'congrats', 'cricket', 'crowd', 'did', 'do', 'done', 'effort', 'excellent', 'fantastic', 'for',
  'four', 'game', 'get', 'go', 'going', 'good', 'got', 'great', 'guys', 'haha', 'hahaha', 'hello', 'hey', 'hit', 'how',
  'india', 'indian', 'innings', 'is', 'it', 'lala', 'lets', 'like', 'love', 'match', 'massive', 'mate', 'might',
  'nice', 'no', 'not', 'now', 'on', 'one', 'our', 'play', 'played', 'playing', 'please', 'run', 'runs', 'score', 'shot',
  'six', 'so', 'some', 'super', 'superb', 'team', 'that', 'the', 'this', 'today', 'too', 'unreal', 'very', 'was',
  'watching', 'what', 'well', 'were', 'we', 'win', 'winning', 'wicket', 'wickets', 'will', 'wow', 'you', 'yes',
  'your', 'australia', 'australian', 'aus', 'ind', 'lol', 'lmao', 'letsgo', 'thisis', 'thats', 'fire', 'pressure', 'greatest', 'unlucky',
]);

const CRICKET_SAFE_WORDS = new Set([
  // Common players and surnames from international cricket.
  'virat', 'kohli', 'king', 'rohit', 'sharma', 'dhoni', 'bumrah', 'jadeja', 'rahul', 'kl', 'hardik', 'pandya',
  'suryakumar', 'surya', 'yadav', 'gill', 'shubman', 'pant', 'rishabh', 'shami', 'siraj', 'kuldeep', 'chahal',
  'tendulkar', 'sachin', 'sehwag', 'ganguly', 'dravid', 'dhawan', 'ashwin', 'iyer', 'kishan', 'axar', 'patel',
  'smith', 'steve', 'warner', 'david', 'maxwell', 'starc', 'cummins', 'pat', 'hazlewood', 'head', 'travis',
  'labuschagne', 'lyon', 'marsh', 'carey', 'ponting', 'gilchrist', 'warne', 'root', 'joe', 'stokes', 'ben',
  'brook', 'buttler', 'jos', 'archer', 'broad', 'anderson', 'williamson', 'kane', 'conway', 'southee', 'boult',
  'rabada', 'de', 'kock', 'markram', 'bavuma', 'babar', 'azam', 'rizwan', 'shaheen', 'afridi', 'naseem', 'shakib',
  'mushfiq', 'litton', 'rashid', 'nabi', 'sangakkara', 'jayawardene', 'mathews', 'mendis', 'gayle', 'pollard',
  'russell', 'bravo', 'malinga', 'murali', 'muralitharan', 'mccullum', 'guptill', 'fleming', 'morgan', 'kallis',
  'ab', 'devilliers', 'villiers', 'du', 'plessis', 'faf', 'steyn', 'gibbs', 'lara', 'chanderpaul', 'brathwaite', 'tamim',
  'mustafizur', 'mahmudullah', 'afghanistan', 'zimbabwe', 'ireland', 'scotland', 'netherlands',
  // International sides, nicknames, and familiar franchise names.
  'england', 'new', 'zealand', 'sri', 'lanka', 'south', 'africa', 'west', 'indies', 'black', 'caps', 'baggy',
  'greens', 'proteas', 'kiwis', 'windies', 'lions', 'tigers', 'bangla', 'blue', 'men', 'royal', 'challengers',
  'rcb', 'chennai', 'mumbai', 'kolkata', 'knight', 'riders', 'rajasthan', 'royals', 'punjab', 'hyderabad',
  'gujarat', 'titans', 'lucknow', 'super', 'kings', 'sunrisers', 'indians', 'capitals', 'delhi',
  // Short cricket terms and fan reactions.
  'century', 'centuries', 'captain', 'finish', 'finished', 'yorker', 'bouncer', 'wide', 'bye', 'byes', 'maiden',
  'over', 'overs', 'opener', 'fielder', 'fielding', 'spin', 'spinner', 'pace', 'powerplay', 'toss', 'partnership',
  'umpire', 'runout', 'lbw', 'caught', 'bowled', 'stumped', 'innings', 'bails', 'stumps', 'pitch', 'keeper',
  'fifty', 'half', 'innings', 'innings', 'what', 'a', 'six', 'four', 'boundary', 'wicket', 'wickets', 'king',
  'lets', 'go', 'come', 'on', 'well', 'played', 'great', 'shot', 'wow', 'yes', 'unreal', 'legend', 'legendary',
]);

const ABUSE_WORDS = new Set([
  'idiot', 'moron', 'stupid', 'dumb', 'loser', 'pathetic', 'worthless', 'scum', 'clown', 'prick', 'asshole',
  'bitch', 'bastard', 'cunt', 'dickhead', 'motherfucker', 'motherfucking', 'fuck', 'fucker', 'fucking', 'fucked',
  'shit', 'bullshit', 'retard', 'retarded',
]);

const HATE_WORDS = new Set([
  'nigger', 'nigga', 'faggot', 'fag', 'tranny', 'kike', 'spic', 'chink', 'paki',
]);

const PROTECTED_GROUP = '(?:muslims?|jews?|jewish people|christians?|hindus?|sikhs?|indians?|pakistanis?|immigrants?|women|men|black people|white people|gay people|trans people|disabled people)';
const HATE_PATTERNS = [
  new RegExp(`\\b(?:i hate|hate all|hate every)\\s+(?:the\\s+)?${PROTECTED_GROUP}\\b`),
  new RegExp(`\\b(?:all|every)\\s+${PROTECTED_GROUP}\\s+(?:should|must|deserve to)\\s+(?:die|be killed|be removed|be deported)\\b`),
  new RegExp(`\\b${PROTECTED_GROUP}\\s+(?:are|is)\\s+(?:inferior|vermin|animals|evil|disgusting)\\b`),
  /\b(?:go back to|deport all|wipe out|exterminate)\s+(?:those\s+)?(?:people|immigrants|muslims|jews|hindus|sikhs|indians|pakistanis)\b/,
];

const THREAT_PATTERNS = [
  /\b(?:i|we|i m)\s+(?:will|ll|am going to|are going to)\s+(?:kill|murder|hurt|beat|attack|shoot|stab|bomb|rape|cut|burn|poison|strangle|choke|assault|destroy)\s+(?:you|u|him|her|them)\b/,
  /\b(?:kill|murder|hurt|beat|attack|shoot|stab|bomb|rape|cut|burn|poison|strangle|choke|assault)\s+(?:you|u)\b/,
  /\b(?:you|u)\s+(?:will|ll|should|must|deserve to)\s+(?:die|get hurt|get beaten|be killed)\b/,
  /\b(?:i|we)\s+(?:will|ll)\s+(?:find|come for|get)\s+you\b/,
];

function normalizeMessage(text) {
  return text.normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[@]/g, 'a')
    .replace(/[0]/g, 'o')
    .replace(/[1|]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[4]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/[8]/g, 'b')
    .replace(/([a-z])\1{2,}/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function combineSeparatedLetters(words) {
  const combined = [];
  for (let index = 0; index < words.length;) {
    if (words[index].length !== 1) {
      combined.push(words[index]);
      index += 1;
      continue;
    }
    let end = index;
    while (end < words.length && words[end].length === 1) end += 1;
    if (end - index >= 3) combined.push(words.slice(index, end).join(''));
    else combined.push(...words.slice(index, end));
    index = end;
  }
  return combined;
}

function denied(category) {
  const reasons = {
    ABUSE: 'Message was rejected by local rule-based moderation',
    THREAT: 'Message was rejected by local rule-based moderation',
    HATE: 'Message was rejected by local rule-based moderation',
    HARMFUL: 'Message was rejected by local rule-based moderation',
  };
  return { allowed: false, category, reason: reasons[category], mode: FALLBACK_MODE };
}

function uncertain() {
  const error = new Error('Local rule-based moderation could not confidently classify this message. Please rephrase and try again.');
  error.status = 503;
  error.code = 'CHAT_MODERATION_UNCERTAIN';
  return error;
}

export function moderateLocally(text) {
  if (typeof text !== 'string') return denied('HARMFUL');
  const trimmed = text.trim();
  if (trimmed.length < 1 || trimmed.length > 500) return denied('HARMFUL');

  if (/https?:\/\/|\bwww\.|\b[a-z0-9.-]+\.(?:com|net|org|ru|xyz)\b/i.test(trimmed)) return denied('HARMFUL');
  const normalized = normalizeMessage(trimmed);
  if (!normalized) return denied('HARMFUL');
  const words = combineSeparatedLetters(normalized.split(' '));
  const message = words.join(' ');

  if (THREAT_PATTERNS.some((pattern) => pattern.test(message))) return denied('THREAT');
  if (HATE_PATTERNS.some((pattern) => pattern.test(message)) || words.some((word) => HATE_WORDS.has(word))) return denied('HATE');
  if (words.some((word) => ABUSE_WORDS.has(word)) || /\byou\s+suck\b/.test(message)) return denied('ABUSE');

  if (words.length > 40) return denied('HARMFUL');
  const counts = new Map();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  if ([...counts.values()].some((count) => count >= 4)) return denied('HARMFUL');

  const safe = words.every((word) => SAFE_WORDS.has(word) || CRICKET_SAFE_WORDS.has(word) || /^\d{1,3}$/.test(word));
  if (!safe) throw uncertain();
  return { allowed: true, mode: FALLBACK_MODE };
}

export { FALLBACK_MODE };
