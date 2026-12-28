// How bots answer questions. Each topic lists common answers, most popular first, so a "smart"
// bot gives the answer most people would and an "easy" bot picks from further down the list.
// Topics are matched by keywords in the question; the first matching rule wins.

const TOPICS = [
  [/day of the week/, ['Friday', 'Saturday', 'Sunday', 'Monday', 'Wednesday']],
  [/\bmonth\b/, ['December', 'July', 'October', 'January', 'June']],
  [/\bseason\b/, ['summer', 'winter', 'fall', 'spring']],
  [/time of day|time period/, ['morning', 'night', 'noon', 'evening']],
  [/\byear\b|decade/, ['2000', '1999', 'the 80s', '1990']],
  [/number|die\b/, ['7', '3', '10', '5', '1']],
  [/letter of the alphabet|three-letter|four-letter/, ['A', 'cat', 'Z', 'love']],
  [/playing card|card suit/, ['ace of spades', 'hearts', 'king', 'spades']],
  [/something (that is )?red|red (fruit|food)/, ['apple', 'strawberry', 'fire truck', 'tomato', 'rose']],
  [/something (that is )?yellow|yellow fruit/, ['banana', 'sun', 'lemon', 'school bus', 'corn']],
  [/something (that is )?(green)/, ['grass', 'frog', 'tree', 'broccoli', 'leaf']],
  [/something (that is )?blue/, ['sky', 'ocean', 'blueberry', 'water', 'jeans']],
  [/something (that is )?purple/, ['grape', 'eggplant', 'plum', 'violet']],
  [/something (that is )?(white)|white food/, ['snow', 'milk', 'rice', 'cloud', 'paper']],
  [/orange food/, ['carrot', 'orange', 'pumpkin', 'cheese', 'sweet potato']],
  [/silver|shiny|gold/, ['coin', 'ring', 'crown', 'spoon', 'mirror']],
  [/colou?r/, ['blue', 'red', 'green', 'purple', 'yellow', 'pink']],
  [/dinosaur/, ['T-Rex', 'Triceratops', 'Stegosaurus', 'Velociraptor']],
  [/dog breed|name for a dog/, ['Labrador', 'Golden Retriever', 'Poodle', 'Max', 'Buddy']],
  [/name for a cat|name for a pet|goldfish/, ['Whiskers', 'Max', 'Bella', 'Fluffy', 'Goldie']],
  [/\bpet\b/, ['dog', 'cat', 'fish', 'hamster', 'rabbit']],
  [/\bbird\b/, ['eagle', 'robin', 'parrot', 'owl', 'penguin']],
  [/\bfish\b|sea (animal|creature)|in the ocean|swims/, ['shark', 'whale', 'dolphin', 'octopus', 'goldfish']],
  [/\bbug\b|stings/, ['bee', 'ant', 'spider', 'butterfly', 'mosquito']],
  [/farm/, ['cow', 'pig', 'chicken', 'horse', 'tractor']],
  [/jungle|zoo|big cat|stripes|spots|long neck/, ['lion', 'tiger', 'elephant', 'giraffe', 'monkey', 'zebra']],
  [/forest|woods|backyard/, ['deer', 'bear', 'squirrel', 'owl', 'rabbit']],
  [/fast animal/, ['cheetah', 'horse', 'rabbit', 'falcon']],
  [/slow animal/, ['turtle', 'snail', 'sloth', 'tortoise']],
  [/animal|reptile|creature/, ['dog', 'cat', 'lion', 'elephant', 'snake']],
  [/fruit/, ['apple', 'banana', 'orange', 'strawberry', 'grape', 'mango']],
  [/vegetable/, ['carrot', 'broccoli', 'potato', 'peas', 'corn', 'lettuce']],
  [/breakfast|pancake|cereal|eggs/, ['pancakes', 'cereal', 'eggs', 'toast', 'bacon', 'waffles']],
  [/pizza topping/, ['pepperoni', 'cheese', 'mushrooms', 'sausage', 'pineapple']],
  [/ice cream/, ['chocolate', 'vanilla', 'strawberry', 'mint chip', 'cookie dough']],
  [/candy|chocolate bar/, ['Snickers', 'M&Ms', 'KitKat', 'Skittles', 'gummy bears']],
  [/dessert|cake|cookie|pie|sweet/, ['cake', 'ice cream', 'cookies', 'brownies', 'pie']],
  [/drink|smoothie/, ['water', 'coffee', 'juice', 'soda', 'milk', 'tea']],
  [/snack|crunchy|popcorn/, ['chips', 'popcorn', 'pretzels', 'crackers', 'nuts']],
  [/sandwich|bread|hot dog/, ['ketchup', 'mustard', 'cheese', 'ham', 'peanut butter']],
  [/soup|pasta|spicy|mexican|comfort food|fast food|food/, ['pizza', 'spaghetti', 'tacos', 'burger', 'chicken soup', 'mac and cheese']],
  [/spice|condiment/, ['salt', 'pepper', 'ketchup', 'cinnamon', 'garlic']],
  [/sport|ball game|stadium|referee|gym/, ['soccer', 'basketball', 'football', 'baseball', 'tennis']],
  [/video game/, ['Mario', 'Minecraft', 'Fortnite', 'Tetris', 'Pac-Man']],
  [/board game|card game|party game|chess|monopoly/, ['Monopoly', 'Uno', 'chess', 'Scrabble', 'Clue']],
  [/game/, ['tag', 'hide and seek', 'Uno', 'charades', 'Monopoly']],
  [/car brand|fancy car/, ['Toyota', 'Ford', 'Honda', 'Tesla', 'BMW']],
  [/wheels|vehicle|on a bicycle/, ['car', 'bike', 'bus', 'train', 'skateboard']],
  [/flies|in the sky|airport|cloud/, ['plane', 'bird', 'cloud', 'kite', 'sun']],
  [/planet|space|astronaut|night sky|stars/, ['moon', 'Mars', 'stars', 'rocket', 'Saturn']],
  [/country|continent|vacation|place/, ['Italy', 'Japan', 'France', 'Hawaii', 'Mexico']],
  [/city/, ['Paris', 'New York', 'London', 'Tokyo', 'Rome']],
  [/landmark|national park/, ['Eiffel Tower', 'Grand Canyon', 'Statue of Liberty', 'Yellowstone']],
  [/superhero|villain|superpower/, ['Superman', 'Batman', 'Spider-Man', 'flying', 'Joker']],
  [/wizard|magic|fairy tale|princess|castle|mythical|monster/, ['dragon', 'Harry Potter', 'Cinderella', 'unicorn', 'knight']],
  [/instrument|band\b|orchestra/, ['guitar', 'piano', 'drums', 'violin', 'trumpet']],
  [/singer|song|music/, ['Taylor Swift', 'Happy Birthday', 'Elvis', 'Jingle Bells', 'pop']],
  [/movie|cartoon|tv show|character/, ['Frozen', 'Toy Story', 'Star Wars', 'SpongeBob', 'Shrek']],
  [/weather|rain|snow day|cold/, ['rain', 'snow', 'sun', 'umbrella', 'ice']],
  [/hot\b|desert|burn/, ['sun', 'fire', 'coffee', 'oven', 'sand']],
  [/wedding|bride/, ['cake', 'rings', 'flowers', 'dancing', 'dress']],
  [/birthday|party/, ['cake', 'balloons', 'presents', 'candles', 'games']],
  [/holiday|christmas|halloween|thanksgiving/, ['Christmas', 'cake', 'presents', 'balloons', 'turkey']],
  [/costume/, ['witch', 'ghost', 'vampire', 'superhero', 'pirate']],
  [/job|uniform|chef|teacher|doctor|police/, ['doctor', 'teacher', 'firefighter', 'chef', 'nurse']],
  [/body part|face|feet/, ['hand', 'eye', 'nose', 'foot', 'heart']],
  [/flower|garden|grows/, ['rose', 'sunflower', 'tulip', 'daisy', 'tomato']],
  [/toy|playground|park/, ['Lego', 'swing', 'slide', 'teddy bear', 'ball']],
  [/kitchen|cook|fridge|freezer|microwave/, ['fork', 'pan', 'fridge', 'ice cream', 'spoon']],
  [/bathroom|shower|medicine/, ['toothbrush', 'soap', 'towel', 'shampoo', 'toilet paper']],
  [/bedroom|bed|sleepover|sleep/, ['pillow', 'blanket', 'bed', 'teddy bear', 'pajamas']],
  [/school|teacher|pencil|classroom|backpack/, ['pencil', 'book', 'eraser', 'math', 'notebook']],
  [/tool|garage|construction|breaks/, ['hammer', 'screwdriver', 'wrench', 'drill', 'saw']],
  [/wear|shoe|clothes|costume|winter/, ['hat', 'shoes', 'coat', 'socks', 'scarf']],
  [/beach|pool|sand|summer/, ['towel', 'sunscreen', 'ball', 'sandcastle', 'swimsuit']],
  [/camping|campfire|fire/, ['tent', 's\'mores', 'marshmallows', 'flashlight', 'sleeping bag']],
  [/junk drawer|pocket|purse|couch|lost/, ['keys', 'phone', 'coins', 'remote', 'pen']],
  [/plug in|batteries|beeps|electric|alarm/, ['phone', 'TV', 'lamp', 'microwave', 'alarm clock']],
  [/smell/, ['flowers', 'cookies', 'garbage', 'coffee', 'vanilla']],
  [/sound|loud|noise|rings/, ['thunder', 'siren', 'bell', 'phone', 'dog barking']],
  [/scary|haunted|afraid|phobia/, ['ghost', 'spider', 'clown', 'the dark', 'snakes']],
  [/shape|round|square/, ['circle', 'ball', 'square', 'triangle', 'star']],
  [/excuse/, ['traffic', 'the dog ate it', 'I overslept', 'I\'m tired']],
  [/word that means "big"/, ['huge', 'giant', 'large', 'enormous']],
  [/word that means "happy"/, ['joyful', 'glad', 'cheerful', 'excited']],
  [/word that means "fast"/, ['quick', 'speedy', 'rapid', 'swift']],
  [/feeling|mood/, ['happy', 'excited', 'tired', 'love']],
  [/rhymes with "cat"/, ['hat', 'bat', 'mat', 'rat']],
  [/rhymes with "blue"/, ['shoe', 'two', 'true', 'glue']],
  [/rhymes with "light"/, ['night', 'bright', 'kite', 'white']],
  [/rhymes with "me"/, ['tree', 'bee', 'see', 'free']],
  [/rhymes with "cake"/, ['lake', 'bake', 'snake', 'make']],
  [/starts with "z"/, ['zebra', 'zoo', 'zero', 'zipper']],
  [/starts with "q"/, ['queen', 'quiet', 'quick', 'question']],
  [/starts with "j"/, ['jump', 'juice', 'jelly', 'jacket']],
  [/name/, ['Sam', 'Max', 'Emma', 'Robot', 'Alex']],
];

const GENERIC = ['phone', 'ball', 'book', 'chair', 'key', 'box', 'hat', 'cup'];

const answersFor = (question) => {
  const q = String(question).toLowerCase();
  const hit = TOPICS.find(([re]) => re.test(q));
  return hit ? hit[1] : GENERIC;
};

// How each skill level plays: chance of "reading" a human partner's mind, and how far down the
// popularity list the bot will reach when it guesses.
const SKILL = {
  easy: { copy: 0.15, pick: (list) => list[Math.floor(Math.random() * list.length)] },
  normal: { copy: 0.4, pick: (list) => list[Math.floor(Math.random() * Math.min(3, list.length))] },
  smart: { copy: 0.65, pick: (list) => (Math.random() < 0.75 ? list[0] : list[Math.min(1, list.length - 1)]) },
};

function botAnswer(question, skill, partnerAnswer) {
  const s = SKILL[skill] || SKILL.normal;
  if (partnerAnswer && Math.random() < s.copy) return partnerAnswer;
  return s.pick(answersFor(question));
}

// Bets: smarter bots guess closer to how well pairs usually do (about 1-2 matches).
function botBet(skill) {
  if (skill === 'easy') return Math.floor(Math.random() * 4);
  const weights = skill === 'smart' ? [0.15, 0.4, 0.35, 0.1] : [0.25, 0.3, 0.3, 0.15];
  let r = Math.random();
  for (let i = 0; i < 4; i++) { r -= weights[i]; if (r <= 0) return i; }
  return 1;
}

module.exports = { botAnswer, botBet, answersFor, BOT_SKILLS: Object.keys(SKILL) };
