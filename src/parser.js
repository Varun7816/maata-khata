// Rule-based understanding of one spoken ledger sentence.
// It runs on every request (fast, free, works offline). When it is unsure and a
// Sarvam key is set, server.js asks the LLM instead and checks its answer here too.

const { tokenize, findNumbers, norm, nameKey, similarNames } = require('./telugu');

// Keyword lists are written as people say them and normalised once.
const words = (...list) => new Set(list.map(norm));

const CURRENCY = words('rupayalu', 'rupaayalu', 'rupaay', 'rupaya', 'rupayi', 'rupees', 'rupee', 'rs', 'rupiya',
  'rupaiya', 'rupaye', 'రూపాయలు', 'రూపాయి', 'రూపాయల', 'రూ', '₹', 'bucks');
const QTY_UNITS = words('kilo', 'kilolu', 'kilola', 'kg', 'kgs', 'kejee', 'litre', 'liter', 'litru', 'litrlu', 'packet',
  'packetlu', 'paket', 'dozen', 'dajanu', 'bag', 'sanchi', 'కిలో', 'కిలోలు', 'కిలోల', 'లీటర్', 'లీటరు', 'ప్యాకెట్',
  'ప్యాకెట్లు', 'డజను', 'సంచి', 'గ్రాములు', 'grams', 'gram');
// Common kirana items, so entries record WHAT was taken, not just how much.
// Each entry: canonical Telugu name, English name, then the ways people say it.
const ITEM_LIST = [
  ['బియ్యం', 'rice', 'biyyam', 'biyam', 'బియ్యం', 'rice', 'chaval'],
  ['కందిపప్పు', 'toor dal', 'kandipappu', 'కందిపప్పు', 'kandi'],
  ['పప్పు', 'dal', 'pappu', 'పప్పు', 'dal', 'daal'],
  ['మినపప్పు', 'urad dal', 'minapappu', 'మినపప్పు'],
  ['నూనె', 'oil', 'nune', 'noone', 'నూనె', 'oil', 'tel'],
  ['పాలు', 'milk', 'paalu', 'palu', 'పాలు', 'milk', 'doodh'],
  ['పెరుగు', 'curd', 'perugu', 'పెరుగు', 'curd', 'dahi'],
  ['చక్కెర', 'sugar', 'chakkera', 'చక్కెర', 'panchadara', 'పంచదార', 'sugar', 'cheeni'],
  ['ఉప్పు', 'salt', 'uppu', 'ఉప్పు', 'salt'],
  ['సబ్బు', 'soap', 'sabbu', 'సబ్బు', 'soap', 'sabbulu', 'సబ్బులు'],
  ['గోధుమ పిండి', 'atta', 'godhuma', 'గోధుమ', 'atta', 'pindi', 'పిండి'],
  ['రవ్వ', 'rava', 'ravva', 'రవ్వ', 'rava', 'suji'],
  ['టీ పొడి', 'tea powder', 'tea', 'టీ', 'chai'],
  ['కాఫీ పొడి', 'coffee powder', 'coffee', 'కాఫీ'],
  ['గుడ్లు', 'eggs', 'gudlu', 'గుడ్లు', 'egg', 'eggs', 'kodiguddu', 'కోడిగుడ్లు', 'anda'],
  ['బ్రెడ్', 'bread', 'bread', 'బ్రెడ్'],
  ['బిస్కెట్లు', 'biscuits', 'biscuit', 'biscuits', 'బిస్కెట్', 'బిస్కెట్లు'],
  ['చింతపండు', 'tamarind', 'chintapandu', 'చింతపండు'],
  ['కారం', 'chilli powder', 'karam', 'kaaram', 'కారం', 'mirchi'],
  ['పసుపు', 'turmeric', 'pasupu', 'పసుపు', 'haldi'],
  ['ఉల్లిపాయలు', 'onions', 'ullipayalu', 'ఉల్లిపాయలు', 'ullipaya', 'ఉల్లిపాయ', 'onion', 'onions', 'pyaz'],
  ['టమాటాలు', 'tomatoes', 'tomato', 'tomatoes', 'టమాటా', 'టమాటాలు', 'tamata'],
  ['బంగాళదుంపలు', 'potatoes', 'bangaladumpa', 'బంగాళదుంప', 'potato', 'aloo'],
  ['అగరబత్తి', 'agarbatti', 'agarbatti', 'అగరబత్తి', 'agarbathi'],
  ['పేస్ట్', 'toothpaste', 'paste', 'పేస్ట్', 'colgate'],
  ['షాంపూ', 'shampoo', 'shampoo', 'షాంపూ'],
  ['మ్యాగీ', 'noodles', 'maggi', 'మ్యాగీ', 'noodles'],
  ['కూల్ డ్రింక్', 'cold drink', 'cooldrink', 'కూల్డ్రింక్', 'thumsup', 'pepsi', 'coke'],
  ['నీళ్ల బాటిల్', 'water bottle', 'bottle', 'బాటిల్', 'water'],
  ['సిగరెట్లు', 'cigarettes', 'cigarette', 'సిగరెట్', 'cigarettes'],
  ['బెల్లం', 'jaggery', 'bellam', 'బెల్లం', 'gud'],
  ['వెల్లుల్లి', 'garlic', 'vellulli', 'వెల్లుల్లి', 'garlic'],
  ['అల్లం', 'ginger', 'allam', 'అల్లం', 'ginger'],
  ['పనీర్', 'paneer', 'paneer', 'panir', 'పనీర్', 'పన్నీర్'],
  ['వెన్న', 'butter', 'butter', 'బటర్', 'venna', 'వెన్న'],
  ['నెయ్యి', 'ghee', 'ghee', 'neyyi', 'నెయ్యి', 'నెయ్'],
  ['చీజ్', 'cheese', 'cheese', 'చీజ్'],
  ['చాక్లెట్లు', 'chocolates', 'chocolate', 'chocolates', 'చాక్లెట్', 'చాక్లెట్లు'],
  ['చిప్స్', 'chips', 'chips', 'lays', 'kurkure', 'చిప్స్'],
  ['జ్యూస్', 'juice', 'juice', 'frooti', 'maaza', 'జ్యూస్'],
  ['ఐస్ క్రీమ్', 'ice cream', 'icecream', 'ఐస్క్రీమ్', 'ఐస్‌క్రీమ్'],
  ['శనగపిండి', 'besan', 'besan', 'senagapindi', 'శనగపిండి'],
  ['పెసరపప్పు', 'moong dal', 'pesarapappu', 'పెసరపప్పు', 'moong'],
  ['కొబ్బరి నూనె', 'coconut oil', 'kobbarinune', 'కొబ్బరినూనె', 'coconutoil', 'parachute'],
  ['అటుకులు', 'poha', 'atukulu', 'అటుకులు', 'poha'],
  ['సేమియా', 'vermicelli', 'semiya', 'సేమియా', 'vermicelli'],
  ['పుల్లలు', 'matchbox', 'aggipetti', 'అగ్గిపెట్టె', 'matchbox', 'matches'],
  ['డిటర్జెంట్', 'detergent', 'surf', 'rin', 'tide', 'detergent', 'సర్ఫ్', 'డిటర్జెంట్'],
  ['బ్యాటరీ', 'batteries', 'battery', 'batteries', 'బ్యాటరీ'],

  // Vegetables and fruit
  ['బెండకాయలు', 'okra', 'bendakaya', 'bendakayalu', 'బెండకాయ', 'బెండకాయలు', 'bhindi', 'okra'],
  ['వంకాయలు', 'brinjal', 'vankaya', 'vankayalu', 'వంకాయ', 'వంకాయలు', 'brinjal', 'baingan'],
  ['పచ్చిమిర్చి', 'green chillies', 'pachimirchi', 'mirapakaya', 'mirapakayalu', 'పచ్చిమిర్చి', 'మిరపకాయలు', 'chilli', 'chillies'],
  ['క్యారెట్', 'carrot', 'carrot', 'carrots', 'క్యారెట్', 'క్యారెట్లు'],
  ['క్యాబేజీ', 'cabbage', 'cabbage', 'క్యాబేజీ'],
  ['కొత్తిమీర', 'coriander leaves', 'kothimeera', 'కొత్తిమీర', 'coriander'],
  ['కరివేపాకు', 'curry leaves', 'karivepaku', 'కరివేపాకు', 'curryleaves'],
  ['నిమ్మకాయలు', 'lemons', 'nimmakaya', 'nimmakayalu', 'నిమ్మకాయ', 'నిమ్మకాయలు', 'lemon', 'lemons', 'nimbu'],
  ['అరటిపండ్లు', 'bananas', 'aratipandu', 'aratipandlu', 'అరటిపండు', 'అరటిపండ్లు', 'banana', 'bananas', 'kela'],
  ['ఆపిల్', 'apples', 'apple', 'apples', 'ఆపిల్', 'ఆపిల్స్'],
  ['మామిడికాయలు', 'mangoes', 'mamidikaya', 'mamidi', 'మామిడి', 'మామిడికాయ', 'mango', 'mangoes'],
  ['కొబ్బరికాయ', 'coconut', 'kobbarikaya', 'kobbari', 'కొబ్బరికాయ', 'కొబ్బరి', 'coconut', 'nariyal'],
  ['దోసకాయ', 'cucumber', 'dosakaya', 'దోసకాయ', 'cucumber', 'kheera'],
  ['బీరకాయ', 'ridge gourd', 'beerakaya', 'బీరకాయ'],
  ['సొరకాయ', 'bottle gourd', 'sorakaya', 'సొరకాయ', 'lauki'],
  ['పాలకూర', 'spinach', 'palakura', 'పాలకూర', 'spinach'],
  ['గోంగూర', 'gongura', 'gongura', 'గోంగూర'],
  ['బీన్స్', 'beans', 'beans', 'బీన్స్'],
  ['ముల్లంగి', 'radish', 'mullangi', 'ముల్లంగి', 'radish', 'mooli'],

  // Grains, pulses and flours
  ['బాస్మతి బియ్యం', 'basmati rice', 'basmati', 'బాస్మతి'],
  ['సోనా మసూరి', 'sona masoori', 'sonamasoori', 'masoori', 'మసూరి'],
  ['మైదా', 'maida', 'maida', 'మైదా'],
  ['ఇడ్లీ రవ్వ', 'idli rava', 'idli', 'ఇడ్లీ', 'idlirava'],
  ['జొన్నలు', 'jowar', 'jonnalu', 'జొన్నలు', 'jowar'],
  ['రాగులు', 'ragi', 'ragulu', 'ragi', 'రాగులు', 'రాగి'],
  ['సజ్జలు', 'bajra', 'sajjalu', 'సజ్జలు', 'bajra'],
  ['శనగలు', 'chickpeas', 'senagalu', 'శనగలు', 'chana', 'chickpeas'],
  ['బొబ్బర్లు', 'cowpeas', 'bobbarlu', 'బొబ్బర్లు', 'lobia'],
  ['పల్లీలు', 'groundnuts', 'pallilu', 'palli', 'పల్లీలు', 'పల్లి', 'groundnut', 'groundnuts', 'peanuts'],

  // Spices and masalas
  ['జీలకర్ర', 'cumin', 'jeelakarra', 'జీలకర్ర', 'jeera', 'cumin'],
  ['ఆవాలు', 'mustard seeds', 'aavalu', 'avalu', 'ఆవాలు', 'mustard', 'rai'],
  ['మెంతులు', 'fenugreek', 'menthulu', 'మెంతులు', 'methi', 'fenugreek'],
  ['మిరియాలు', 'black pepper', 'miriyalu', 'మిరియాలు', 'pepper', 'kalimirch'],
  ['లవంగాలు', 'cloves', 'lavangalu', 'లవంగాలు', 'cloves', 'laung'],
  ['యాలకులు', 'cardamom', 'yalakulu', 'యాలకులు', 'elaichi', 'cardamom'],
  ['దాల్చిన చెక్క', 'cinnamon', 'dalchina', 'దాల్చిన', 'cinnamon'],
  ['ధనియాలు', 'coriander seeds', 'dhaniyalu', 'ధనియాలు', 'dhaniya'],
  ['గరం మసాలా', 'garam masala', 'masala', 'garammasala', 'మసాలా'],
  ['సాంబార్ పొడి', 'sambar powder', 'sambar', 'సాంబార్'],
  ['ఆవకాయ', 'pickle', 'avakaya', 'uragaya', 'ఆవకాయ', 'ఊరగాయ', 'pickle', 'achar'],
  ['అప్పడాలు', 'papad', 'appadalu', 'అప్పడాలు', 'papad', 'appalam'],
  ['వేరుశనగ నూనె', 'groundnut oil', 'groundnutoil', 'pallinune', 'వేరుశనగనూనె'],
  ['సన్‌ఫ్లవర్ నూనె', 'sunflower oil', 'sunflower', 'సన్‌ఫ్లవర్', 'సన్ఫ్లవర్'],
  ['తేనె', 'honey', 'tene', 'తేనె', 'honey', 'shahad'],

  // Bakery, snacks and drinks
  ['బన్', 'buns', 'bun', 'buns', 'బన్', 'బన్లు'],
  ['రస్క్', 'rusk', 'rusk', 'rusks', 'రస్క్'],
  ['కేక్', 'cake', 'cake', 'cakes', 'కేక్'],
  ['మిక్చర్', 'namkeen', 'mixture', 'namkeen', 'మిక్చర్'],
  ['సోడా', 'soda', 'soda', 'సోడా'],
  ['మజ్జిగ', 'buttermilk', 'majjiga', 'మజ్జిగ', 'buttermilk', 'chaas'],
  ['హార్లిక్స్', 'health drink', 'horlicks', 'boost', 'bournvita', 'హార్లిక్స్', 'బూస్ట్'],
  ['పాస్తా', 'pasta', 'pasta', 'పాస్తా'],
  ['కెచప్', 'ketchup', 'ketchup', 'sauce', 'కెచప్'],
  ['జామ్', 'jam', 'jam', 'kissan', 'జామ్'],

  // Household and personal care
  ['టూత్ బ్రష్', 'toothbrush', 'toothbrush', 'brush', 'బ్రష్'],
  ['హెయిర్ ఆయిల్', 'hair oil', 'hairoil', 'హెయిర్ఆయిల్'],
  ['డెటాల్', 'antiseptic', 'dettol', 'savlon', 'డెటాల్'],
  ['హార్పిక్', 'toilet cleaner', 'harpic', 'హార్పిక్'],
  ['డిష్‌వాష్', 'dishwash', 'vim', 'pril', 'dishwash', 'విమ్'],
  ['కొవ్వొత్తులు', 'candles', 'kovvothi', 'kovvothulu', 'కొవ్వొత్తి', 'కొవ్వొత్తులు', 'candle', 'candles'],
  ['దోమల కాయిల్', 'mosquito coil', 'coil', 'goodnight', 'allout', 'mortein', 'కాయిల్'],
  ['ప్యాడ్స్', 'sanitary pads', 'pads', 'whisper', 'stayfree', 'ప్యాడ్స్'],
  ['డైపర్లు', 'diapers', 'diaper', 'diapers', 'pampers', 'డైపర్'],
  ['బ్లేడ్లు', 'razor blades', 'blade', 'blades', 'razor', 'బ్లేడ్'],
  ['పెన్', 'pen', 'pen', 'pens', 'పెన్', 'పెన్నులు'],
  ['నోట్‌బుక్', 'notebook', 'notebook', 'book', 'పుస్తకం', 'pustakam', 'నోట్బుక్'],
  ['క్యారీ బ్యాగ్', 'carry bags', 'cover', 'covers', 'carrybag', 'కవర్', 'కవర్లు'],
  ['లైటర్', 'lighter', 'lighter', 'లైటర్'],
  ['బీడీలు', 'beedi', 'beedi', 'beedilu', 'బీడీ', 'బీడీలు'],
];
const ITEMS = new Map();
for (const [te, en, ...spellings] of ITEM_LIST) {
  for (const sp of spellings) ITEMS.set(norm(sp), { name: te, en });
}
/** Item a token refers to, allowing Telugu case endings ("బియ్యాన్ని", "nunelo"). */
function itemFor(token) {
  if (!token) return null;
  if (ITEMS.has(token.n)) return ITEMS.get(token.n);
  if (token.n.length >= 4) {
    for (const [key, item] of ITEMS) {
      if (key.length >= 4 && token.n.startsWith(key) && token.n.length - key.length <= 3) return item;
    }
  }
  return null;
}

// Show units the same way however they were said ("కిలోల", "kilolu", "kg" are all కిలో).
const UNIT_NAMES = [
  ['కిలో', ['kilo', 'kilolu', 'kilola', 'kg', 'kgs', 'kejee', 'కిలో', 'కిలోలు', 'కిలోల']],
  ['లీటర్', ['litre', 'liter', 'litru', 'litrlu', 'లీటర్', 'లీటరు', 'లీటర్లు']],
  ['ప్యాకెట్', ['packet', 'packetlu', 'paket', 'ప్యాకెట్', 'ప్యాకెట్లు']],
  ['డజను', ['dozen', 'dajanu', 'డజను']],
  ['సంచి', ['bag', 'sanchi', 'సంచి']],
  ['గ్రాములు', ['grams', 'gram', 'గ్రాములు']],
];
const UNIT_CANON = new Map();
for (const [te, list] of UNIT_NAMES) for (const u of list) UNIT_CANON.set(norm(u), te);
const UNIT_PREFIXES = [['kilo', 'కిలో'], ['kg', 'కిలో'], ['litr', 'లీటర్'], ['liter', 'లీటర్'], ['litar', 'లీటర్'], ['paket', 'ప్యాకెట్'], ['packet', 'ప్యాకెట్'], ['pyaket', 'ప్యాకెట్'], ['dajan', 'డజను'], ['dozen', 'డజను'], ['sanc', 'సంచి'], ['gram', 'గ్రాములు']];
/** Any form of a unit: "ప్యాకెట్ల", "packets", "kilola", "litres" all count. */
const isUnit = (tok) => Boolean(tok) && (QTY_UNITS.has(tok.n) || UNIT_PREFIXES.some(([p]) => tok.n.startsWith(p)));
const unitName = (tok) => UNIT_CANON.get(tok.n) || (UNIT_PREFIXES.find(([p]) => tok.n.startsWith(p)) || [])[1] || tok.raw;

// How the money came in: UPI apps or cash. Said as "UPI lo icchadu", "PhonePe chesadu", "cash icchadu".
const UPI_WORDS = words('upi', 'యూపీఐ', 'phonepe', 'phone pe', 'ఫోన్‌పే', 'ఫోన్పే', 'gpay', 'googlepay', 'జీపే', 'paytm', 'పేటీఎం', 'online', 'ఆన్‌లైన్', 'ఆన్లైన్', 'scan', 'స్కాన్', 'qr', 'bhim');
function paymentMethod(tokens) {
  return tokens.some((t) => UPI_WORDS.has(t.n) || t.n.startsWith('fonpe') || t.n.startsWith('phonep')) ? 'upi' : 'cash';
}

const CREDIT_WORDS = words('appu', 'అప్పు', 'udhaar', 'udhar', 'ఉద్దెర', 'uddera', 'credit', 'khata', 'ఖాతా', 'baaki', 'బాకీ');
const QUESTION_WORDS = words('entha', 'ఎంత', 'enti', 'how', 'kitna', 'cheppu', 'చెప్పు', 'evaru', 'ఎవరు', 'who', 'evari');
const TODAY_WORDS = words('ivvala', 'ఇవాళ', 'ఈరోజు', 'eeroju', 'today', 'aaj', 'ఇవ్వాళ');
const TOP_WORDS = words('ekkuva', 'ఎక్కువ', 'evaru', 'ఎవరు', 'who', 'top', 'most');
const RECEIVED_WORDS = words('vachindi', 'వచ్చింది', 'vachinayi', 'వచ్చాయి', 'vachaayi', 'received', 'jama', 'జమ', 'collection');
const SOLD_WORDS = words('ammanu', 'అమ్మాను', 'ammakam', 'అమ్మకం', 'sales', 'sold', 'bikri');
const YES_WORDS = words('sare', 'సరే', 'avunu', 'అవును', 'ok', 'okay', 'yes', 'haa', 'హా', 'save', 'cheyyi', 'correct', 'కరెక్ట్', 'హాఁ', 'ha', 'sari', 'saree');
const NO_WORDS = words('kaadu', 'కాదు', 'vaddu', 'వద్దు', 'no', 'cancel', 'tappu', 'తప్పు', 'wrong', 'nahi', 'kadu');
const NAME_STOP = words('garu', 'గారు', 'ki', 'ku', 'ne', 'ni', 'lo', 'ఒక', 'oka', 'mariyu', 'and', 'inka', 'కి', 'కు',
  'upi', 'cash', 'క్యాష్', 'phonepe', 'gpay', 'paytm', 'nundi', 'నుంచి', 'tho', 'ga', 'aa', 'ee', 'ఈ', 'ఆ',
  'repu', 'రేపు', 'ellundi', 'ఎల్లుండి', 'malli', 'మళ్ళీ', 'amount', 'naaku', 'naa', 'customer', 'కస్టమర్', 'kastamar', 'kottha', 'కొత్త', 'new', 'nagadu', 'నగదు', 'dabbu', 'డబ్బు', 'paisalu', 'పైసలు', 'money', 'mottam', 'మొత్తం', 'total', 'motham');

// Verb stems, matched on the start of the normalised token.
const TOOK_STEMS = ['tisuk', 'tisk', 'tesk', 'tiska', 'konadu', 'konaru', 'koni', 'konindi', 'ttook', 'took', 'bought', 'liya', 'tisindi'];
const PAID_STEMS = ['icadu', 'icindi', 'icaru', 'icindu', 'icanu', 'icesadu', 'icesaru', 'icesindi', 'katadu', 'katindi',
  'kataru', 'katesadu', 'celinc', 'paid', 'gave', 'diya', 'deke', 'jamacesadu'];
const WILL_PAY_STEMS = ['istadu', 'istaru', 'istundi', 'istadi', 'istanu', 'istamu', 'istanannadu', 'ivali', 'ivvali', 'dega', 'degi', 'willpay'];

const startsWithAny = (n, stems) => stems.some((s) => n.startsWith(s));
const has = (tokens, set) => tokens.some((t) => set.has(t.n));

/** Today's date as YYYY-MM-DD in Indian time, so "repu" means the shopkeeper's tomorrow. */
function istDate(base = new Date(), addDays = 0) {
  const ist = new Date(base.getTime() + 5.5 * 3600 * 1000);
  ist.setUTCDate(ist.getUTCDate() + addDays);
  return ist.toISOString().slice(0, 10);
}

/** Relative due dates: repu (tomorrow), ellundi (day after), vacche vaaram (next week), N rojulo. */
function findDueDate(tokens, now) {
  const ns = tokens.map((t) => t.n);
  // Browser speech often drops the final vowel: "రేప్" / "rep" still means repu (tomorrow).
  const TOMORROW = ['repu', 'రేపు', 'రేప్', 'repatiki', 'రేపటికి', 'tomorrow', 'kal'].map(norm);
  if (ns.some((n) => TOMORROW.includes(n) || n === 'rep')) {
    return { date: istDate(now, 1), label: 'repu' };
  }
  if (['ellundi', 'ఎల్లుండి', 'ఎల్లుండ్', 'parson'].map(norm).some((w) => ns.includes(w))) {
    return { date: istDate(now, 2), label: 'ellundi' };
  }
  const weekIdx = ns.findIndex((n) => n === norm('vaaram') || n === norm('వారం') || n === 'vek' || n === 'week');
  if (weekIdx >= 0) return { date: istDate(now, 7), label: 'vacche vaaram' };
  const monthIdx = ns.findIndex((n) => n === norm('nela') || n === norm('నెల') || n === 'month' || n.startsWith('nelakar'));
  if (monthIdx >= 0) return { date: istDate(now, 30), label: 'vacche nela' };
  const daysIdx = ns.findIndex((n) => n.startsWith('roj') || n === 'days' || n === 'din');
  if (daysIdx > 0) {
    const nums = findNumbers(tokens).filter((x) => x.end === daysIdx);
    if (nums.length) return { date: istDate(now, nums[0].value), label: `${nums[0].value} rojulu` };
  }
  return null;
}

/**
 * Split the sentence into the money amount and the items taken.
 * Handles "2 kilolu biyyam", "rendu sabbulu", "biyyam 120, nune 150" (per-item prices)
 * and a total said with rupees ("mottam 270 rupayalu").
 */
function findAmountAndItems(tokens) {
  const nums = findNumbers(tokens);
  const items = [];
  const usedNum = new Set();
  let amount = null;
  let amountSure = false;
  const numAt = new Map(nums.map((n) => [n.start, n]));
  const numEndingAt = (idx) => nums.find((n) => n.end === idx);

  // Items: "<qty> <unit> <item>", "<qty> <item>" or just "<item>", optionally followed by its price.
  for (let i = 0; i < tokens.length; i++) {
    const item = itemFor(tokens[i]);
    if (!item) continue;
    const entry = { name: item.name, en: item.en, qty: null, unit: '', price: null };
    const before = tokens[i - 1];
    if (before && isUnit(before)) {
      const q = numEndingAt(i - 1);
      if (q) { entry.qty = q.value; entry.unit = unitName(before); usedNum.add(q); }
    } else {
      // A number right before an item is how many ("32 gudlu", "rendu sabbulu").
      // (A number already taken as the previous item's price is skipped.)
      const q = numEndingAt(i);
      if (q && !usedNum.has(q)) { entry.qty = q.value; usedNum.add(q); }
    }
    // A number right after the item (and not a quantity of the next item) is its price.
    // "పనీర్ 10 ప్యాకెట్లు": a quantity and unit said after the item.
    const afterQty = numAt.get(i + 1);
    if (entry.qty === null && afterQty && !usedNum.has(afterQty) && isUnit(tokens[afterQty.end])) {
      entry.qty = afterQty.value;
      entry.unit = unitName(tokens[afterQty.end]);
      usedNum.add(afterQty);
    }
    // Not when rupees follow: "60 rupayalu" after the last item is the total.
    const after = numAt.get(i + 1);
    if (after && !usedNum.has(after)) {
      const next = tokens[after.end];
      const isQtyOfNext = next && (isUnit(next) || (itemFor(next) && after.value <= 12));
      const isTotal = next && CURRENCY.has(next.n);
      if (!isQtyOfNext && !isTotal) { entry.price = after.value; usedNum.add(after); }
    }
    if (items.some((x) => x.name === entry.name && x.qty === entry.qty)) continue;
    // Second word of a two-word item ("idli rava", "kandi pappu"): already counted in the first.
    const prevItem = itemFor(tokens[i - 1]);
    if (prevItem && entry.qty === null && prevItem.en !== item.en && prevItem.en.split(' ').includes(item.en.split(' ').pop())) continue;
    items.push(entry);
  }

  const loose = [];
  for (const num of nums) {
    if (usedNum.has(num)) continue;
    const next = tokens[num.end];
    const prev = tokens[num.start - 1];
    if ((next && CURRENCY.has(next.n)) || (prev && (prev.raw === '₹' || prev.n === 'rs'))) {
      amount = num.value;
      amountSure = true;
    } else if (next && isUnit(next)) {
      // Quantity of something not in our item list: keep it with the word after the unit.
      const itemTok = tokens[num.end + 1];
      const name = itemTok && !CURRENCY.has(itemTok.n) && !findNumbers([itemTok]).length ? itemTok.raw : '';
      items.push({ name, en: '', qty: num.value, unit: unitName(next), price: null });
    } else if (next && (next.n.startsWith('roj') || next.n === 'days')) {
      // "5 rojulo" is a due date, not money.
    } else {
      loose.push(num.value);
    }
  }
  const priced = items.filter((x) => x.price !== null);
  if (amount === null && priced.length && priced.length === items.length) {
    amount = priced.reduce((s, x) => s + x.price, 0);
    amountSure = true;
  }
  if (amount === null && loose.length) amount = loose[loose.length - 1];
  return { amount, amountSure, items };
}

/**
 * Remove Telugu case endings from a spoken name: "రమేష్‌కి" -> "రమేష్", "Rameshki" -> "Ramesh".
 * "-ని"/"-ni" is left alone: too many names end that way (Phani, Rani, Mani, సోని).
 */
function cleanName(raw) {
  let name = raw.replace(/‌/g, '');
  name = name.replace(/(గారికి|గారు|గారి|కి|కు|తో)$/u, (m) => (Array.from(name).length - m.length >= 2 ? '' : m));
  name = name.replace(/(garu|gaariki|ki|ku|tho)$/i, (m) => (name.length - m.length >= 3 ? '' : m));
  return name;
}

/** Customers whose name matches any word (or pair of words) in the sentence. */
function matchCustomers(tokens, customers) {
  const matches = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const one = nameKey(cleanName(tokens[i].raw));
    // Only a name-like word can be a surname ("Ramesh Kumar"), never "2", "kilo" or "biyyam".
    const nxt = tokens[i + 1];
    const nameLike = nxt && !/^\d/.test(nxt.n) && !isUnit(nxt) && !itemFor(nxt) && !NAME_STOP.has(nxt.n)
      && !CURRENCY.has(nxt.n) && !CREDIT_WORDS.has(nxt.n) && !startsWithAny(nxt.n, [...TOOK_STEMS, ...PAID_STEMS, ...WILL_PAY_STEMS]);
    const second = nameLike ? nameKey(cleanName(nxt.raw)) : '';
    const two = second ? `${one} ${second}` : null; // "garu" etc. reduce to nothing
    if (!one || one.length < 2) continue;
    for (const c of customers) {
      const key = c.key || nameKey(c.name);
      const firstName = key.split(' ')[0];
      // exact: the spoken name reduces to the same key ("Rameshu garu", "రమేష్", "Ramesh").
      // Otherwise it is only close ("Rajesh" vs Ramesh) and we must ask, not assume.
      if (two && similarNames(two, key)) matches.set(c.id, { customer: c, score: 3, index: i, exact: two === key });
      else if (similarNames(one, key)) matches.set(c.id, { customer: c, score: 2, index: i, exact: one === key });
      else if (similarNames(one, firstName) && !matches.has(c.id)) matches.set(c.id, { customer: c, score: 1, index: i, exact: one === firstName });
    }
  }
  const list = [...matches.values()].sort((a, b) => b.score - a.score);
  if (list.length > 1 && list[0].score > list[1].score) return [list[0]];
  return list;
}

/** First word that looks like a person's name, for customers we have not seen before. */
function guessNewName(tokens, usedIdx) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (usedIdx.has(i) || NAME_STOP.has(t.n) || CURRENCY.has(t.n) || isUnit(t) || itemFor(t)) continue;
    // A word right after "10 packets" / "5" is the thing bought ("10 packets paneer"), not a person.
    const prev = tokens[i - 1];
    if (prev && (isUnit(prev) || /^\d/.test(prev.n))) continue;
    if (CREDIT_WORDS.has(t.n) || QUESTION_WORDS.has(t.n) || TODAY_WORDS.has(t.n)) continue;
    if (startsWithAny(t.n, [...TOOK_STEMS, ...PAID_STEMS, ...WILL_PAY_STEMS])) continue;
    if (/^\d/.test(t.n) || t.n.length < 2) continue;
    return cleanName(t.raw);
  }
  return null;
}

function detectQuery(tokens, customerMatch) {
  const isQuestion = has(tokens, QUESTION_WORDS) || tokens.some((t) => t.n.endsWith('enta'));
  const today = has(tokens, TODAY_WORDS);
  if (has(tokens, TOP_WORDS) && (has(tokens, CREDIT_WORDS) || tokens.some((t) => t.n === 'ekuva')) && !customerMatch) {
    return { type: 'top_debtors' };
  }
  if (today && (isQuestion || has(tokens, RECEIVED_WORDS) || has(tokens, SOLD_WORDS))) {
    if (has(tokens, RECEIVED_WORDS)) return { type: 'today_received' };
    if (has(tokens, CREDIT_WORDS) || tokens.some((t) => startsWithAny(t.n, ['icanu', 'icam']))) return { type: 'today_credit' };
    return { type: 'today_summary' };
  }
  if (isQuestion && customerMatch) return { type: 'customer_balance' };
  return null;
}


// ---------- Stock (new goods arriving) and walk-in cash sales ----------

const BUY_STEMS = ['konanu', 'konam', 'konamu', 'konindi', 'tecanu', 'tecam', 'tepincanu', 'konugolu', 'kanugolu', 'cost', 'kost', 'kharid', 'konadara', 'konna', 'purchase'];
const SELL_STEMS = ['amutanu', 'amutam', 'amedi', 'amali', 'ame', 'amakam', 'sell', 'selling', 'mrp', 'amudara', 'bec'];
const SOLD_STEMS = ['amanu', 'amesanu', 'amesam', 'amamu', 'amindi', 'sold', 'beca', 'becha'];
const STOCK_WORDS = words('stock', 'stok', 'స్టాక్', 'సరుకు', 'saruku', 'sarukulu', 'సరుకులు', 'inventory', 'maal');
const ARRIVED_WORDS = words('vachindi', 'వచ్చింది', 'vachayi', 'వచ్చాయి', 'vachinayi', 'arrived', 'vacchindi', 'దిగింది', 'digindi');
const OUT_WORDS = words('ayipoyindi', 'అయిపోయింది', 'ayipoyayi', 'అయిపోయాయి', 'ayipoyinavi', 'అయిపోయినవి', 'ledu', 'లేదు', 'levu', 'లేవు', 'khatam', 'finished');
const TOP_SELL_WORDS = words('ammudupoyevi', 'అమ్ముడుపోయేవి', 'ammudavutunnavi', 'అమ్ముడవుతున్నవి', 'fast', 'selling', 'ammakaalu', 'అమ్మకాలు', 'bikri', 'top');
const EXPIRY_WORDS = words('expiry', 'expire', 'expires', 'exp', 'ఎక్స్పైరీ', 'ఎక్స్‌పైరీ', 'expairi', 'gaduvu', 'గడువు', 'bestbefore', 'validity');
const TOTAL_WORDS = words('mottam', 'మొత్తం', 'total', 'motham', 'kul');

const MONTHS = [
  ['january', 'jan', 'janavari', 'జనవరి'], ['february', 'feb', 'phibravari', 'ఫిబ్రవరి'], ['march', 'mar', 'marchi', 'మార్చి'],
  ['april', 'apr', 'epril', 'ఏప్రిల్'], ['may', 'me', 'మే'], ['june', 'jun', 'జూన్'], ['july', 'jul', 'జూలై', 'జులై'],
  ['august', 'aug', 'agastu', 'ఆగస్టు', 'ఆగస్ట్'], ['september', 'sep', 'sept', 'సెప్టెంబర్', 'సెప్టెంబరు'],
  ['october', 'oct', 'అక్టోబర్', 'అక్టోబరు'], ['november', 'nov', 'నవంబర్', 'నవంబరు'], ['december', 'dec', 'డిసెంబర్', 'డిసెంబరు'],
].map((names) => new Set(names.map(norm)));
const monthOf = (t) => (t ? MONTHS.findIndex((set) => set.has(t.n)) : -1);

const endOfMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);

/**
 * Expiry date said after "expiry"/"గడువు": "March 2027", "15 March", "6 nelalu" (6 months),
 * "10 rojulu", or written as 15/03/2027. Returns { date, used:Set(token index) } or null.
 */
function findExpiry(tokens, text, now) {
  const at = tokens.findIndex((t) => EXPIRY_WORDS.has(t.n) || t.n.startsWith('expir'));
  if (at < 0) return null;
  const used = new Set([at]);
  const written = String(text).match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (written) {
    const year = written[3].length === 2 ? 2000 + Number(written[3]) : Number(written[3]);
    const date = new Date(Date.UTC(year, Number(written[2]) - 1, Number(written[1]))).toISOString().slice(0, 10);
    tokens.forEach((t, i) => { if (/^\d/.test(t.n) && i > at && i <= at + 4) used.add(i); });
    return { date, used };
  }
  const window = tokens.slice(at + 1, at + 6);
  const today = new Date(now.getTime() + 5.5 * 3600 * 1000);
  for (let k = 0; k < window.length; k++) {
    const i = at + 1 + k;
    const m = monthOf(window[k]);
    if (m >= 0) {
      used.add(i);
      const before = tokens[i - 1];
      const after = tokens[i + 1];
      const day = before && /^\d{1,2}$/.test(before.n) && i - 1 > at ? Number(before.n) : null;
      if (day) used.add(i - 1);
      let year = after && /^\d{4}$/.test(after.n) ? Number(after.n) : null;
      if (year) used.add(i + 1);
      if (!year) year = m < today.getUTCMonth() ? today.getUTCFullYear() + 1 : today.getUTCFullYear();
      const date = day ? new Date(Date.UTC(year, m, day)).toISOString().slice(0, 10) : endOfMonth(year, m);
      return { date, used };
    }
  }
  const nums = findNumbers(tokens).filter((n) => n.start > at && n.start <= at + 3);
  for (const n of nums) {
    const unit = tokens[n.end];
    if (!unit) continue;
    for (let i = n.start; i <= n.end; i++) used.add(i);
    if (unit.n.startsWith('nela') || unit.n.startsWith('month')) {
      const d = new Date(today); d.setUTCMonth(d.getUTCMonth() + n.value);
      return { date: d.toISOString().slice(0, 10), used };
    }
    if (unit.n.startsWith('roj') || unit.n.startsWith('day')) {
      return { date: istDate(now, n.value), used };
    }
    if (unit.n.startsWith('sam') || unit.n.startsWith('year')) {
      const d = new Date(today); d.setUTCFullYear(d.getUTCFullYear() + n.value);
      return { date: d.toISOString().slice(0, 10), used };
    }
  }
  return { date: null, used };
}

/** Index of the nearest token (within 3 words either side) that starts with one of the stems. */
function nearest(tokens, num, stems) {
  let best = Infinity;
  for (let i = Math.max(0, num.start - 3); i < Math.min(tokens.length, num.end + 3); i++) {
    if (i >= num.start && i < num.end) continue;
    if (stems.some((s) => tokens[i].n.startsWith(s))) best = Math.min(best, i < num.start ? num.start - i : i - num.end + 1);
  }
  return best;
}

function isStockIn(tokens) {
  const ns = tokens.map((t) => t.n);
  // "పనీర్ 10 ప్యాకెట్లు వచ్చాయి": goods (not money) arrived.
  const goodsArrived = has(tokens, ARRIVED_WORDS) && tokens.some((t) => itemFor(t)) && findNumbers(tokens).length > 0 && !has(tokens, CURRENCY);
  if (goodsArrived) return true;
  if (ns.some((n) => ['konanu', 'konam', 'konamu', 'tecanu', 'tecam', 'tepincanu', 'konugolu'].some((s) => n.startsWith(s)))) return true;
  if (has(tokens, STOCK_WORDS) && (has(tokens, ARRIVED_WORDS) || ns.includes('add') || ns.includes('in'))) return true;
  return false;
}

/** "50 kilolu biyyam konnanu, kilo 40 ki, 48 ki ammutanu, expiry March 2027" */
function parseStockIn(tokens, text, now) {
  const expiry = findExpiry(tokens, text, now);
  const used = expiry ? expiry.used : new Set();
  const free = tokens.map((t, i) => (used.has(i) ? { raw: '', n: '' } : t));
  const { items } = findAmountAndItems(free);
  const stocked = items.filter((i) => i.name);
  const qtyStarts = new Set();
  findNumbers(free).forEach((n) => {
    const next = free[n.end];
    if (next && (isUnit(next) || (itemFor(next) && n.value <= 500))) qtyStarts.add(n.start);
  });
  // Quantity said before an item ("50 biyyam bags") or before a unit belongs to the item.
  for (const item of stocked) {
    if (item.qty === null) {
      const q = findNumbers(free).find((n) => qtyStarts.has(n.start));
      if (q) item.qty = q.value;
    }
  }
  let cost = null; let sell = null; let costIsTotal = false;
  const prices = findNumbers(free).filter((n) => !qtyStarts.has(n.start) && !stocked.some((it) => it.qty === n.value && free[n.end] && (isUnit(free[n.end]) || itemFor(free[n.end]))));
  const unassigned = [];
  for (const n of prices) {
    const b = nearest(free, n, BUY_STEMS);
    const s = nearest(free, n, SELL_STEMS);
    const totalBefore = free[n.start - 1] && TOTAL_WORDS.has(free[n.start - 1].n);
    if (b < s && cost === null) { cost = n.value; costIsTotal = totalBefore; } else if (s < b && sell === null) sell = n.value;
    else unassigned.push(n.value);
  }
  for (const v of unassigned) { if (cost === null) cost = v; else if (sell === null) sell = v; }
  const first = stocked[0] || null;
  const qty = first ? first.qty : null;
  if (cost !== null && qty && (costIsTotal || (sell && cost > sell * 3))) cost = Math.round((cost / qty) * 100) / 100;
  return {
    items: stocked.map((it, idx) => ({
      name: it.name, en: it.en || '', qty: it.qty, unit: it.unit || '',
      cost: idx === 0 ? cost : null, sell: idx === 0 ? sell : null, expiry: idx === 0 && expiry ? expiry.date : null,
    })),
  };
}

/** Questions about stock: "biyyam stock entha undi", "emi ayipoyayi", "ekkuva ammudupoyevi". */
function detectStockQuery(tokens) {
  const isQuestion = has(tokens, QUESTION_WORDS) || tokens.some((t) => ['emi', 'em', 'evi', 'yemi', 'what', 'which', 'enni'].includes(t.n));
  const stocky = has(tokens, STOCK_WORDS);
  if (has(tokens, TOP_SELL_WORDS) && (isQuestion || tokens.some((t) => t.n === 'ekuva'))) return { type: 'top_items' };
  if (has(tokens, OUT_WORDS) && (stocky || isQuestion) && !tokens.some((t) => itemFor(t))) return { type: 'stock_out' };
  const item = tokens.map(itemFor).find(Boolean);
  if (item && (stocky || has(tokens, OUT_WORDS)) && (isQuestion || tokens.some((t) => ['undi', 'unayi', 'unadi'].includes(t.n)))) return { type: 'stock_item', item };
  return null;
}

/**
 * Understand one sentence.
 * @param {string} text what the shopkeeper said
 * @param {{customers?: Array, now?: Date, pending?: object}} ctx
 */
function parse(text, ctx = {}) {
  const customers = ctx.customers || [];
  const now = ctx.now || new Date();
  const tokens = tokenize(text);
  const result = {
    transcript: String(text || '').trim(),
    intent: 'unknown',
    customer: null,
    customerOptions: [],
    newCustomerName: null,
    amount: null,
    items: [],
    dueDate: null,
    dueLabel: null,
    query: null,
    confidence: 0,
    missing: [],
    source: 'rules',
  };
  if (!tokens.length) { result.missing.push('speech'); return result; }

  // Short yes/no answers to "Sare na?"
  if (tokens.length <= 3) {
    if (tokens.some((t) => NO_WORDS.has(t.n))) { result.intent = 'confirm_no'; result.confidence = 0.95; return result; }
    if (tokens.every((t) => YES_WORDS.has(t.n) || NAME_STOP.has(t.n))) { result.intent = 'confirm_yes'; result.confidence = 0.95; return result; }
  }

  const stockQuery = detectStockQuery(tokens);
  if (stockQuery) {
    Object.assign(result, { intent: 'query', query: stockQuery.type, stockItem: stockQuery.item || null, confidence: 0.9 });
    return result;
  }
  // From the Stock screen, every sentence is new stock unless it is a question or yes/no.
  if (isStockIn(tokens) || ctx.forceStock) {
    const stock = parseStockIn(tokens, text, now);
    Object.assign(result, { intent: 'stock_in', stock: stock.items, confidence: 0.85 });
    if (!stock.items.length) result.missing.push('item');
    else if (stock.items.some((i) => !i.qty)) result.missing.push('qty');
    return result;
  }

  const matches = matchCustomers(tokens, customers);
  const usedIdx = new Set(matches.map((m) => m.index));
  if (matches.length === 1) result.customer = matches[0].customer;
  else if (matches.length > 1) result.customerOptions = matches.map((m) => m.customer);

  const query = detectQuery(tokens, result.customer || result.customerOptions[0]);
  if (query) {
    result.intent = 'query';
    result.query = query.type;
    if (query.type === 'customer_balance' && !result.customer && !result.customerOptions.length) result.missing.push('customer');
    result.confidence = 0.9;
    return result;
  }

  // A close-but-not-exact name might be a new person: ask instead of guessing.
  if (matches.length === 1 && !matches[0].exact) {
    result.customer = null;
    result.customerOptions = [matches[0].customer];
    result.possibleNewName = cleanName(tokens[matches[0].index].raw);
  }

  const ns = tokens.map((t) => t.n);
  const took = ns.some((n) => startsWithAny(n, TOOK_STEMS));
  const paid = ns.some((n) => startsWithAny(n, PAID_STEMS)) || has(tokens, RECEIVED_WORDS);
  const willPay = ns.some((n) => startsWithAny(n, WILL_PAY_STEMS));
  const creditWord = has(tokens, CREDIT_WORDS);
  const { amount, amountSure, items } = findAmountAndItems(tokens);
  const due = findDueDate(tokens, now);

  if (paid && !took && !willPay) result.intent = 'payment';
  else if (paid && took && !willPay && !creditWord) result.intent = 'cash_sale';
  else if (took || willPay || creditWord) {
    result.intent = 'credit';
    // "konnadu"/"teeskunnadu" alone doesn't say whether they paid: ask, don't assume appu.
    if (!willPay && !creditWord) result.askPayType = true;
  }
  else if (amount !== null && (result.customer || result.customerOptions.length)) result.intent = 'credit';

  // "rendu kilolu biyyam ammanu, 80 rupayalu": a cash sale to a walk-in customer, no name needed.
  const soldNow = ns.some((n) => startsWithAny(n, SOLD_STEMS));
  if (soldNow && !result.customer && !result.customerOptions.length && !creditWord && !willPay) {
    result.intent = 'cash_sale';
    result.walkIn = true;
  } else if (!result.customer && !result.customerOptions.length) {
    result.newCustomerName = guessNewName(tokens, usedIdx);
    // Items paid for on the spot with no name ("5 bread packets, nagadu icchadu") is a walk-in cash sale.
    const paidForItems = result.intent === 'cash_sale' || (result.intent === 'payment' && items.some((i) => i.name));
    if (!result.newCustomerName && paidForItems) {
      result.intent = 'cash_sale';
      result.walkIn = true;
    }
  }
  result.amount = amount;
  result.items = items;
  if (result.intent === 'payment' || result.intent === 'cash_sale') result.method = paymentMethod(tokens);
  if (due && result.intent === 'credit') { result.dueDate = due.date; result.dueLabel = due.label; }

  if (result.intent === 'unknown') result.missing.push('intent');
  if (result.amount === null) result.missing.push('amount');
  if (result.askPayType && !result.walkIn) result.missing.push('paytype');
  if (!result.walkIn && !result.customer && !result.customerOptions.length && !result.newCustomerName) result.missing.push('customer');

  // Confidence: how much of the sentence we could pin down for certain.
  let c = 0.3;
  if (result.intent !== 'unknown') c += (took || paid || willPay || creditWord) ? 0.2 : 0.1;
  if (result.customer || result.walkIn) c += 0.25; else if (result.newCustomerName) c += 0.1;
  if (amountSure) c += 0.25; else if (amount !== null) c += 0.1;
  result.confidence = Math.min(1, Number(c.toFixed(2)));
  return result;
}

/**
 * Apply a short follow-up to an entry waiting for confirmation:
 * "150 rupayalu" or "amount 150" changes the amount, a name changes the customer.
 */
/**
 * Add what was said after a pause to the stock entry being confirmed:
 * "95 కి అమ్ముతాను", "expiry డిసెంబర్", "కొన్న ధర 80". Returns the updated entry, or null.
 */
function addToStockEntry(pending, text, ctx) {
  const tokens = tokenize(text);
  const now = ctx.now || new Date();
  // A new item with a quantity is a new stock sentence, not an addition.
  if (tokens.some((t) => itemFor(t)) && findNumbers(tokens).length) return null;
  const first = { ...pending.stock[0] };
  let changed = false;
  const expiry = findExpiry(tokens, text, now);
  if (expiry && expiry.date) { first.expiry = expiry.date; changed = true; }
  const used = expiry ? expiry.used : new Set();
  const nums = findNumbers(tokens).filter((n) => ![...Array(n.end - n.start).keys()].some((k) => used.has(n.start + k)));
  const loose = [];
  for (const n of nums) {
    const b = nearest(tokens, n, BUY_STEMS);
    const sl = nearest(tokens, n, SELL_STEMS);
    if (b < sl) { first.cost = n.value; changed = true; } else if (sl < b) { first.sell = n.value; changed = true; } else loose.push(n.value);
  }
  // A bare number: fill whichever price is still missing (buying price first).
  for (const v of loose) {
    if (first.cost === null || first.cost === undefined) first.cost = v;
    else if (first.sell === null || first.sell === undefined) first.sell = v;
    else continue;
    changed = true;
  }
  if (!changed) return null;
  return { ...pending, stock: [first, ...pending.stock.slice(1)], missing: [] };
}

function applyCorrection(pending, text, ctx = {}) {
  if (pending.intent === 'stock_in' && Array.isArray(pending.stock) && pending.stock.length) {
    const yesNo = parse(text, ctx);
    if (yesNo.intent === 'confirm_yes' || yesNo.intent === 'confirm_no') return { kind: yesNo.intent };
    const added = addToStockEntry(pending, text, ctx);
    if (added) return { kind: 'corrected', result: added };
  }
  const fresh = parse(text, ctx);
  const tokens = tokenize(text);
  const saysNew = tokens.some((t) => ['kotha', 'kota', 'new'].includes(t.n) || t.raw === 'కొత్త');
  // "కొత్త Rajesh" / "new customer": this is a new person, not the similar-sounding one.
  if (saysNew) {
    const isNewWord = (t) => ['kotha', 'kota', 'new'].includes(t.n) || t.raw === 'కొత్త';
    const name = guessNewName(tokens.filter((t) => !isNewWord(t)), new Set()) || pending.possibleNewName;
    if (name) {
      return { kind: 'corrected', result: { ...pending, customer: null, customerOptions: [], possibleNewName: null, newCustomerName: name, missing: pending.amount === null ? ['amount'] : [] } };
    }
  }
  if (fresh.intent === 'confirm_yes' || fresh.intent === 'confirm_no') return { kind: fresh.intent };
  const updated = { ...pending };
  let changed = false;
  // Answer to "appu, or did they pay?": appu -> credit; cash/UPI -> a paid sale.
  if (pending.askPayType) {
    if (fresh.intent === 'credit' && !fresh.askPayType) {
      Object.assign(updated, { intent: 'credit', askPayType: false });
      changed = true;
    } else if (fresh.intent === 'payment' || fresh.intent === 'cash_sale' || tokens.some((t) => t.raw === 'నగదు' || t.n === 'nagadu' || t.n === 'cash')) {
      Object.assign(updated, { intent: 'cash_sale', askPayType: false, method: fresh.method || 'cash', dueDate: null, dueLabel: null });
      changed = true;
    }
  }
  // Repeating the new name ("Rajesh") after we asked "Ramesh or new Rajesh?" means the new one.
  if (pending.possibleNewName && fresh.possibleNewName && nameKey(fresh.possibleNewName) === nameKey(pending.possibleNewName)) {
    Object.assign(updated, { customer: null, customerOptions: [], possibleNewName: null, newCustomerName: pending.possibleNewName });
    changed = true;
  } else if (!fresh.customer && !fresh.customerOptions.length && fresh.newCustomerName && fresh.amount === null) {
    // Just a name that isn't in the list: switch to that new customer.
    Object.assign(updated, { customer: null, customerOptions: [], possibleNewName: null, newCustomerName: fresh.newCustomerName });
    changed = true;
  }
  if (fresh.amount !== null) { updated.amount = fresh.amount; changed = true; }
  if (fresh.customer) { Object.assign(updated, { customer: fresh.customer, newCustomerName: null, customerOptions: [], possibleNewName: null }); changed = true; }
  else if (fresh.customerOptions.length && !changed) { updated.customerOptions = fresh.customerOptions; updated.possibleNewName = fresh.possibleNewName || null; changed = true; }
  const intentKnownNow = !['unknown', 'query'].includes(fresh.intent);
  if (intentKnownNow && fresh.intent !== pending.intent && (fresh.amount !== null || fresh.customer || pending.intent === 'unknown')) {
    updated.intent = fresh.intent;
    changed = true;
  }
  if (!changed) return { kind: 'new', result: fresh };
  if (changed && updated.askPayType === false) {
    // the pay-type question is answered: don't let the generic rules below undo it
  } else if (updated.askPayType && fresh.amount !== null && fresh.intent !== 'unknown') {
    updated.askPayType = Boolean(fresh.askPayType);
  }
  updated.missing = [];
  if (updated.intent === 'unknown') updated.missing.push('intent');
  if (updated.askPayType) updated.missing.push('paytype');
  if (updated.amount === null) updated.missing.push('amount');
  if (!updated.customer && !updated.newCustomerName && !(updated.customerOptions || []).length) updated.missing.push('customer');
  return { kind: 'corrected', result: updated };
}

module.exports = { parse, applyCorrection, istDate, cleanName, matchCustomers, itemFor, findExpiry };
