// Contact filter, shared by the hub and the client (spec 3.7).
//
// Pure ESM: no window or document. The hub imports this file through
// src/hub/features/contact.js (wrangler bundles it); the client imports it in
// features/contact-ui.js.
//
//   normalize(text)        shared normalization of both tiers
//   findHard(text, off?)   hard tier, enforced by the hub: null | { r, i, len }
//   findSoft(text)         soft tier, client only: null | { r, i, len }
//   UNLOCK_EACH            messages each side must have relayed before unlock
//
// `r` is 'link' | 'email' | 'phone' | 'handle'. `i` and `len` locate the match
// in normalize(text) (not in the raw text: NFKC and the obfuscation rewrites
// change offsets), so a hint shows normalize(text).slice(i, i + len).
//
// Rules for every pattern here: bounded quantifiers only, and left context
// checked with lookbehinds, so no input can make a pattern backtrack without
// bound. The phone rule is a linear scanner, not a regex.

export const UNLOCK_EACH = 10;

// Same cap as the hub's MAX_TEXT_LENGTH; applied before anything else.
const MAX_TEXT = 1000;

// Rule names that `off` may switch off; also the order of the counters
// (hub.count('block', country, RULES.indexOf(r)), spec 3.16).
export const RULES = ['link', 'email', 'phone', 'handle'];

// ---------------------------------------------------------------- normalize

// First code point of each digit block mapped to ASCII: Arabic-Indic,
// Extended Arabic-Indic, Devanagari, Bengali, Thai. Full-width digits are
// handled by NFKC.
const DIGIT_BLOCKS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0e50];
const OTHER_DIGITS = /[٠-٩۰-۹०-९০-৯๐-๙]/g;
// Format characters (zero-width joiners, bidi marks...), variation selectors
// and the combining keycap.
const INVISIBLE = /[\p{Cf}︀-️⃣]/gu;
// Every ASCII top-level domain of the IANA root zone (tlds-alpha-by-domain.txt,
// version 2026121400), punycode forms included. A domain with one of these
// endings followed by "/" and a path is always a link (hard tier).
const ALL_TLDS = new Set(
  (
  'aaa aarp abb abbott abbvie abc able abogado abudhabi ac academy accenture accountant accountants ' +
  'aco actor ad ads adult ae aeg aero aetna af afl africa ag agakhan agency ai aig airbus airforce ' +
  'airtel akdn al alibaba alipay allfinanz allstate ally alsace alstom am amazon americanexpress ' +
  'americanfamily amex amfam amica amsterdam analytics android anquan anz ao aol apartments app ' +
  'apple aq aquarelle ar arab aramco archi army arpa art arte as asda asia associates at athleta ' +
  'attorney au auction audi audible audio auspost author auto autos aw aws ax axa az azure ba baby ' +
  'baidu banamex band bank bar barcelona barclaycard barclays barefoot bargains baseball basketball ' +
  'bauhaus bayern bb bbc bbt bbva bcg bcn bd be beats beauty beer berlin best bestbuy bet bf bg bh ' +
  'bharti bi bible bid bike bing bingo bio biz bj black blackfriday blockbuster blog bloomberg blue ' +
  'bm bms bmw bn bnpparibas bo boats boehringer bofa bom bond boo book booking bosch bostik boston ' +
  'bot boutique box br bradesco bridgestone broadway broker brother brussels bs bt build builders ' +
  'business buy buzz bv bw by bz bzh ca cab cafe cal call calvinklein cam camera camp canon ' +
  'capetown capital capitalone car caravan cards care career careers cars casa case cash casino cat ' +
  'catering catholic cba cbn cbre cc cd center ceo cern cf cfa cfd cg ch chanel channel charity ' +
  'chase chat cheap chintai christmas chrome church ci cipriani circle cisco citadel citi citic ' +
  'city ck cl claims cleaning click clinic clinique clothing cloud club clubmed cm cn co coach ' +
  'codes coffee college cologne com commbank community company compare computer comsec condos ' +
  'construction consulting contact contractors cooking cool coop corsica country coupon coupons ' +
  'courses cpa cr credit creditcard creditunion cricket crown crs cruise cruises cu cuisinella cv ' +
  'cw cx cy cymru cyou cz dad dance data date dating datsun day dclk dds de deal dealer deals ' +
  'degree delivery dell deloitte delta democrat dental dentist desi design dev dhl diamonds diet ' +
  'digital direct directory discount discover dish diy dj dk dm dnp do docs doctor dog domains dot ' +
  'download drive dtv dubai dupont durban dvag dvr dz earth eat ec eco edeka edu education ee eg ' +
  'email emerck energy engineer engineering enterprises epson equipment er ericsson erni es esq ' +
  'estate et eu eurovision eus events exchange expert exposed express extraspace fage fail ' +
  'fairwinds faith family fan fans farm farmers fashion fast fedex feedback ferrari ferrero fi ' +
  'fidelity fido film final finance financial fire firestone firmdale fish fishing fit fitness fj ' +
  'fk flickr flights flir florist flowers fly fm fo foo food football ford forex forsale forum ' +
  'foundation fox fr free fresenius frl frogans frontier ftr fujitsu fun fund furniture futbol fyi ' +
  'ga gal gallery gallo gallup game games gap garden gay gb gbiz gd gdn ge gea gent genting george ' +
  'gf gg ggee gh gi gift gifts gives giving gl glass gle global globo gm gmail gmbh gmo gmx gn ' +
  'godaddy gold goldpoint golf goodyear goog google gop got gov gp gq gr grainger graphics gratis ' +
  'green gripe grocery group gs gt gu gucci guge guide guitars guru gw gy hair hamburg hangout haus ' +
  'hbo hdfc hdfcbank health healthcare help here hermes hiphop hisamitsu hitachi hiv hk hkt hm hn ' +
  'hockey holdings holiday homedepot homegoods homes homesense honda horse hospital host hosting ' +
  'hot hotels hotmail house how hr hsbc ht hu hughes hyatt hyundai ibm icbc ice icu id ie ieee ifm ' +
  'ikano il im imamat imdb immo immobilien in inc industries infiniti info ing ink institute ' +
  'insurance insure int international intuit investments io ipiranga iq ir irish is ismaili ist ' +
  'istanbul it itau itv jaguar java jcb je jeep jetzt jewelry jio jll jm jmp jnj jo jobs joburg jot ' +
  'joy jp jpmorgan jprs juegos kaufen kddi ke kerryhotels kerryproperties kfh kg kh ki kia kids kim ' +
  'kindle kitchen kiwi km kn koeln komatsu kosher kp kpmg kpn kr krd kred kuokgroup kw ky kyoto kz ' +
  'la lacaixa lamborghini lamer land landrover lanxess lasalle lat latino latrobe law lawyer lb lc ' +
  'lds lease leclerc lefrak legal lego lexus lgbt li lidl life lifeinsurance lifestyle lighting ' +
  'like lilly limited limo lincoln link live living lk llc llp loan loans locker locus lol london ' +
  'lotte lotto love lpl lplfinancial lr ls lt ltd ltda lu lundbeck luxe luxury lv ly ma madrid maif ' +
  'maison makeup man management mango map market marketing markets marriott marshalls mattel mba mc ' +
  'mckinsey md me med media meet melbourne meme memorial men menu merck merckmsd mg mh miami ' +
  'microsoft mil mini mint mit mitsubishi mk ml mlb mls mm mma mn mo mobi mobile moda moe moi mom ' +
  'monash money monster mormon mortgage moscow moto motorcycles mov movie mp mq mr ms msd mt mtn ' +
  'mtr mu museum music mv mw mx my mz na nab nagoya name navy nba nc ne nec net netbank netflix ' +
  'network neustar new news next nextdirect nexus nf nfl ng ngo nhk ni nico nike nikon ninja nissan ' +
  'nissay nl no nokia norton now nowruz nowtv np nr nra nrw ntt nu nyc nz obi observer office ' +
  'okinawa olayan olayangroup ollo om omega one ong onl online ooo open oracle orange org organic ' +
  'origins osaka otsuka ott ovh pa page panasonic paris pars partners parts party pay pccw pe pet ' +
  'pf pfizer pg ph pharmacy phd philips phone photo photography photos physio pics pictet pictures ' +
  'pid pin ping pink pioneer pizza pk pl place play playstation plumbing plus pm pn pnc pohl poker ' +
  'politie porn post pr praxi press prime pro prod productions prof progressive promo properties ' +
  'property protection pru prudential ps pt pub pw pwc py qa qpon quebec quest racing radio re read ' +
  'realestate realtor realty recipes red redumbrella rehab reise reisen reit reliance ren rent ' +
  'rentals repair report republican rest restaurant review reviews rexroth rich richardli ricoh ril ' +
  'rio rip ro rocks rodeo rogers room rs rsvp ru rugby ruhr run rw rwe ryukyu sa saarland safe ' +
  'safety sakura sale salon samsclub samsung sandvik sandvikcoromant sanofi sap sarl sas save saxo ' +
  'sb sbi sbs sc scb schaeffler schmidt scholarships school schule schwarz science scot sd se ' +
  'search seat secure security seek select sener services seven sew sex sexy sfr sg sh shangrila ' +
  'sharp shell shia shiksha shoes shop shopping shouji show si silk sina singles site sj sk ski ' +
  'skin sky skype sl sling sm smart smile sn sncf so soccer social softbank software sohu solar ' +
  'solutions song sony soy spa space sport spot sr srl ss st stada staples star statebank statefarm ' +
  'stc stcgroup stockholm storage store stream studio study style su sucks supplies supply support ' +
  'surf surgery suzuki sv swatch swiss sx sy sydney systems sz tab taipei talk taobao target ' +
  'tatamotors tatar tattoo tax taxi tc tci td tdk team tech technology tel temasek tennis teva tf ' +
  'tg th thd theater theatre tiaa tickets tienda tips tires tirol tj tjmaxx tjx tk tkmaxx tl tm ' +
  'tmall tn to today tokyo tools top toray toshiba total tours town toyota toys tr trade trading ' +
  'training travel travelers travelersinsurance trust trv tt tube tui tunes tushu tv tvs tw tz ua ' +
  'ubank ubs ug uk unicom university uno uol ups us uy uz va vacations vana vanguard vc ve vegas ' +
  'ventures verisign versicherung vet vg vi viajes video vig viking villas vin vip virgin visa ' +
  'vision viva vivo vlaanderen vn vodka volvo vote voting voto voyage vu wales walmart walter wang ' +
  'wanggou watch watches weather weatherchannel web webcam weber website wed wedding weibo weir wf ' +
  'whoswho wien wiki williamhill win windows wine winners wme woodside work works world wow ws wtc ' +
  'wtf xbox xerox xin xn--11b4c3d xn--1ck2e1b xn--1qqw23a xn--2scrj9c xn--30rr7y xn--3bst00m ' +
  'xn--3ds443g xn--3e0b707e xn--3hcrj9c xn--3pxu8k xn--42c2d9a xn--45br5cyl xn--45brj9c xn--45q11c ' +
  'xn--4dbrk0ce xn--4gbrim xn--54b7fta0cc xn--55qw42g xn--55qx5d xn--5su34j936bgsg xn--5tzm5g ' +
  'xn--6frz82g xn--6qq986b3xl xn--80adxhks xn--80ao21a xn--80aqecdr1a xn--80asehdb xn--80aswg ' +
  'xn--8y0a063a xn--90a3ac xn--90ae xn--90ais xn--9dbq2a xn--9et52u xn--9krt00a xn--b4w605ferd ' +
  'xn--bck1b9a5dre4c xn--c1avg xn--c2br7g xn--cck2b3b xn--cckwcxetd xn--cg4bki ' +
  'xn--clchc0ea0b2g2a9gcd xn--czr694b xn--czrs0t xn--czru2d xn--d1acj3b xn--d1alf xn--e1a4c ' +
  'xn--eckvdtc9d xn--efvy88h xn--fct429k xn--fhbei xn--fiq228c5hs xn--fiq64b xn--fiqs8s xn--fiqz9s ' +
  'xn--fjq720a xn--flw351e xn--fpcrj9c3d xn--fzc2c9e2c xn--fzys8d69uvgm xn--g2xx48c xn--gckr3f0f ' +
  'xn--gecrj9c xn--gk3at1e xn--h2breg3eve xn--h2brj9c xn--h2brj9c8c xn--hxt814e xn--i1b6b1a6a2e ' +
  'xn--imr513n xn--io0a7i xn--j1aef xn--j1amh xn--j6w193g xn--jlq480n2rg xn--jvr189m ' +
  'xn--kcrx77d1x4a xn--kprw13d xn--kpry57d xn--kput3i xn--l1acc xn--lgbbat1ad8j xn--mgb9awbf ' +
  'xn--mgba3a3ejt xn--mgba3a4f16a xn--mgba7c0bbn0a xn--mgbaam7a8h xn--mgbab2bd xn--mgbah1a3hjkrd ' +
  'xn--mgbai9azgqp6j xn--mgbayh7gpa xn--mgbbh1a xn--mgbbh1a71e xn--mgbc0a9azcg xn--mgbca7dzdo ' +
  'xn--mgbcpq6gpa1a xn--mgberp4a5d4ar xn--mgbgu82a xn--mgbi4ecexp xn--mgbpl2fh xn--mgbt3dhd ' +
  'xn--mgbtx2b xn--mgbx4cd0ab xn--mix891f xn--mk1bu44c xn--mxtq1m xn--ngbc5azd xn--ngbe9e0a ' +
  'xn--ngbrx xn--node xn--nqv7f xn--nqv7fs00ema xn--nyqy26a xn--o3cw4h xn--ogbpf8fl xn--otu796d ' +
  'xn--p1acf xn--p1ai xn--pgbs0dh xn--pssy2u xn--q7ce6a xn--q9jyb4c xn--qcka1pmc xn--qxa6a xn--qxam ' +
  'xn--rhqv96g xn--rovu88b xn--rvc1e0am3e xn--s9brj9c xn--ses554g xn--t60b56a xn--tckwe ' +
  'xn--tiq49xqyj xn--unup4y xn--vermgensberater-ctb xn--vermgensberatung-pwb xn--vhquv xn--vuq861b ' +
  'xn--w4r85el8fhu5dnra xn--w4rs40l xn--wgbh1c xn--wgbl6a xn--xhq521b xn--xkc2al3hye2a ' +
  'xn--xkc2dl3a5ee0h xn--y9a3aq xn--yfro4i67o xn--ygbi2ammx xn--zfr164b xxx xyz yachts yahoo ' +
  'yamaxun yandex ye yodobashi yoga yokohama you youtube yt yun za zappos zara zero zip zm zone ' +
  'zuerich zw'
  ).split(' ')
);
// Endings that are a hard link even without a path, whatever the context:
// none of them is a word people glue after a full stop in chat in the site's
// languages. "cam" spares the Vietnamese "cam on" (thank you) and "com" the
// Portuguese "com certeza", "com voce" (see COM_PT). Every other real TLD is
// a link without a path too, unless the shape reads as prose glued by a
// missing space (proseDot below).
const HARD_TLDS =
  'com|net|org|xyz|info|ly|app|dev|cc|cam|vip|porn|adult|icu|cyou|cfd|sbs|pw|tk|gq|cn|ws|ee';
// Endings a spaced or spoken dot turns into a link on its own. "ai"
// (Portuguese "ai"), "io" (Italian "I"), "gg", "biz" (Turkish "we"), "tv" and
// "dating" left HARD_TLDS for proseDot ("bem.ai sim" and "hi.tv time" are
// chat, "character.ai" and "watch.tv" stay links).
const HARD_TLD_SET = new Set([...HARD_TLDS.split('|'), 'ai', 'io', 'gg', 'biz', 'tv', 'dating']);
// Endings after "x. " (space only after the dot) before a path, and after a
// bullet; "tv" is out: "Hi. tv/movies or games?".
const PATH_TLD_SET = new Set([...HARD_TLD_SET].filter((tld) => tld !== 'tv'));
// Endings after "x," or "x;" before a path ("onlyfans,com/x"); word endings
// such as "app" stay out ("music,movies,app/games").
const COMMA_TLDS = new Set(['com', 'net', 'org', 'io', 'ai', 'ly', 'ee', 'gg', 'xyz']);
const BRACKET_DOT = /\s{0,2}[[({]\s{0,2}(?:\.|d[o0]t)\s{0,2}[\])}]\s{0,2}/g;
const BRACKET_AT = /\s{0,2}[[({]\s{0,2}(?:@|at)\s{0,2}[\])}]\s{0,2}/g;
const IDEOGRAPHIC_STOP = /(?<=[a-z0-9])。(?=[a-z0-9])/g;
// A path after a TLD: optional spaces, "/", optional spaces, a path character.
const PATH = '\\s{0,3}\\/\\s{0,3}[\\p{L}\\p{N}_~%+@=-]';

// Common chat words of the site's Latin-script languages (ASCII spellings).
// A label that is one of them ("ok.me", "you.online", "lets.chat") is prose
// with a missing space, not a domain. Words that make a likely spam label
// (hot, sexy, cam, chat, live, girls, free, video) are left out on purpose.
const CHAT_WORDS = new Set(
  (
    // English
    'i im id ill ive u ur you youre ya yall we he she it its they me him her us them my mine your our his ' +
    'their this that these those here there what who why how when where which yes yeah yep yea yup no nope ' +
    'nah ok okay okk kk sure fine good great nice cool cute fun funny bad sad mad glad happy bored tired ' +
    'sleepy busy hungry cold warm sorry thanks thank thx ty pls plz please welcome hi hii hey heyy hello ' +
    'helo yo sup bye byee cya gn gm lol lmao lmfao rofl omg wtf idk idc ikr tbh btw brb gtg ttyl np xd ' +
    'xo jk smh imo ngl fr wow damn dang oh ah aw oops ugh hmm hm uh um eh well so too also just only really ' +
    'very much more less now then today tonight tomorrow yesterday later soon again already still yet ' +
    'always never sometimes ever maybe perhaps probably anyway anyways though because cause cuz coz and ' +
    'or but if not the a an of in on at to for from with by about as into over after before up down out ' +
    'off back home work school college class job bed sleep night day morning evening week weekend time ' +
    'year years age old young real true right wrong same other another all both each every some any many ' +
    'few lots lot everyone someone anyone nobody everything something anything nothing guys guy man woman ' +
    'girl boy friend friends bro bruh dude sis mom dad mum mama papa family kids people person life world ' +
    'country city town house food dinner lunch breakfast coffee tea water pizza book books tv phone name ' +
    'english language talk speak say said tell told ask asked know knew think thought want wanted need ' +
    'like love hate see saw look hear listen feel felt get got go going gone come came coming do does did ' +
    'doing done make made take took give gave let lets try tried read write eat ate drink stay leave left ' +
    'met call called wait help find found keep put walk sit stop learn study understand mean guess hope ' +
    'wish miss believe remember forget care can cant could will would should may might must have has had ' +
    'be is am are was were been dont didnt doesnt isnt wasnt wont way there here lmk ofc obv pic pics log sign ' +
    'mr mrs ms dr st jr sr vs etc approx no nr pg pp ' +
    // Spanish, Portuguese
    'hola si que y o pero yo tu te mi mis su el ella ellos nosotros usted bien mal muy mas ya aqui alli donde ' +
    'como cuando porque por para con sin de del la las lo los un una es esta estas estoy eres soy son ser ' +
    'hay tengo tienes tiene quiero puedo vale gracias nada todo todos bueno buena buenas genial claro jaja ' +
    'jeje vamos casa trabajo noche dia hoy manana tarde amigo amiga chica chico tambien entonces pues oye ' +
    'eso esto ese esa asi igual adios chao saludos perdon oi ola sim nao e eu voce vc ele ela nos meu minha ' +
    'seu sua tudo bem bom boa obrigado obrigada valeu tchau beleza legal kkk kkkk rs rsrs ai ta to tbm pq ' +
    'pra com sem do da dos das no na um uma sou estou tenho tem quero posso trabalho noite hoje amanha mano ' +
    'cara gente entao isso isto essa ' +
    // French, Italian, German, Romanian
    'salut bonjour bonsoir coucou oui non je il on vous moi toi lui mon ma mes ton ta tes son sa ses le les ' +
    'des du et ou mais donc car avec pour en dans sur ca ce cette ici merci super mdr ptdr tres trop aussi ' +
    'encore deja toujours jamais rien tout quoi qui comment pourquoi quand ouais nan suis est sommes etes ' +
    'sont ai as vais va fait ami amie maison travail soir jour nuit demain hier ciao io lei noi voi loro ' +
    'ti ci vi lo gli di per tra che chi dove perche bene male molto poco grazie prego tutti niente sono sei ' +
    'ho hai anche ancora gia sempre mai buono bello bella lavoro sera giorno notte domani ieri oggi ahah ' +
    'boh dai hallo ja nein nee doch ich du er sie wir ihr mich dich mir dir uns euch mein dein sein der ' +
    'die das den dem ein eine und aber denn mit ohne von zu bei nach aus an auf ist bin bist sind war gut ' +
    'sehr auch noch schon immer nie danke bitte genau klar echt jetzt heute morgen gestern hier da wo wie ' +
    'was wer warum haus arbeit abend tag nacht buna nu ea ei meu tau sau si dar cu fara pentru pe ce cine ' +
    'cum unde cand rau foarte mersi sunt esti este avem am are acasa munca seara zi noapte maine azi ' +
    // Turkish, Indonesian, Polish
    'merhaba selam evet hayir ben sen biz siz onlar bu ne nasil neden nerede iyi kotu cok az tamam ' +
    'tesekkurler sagol hadi var yok mi mu ve ama ile icin gibi bir bende sende ev gece gun yarin bugun ' +
    'dun abi abla halo hai iya tidak gak ga nggak aku kamu dia kita kami mereka saya ini itu apa siapa ' +
    'kenapa dimana gimana kapan baik bagus banget makasih sama dan atau tapi dari ke juga lagi sudah udah ' +
    'belum masih mau bisa ada rumah kerja malam pagi siang hari besok wkwk wkwkwk oke deh dong sih kok ' +
    'nih tuh aja czesc hej siema tak nie ja ty ona wy oni mnie moj moja twoj ale albo dla od po co kto jak ' +
    'gdzie kiedy dobrze bardzo dzieki prosze jestem jestes jest mam masz spoko dom praca dzien noc jutro ' +
    'dzis ' +
    // Vietnamese (unaccented), Hindi (Latin script)
    'chao xin ban minh toi em anh chi co khong ko vang roi chua va hay nhung voi cua cho den day nay kia ' +
    'gi sao nao dau hihi nha nhe nhi oi qua lam rat tot dep vui buon met an ngu truong haan han nahi nahin ' +
    'kya kaise kaisa kahan kab kyun kyu kaun main mai mein hum tum aap ap woh vo yeh ye mera meri mere tera ' +
    'teri apna hain tha thi hoon hu hun ji bhai yaar dost acha accha achha theek thik sahi bahut bohot bas ' +
    'aur lekin ki ka ke ko se pe bhi toh abhi kal aaj ghar kaam raat din namaste shukriya'
  ).split(' ')
);
// Laughter and other repeated syllables ("haha", "jajaja", "kkkk", "wkwk").
const LAUGH = /^([a-z]{1,2})\1{1,30}[a-z]?$/;
const isChatWord = (w) => CHAT_WORDS.has(w) || LAUGH.test(w);

// The label (letters, digits, hyphens) that ends at `at` in `s`.
function labelBefore(s, at) {
  let i = at;
  while (i > 0 && at - i < 63 && /[a-z0-9-]/.test(s[i - 1])) i -= 1;
  return s.slice(i, at);
}

// Separators that may stand for the dot between a label and an ending:
// " dot ", " d0t " and the same word in other languages, " . ", " .", ". ",
// "," and ";", bullets and middle dots.
const DOT_WORDS = 'd[o0]t|punto|ponto|point|punkt|nokta|titik';
const BULLETS = '•·・∙⋅●‧';
const SPOKEN_DOT = new RegExp(
  `(?<=[a-z0-9])(\\s{1,3}(?:${DOT_WORDS})\\s{1,3}|\\s{1,3}\\.\\s{0,3}|\\.\\s{1,3}|[,;]|\\s{0,3}[${BULLETS}]\\s{0,3})` +
    `(?=([a-z]{2,24}|xn--[a-z0-9-]{1,59})(?![a-z0-9])(${PATH})?)`,
  'gu'
);

// Which separators count as a dot (the bare-domain rule then judges the
// result like a typed dot):
//   " . " and " ."   always ("ok . me too" passes later as prose)
//   " dot ", " d0t " unless the word before is a chat word ("the dot com
//                    era"); before a word-like ending only at the line end
//   other languages  before a HARD_TLD_SET ending or a path ("x punto com")
//   bullets          before a PATH_TLD_SET ending or a path ("x • com")
//   ". " "," ";"     only before a path and a PATH_TLD_SET or COMMA_TLDS
//                    ending ("beacons. ai/x"; "x. com" ends a sentence,
//                    "Hi. tv/movies" and "games,tv/movies" pass)
function spokenDot(m, sep, tld, path, offset, str) {
  if (!ALL_TLDS.has(tld)) return m;
  const s = sep.trim();
  const word = labelBefore(str, offset);
  if (s === '.') {
    if (sep[0] !== '.') return '.';
    return path && PATH_TLD_SET.has(tld) && !isChatWord(word) ? '.' : m;
  }
  if (s === ',' || s === ';') return path && COMMA_TLDS.has(tld) && !isChatWord(word) ? '.' : m;
  if (s.length === 1) return path || PATH_TLD_SET.has(tld) ? '.' : m;
  if (/^d[o0]t$/.test(s)) {
    if (isChatWord(word)) return m;
    if (path || HARD_TLD_SET.has(tld)) return '.';
    // a word-like ending counts only at the end of the line ("mysite dot me",
    // not "the red dot here" or "a dot in the middle")
    const after = str.slice(offset + m.length + tld.length, offset + m.length + tld.length + 4);
    return PROSE_TLDS.has(tld) || /^[\s.!?]{0,3}[^\s.!?]/.test(after) ? m : '.';
  }
  return path || HARD_TLD_SET.has(tld) ? '.' : m;
}

function mapDigit(ch) {
  const cp = ch.codePointAt(0);
  for (const start of DIGIT_BLOCKS) {
    if (cp >= start && cp <= start + 9) return String(cp - start);
  }
  return ch;
}

export function normalize(text) {
  let t = typeof text === 'string' ? text : text == null ? '' : String(text);
  t = t.slice(0, MAX_TEXT).normalize('NFKC');
  t = t.replace(INVISIBLE, '');
  t = t.replace(OTHER_DIGITS, mapDigit);
  t = t.toLowerCase();
  t = t.replace(BRACKET_DOT, '.');
  t = t.replace(BRACKET_AT, '@');
  t = t.replace(IDEOGRAPHIC_STOP, '.');
  t = t.replace(SPOKEN_DOT, spokenDot);
  return t;
}

// ---------------------------------------------------------------- hard tier

const OWN_DOMAIN = /(?<![a-z0-9.-])(?:[a-z][a-z0-9+.-]{1,15}:\/\/)?(?:www\.)?twostrangers\.social(?![a-z0-9-]|\.[a-z0-9])/g;

const spaced = (word) => word.split('').join('\\s?');
const KNOWN_HOSTS = [
  'beacons.ai', 'linktr.ee', 'onlyfans.com', 'fansly.com', 't.me', 'wa.me', 'bit.ly', 'discord.gg',
  'allmylinks.com', 'throne.com', 'snapchat.com', 'instagram.com', 'telegram.me',
];
// "cash app/$name" only with the "$" ("cash app/venmo" is chat).
const KNOWN_NO_DOT = new RegExp(
  `(?<![\\p{L}\\p{N}'’])(?:(?:${KNOWN_HOSTS.map((host) => {
    const [name, tld] = host.split('.');
    return `${spaced(name)}\\s{0,3}\\.?\\s{0,3}${spaced(tld)}`;
  }).join('|')})${PATH}|c\\s?a\\s?s\\s?h\\s{0,3}\\.?\\s{0,3}a\\s?p\\s?p\\s{0,3}\\/\\s{0,3}\\$[a-z0-9_])`,
  'u'
);

// Portuguese "com" (with) after a missing space: "ela.com certeza".
const COM_PT =
  'certeza|voce|vc|ele|ela|eles|elas|quem|isso|esse|essa|meu|minha|meus|minhas|seu|sua|tudo|todos|fome|sono|medo|raiva|frio|calor|saudade|saudades|vontade';

const KEYWORDS =
  'instagram|insta|ig|snapchat|snap|sc|telegram|tg|discord|dc|whatsapp|wa|kik|line|wechat|kakaotalk|kakao|tiktok|twitter|facebook|fb|threads|reddit|onlyfans|signal|viber|skype';

const HARD = {
  link: [
    // scheme://
    /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{1,15}:\/\/[^\s]/,
    // www.
    /(?<![a-z0-9])www\.[a-z0-9-]/,
    // shorteners and messenger links with a path
    /(?<![a-z0-9.-])(?:t\.me|wa\.me|m\.me|ig\.me|fb\.me|bit\.ly|discord\.gg|youtu\.be|tinyurl\.com|linktr\.ee)\/[a-z0-9_+-]/,
    // bare domain with an unambiguous TLD
    new RegExp(
      `(?<![a-z0-9@._-])[a-z0-9][a-z0-9-]{0,62}(?:\\.[a-z0-9-]{1,63}){0,3}\\.(?:${HARD_TLDS})(?![a-z0-9-])(?<!\\.cam(?=\\s{1,3}on(?![a-z0-9])))(?<!\\.com(?=\\s{1,3}(?:${COM_PT})(?![a-z0-9])))`
    ),
    // link-in-bio and contact hosts written without the dot, or spelled out
    // letter by letter, before a path ("beacons ai/x", "b i t . l y / x")
    KNOWN_NO_DOT,
  ],
  handle: [
    // platform keyword, then : @ or =, then a token, which may itself start
    // with @ ("insta: @john"); two-letter keywords only count in this form
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${KEYWORDS})\\s{0,3}(?:id\\s{0,2})?[:@=]\\s{0,3}@?[a-z0-9_.]{2,30}`, 'u'),
    // @handle at the very start of the message
    /(?<=^\s{0,8})@[a-z0-9_.]{2,30}/,
    // @handle after whitespace: 4 to 30 chars, a letter, and a digit, _ or .
    /(?<=\s)@(?=[a-z0-9_.]{4,30}(?![a-z0-9_.]))(?=[a-z0-9_.]{0,29}[a-z])[a-z0-9_.]{0,29}[0-9_.][a-z0-9_.]{0,29}/,
  ],
  email: [
    /(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){0,4}\.[a-z]{2,24}(?![a-z0-9-])/,
  ],
};

// Order of the hard rules (spec 3.7): link, handle, email, phone.
const HARD_ORDER = ['link', 'handle', 'email', 'phone'];

function offSet(off) {
  if (!off) return null;
  if (off instanceof Set) return off;
  if (Array.isArray(off)) return new Set(off);
  if (typeof off === 'string') return new Set(off.split(',').map((s) => s.trim().replace(/^filter\./, '')));
  return null;
}

function firstMatch(list, t) {
  let best = null;
  for (const rx of list) {
    const m = rx.exec(t);
    if (m && (!best || m.index < best.i)) best = { i: m.index, len: m[0].length };
  }
  return best;
}

const isDigit = (c) => c >= '0' && c <= '9';
// Letters that end a digit run's word boundary. Han, Kana and Hangul do not
// count: Japanese, Chinese and Korean write a number straight after a word
// ("電話080-1234-5678です"), while a hex or base64 token has ASCII letters.
const LETTER_OR_DIGIT = /(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}]/u;
const LETTER = /(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])\p{L}/u;
const SEPARATOR = /[\s().\-,]/;

// A grouped amount: no "+", first group 1 to 3 digits not starting with 0,
// every later group exactly 3 digits, one consistent separator from space,
// "." or ",".
// Also the Indian lakh and crore grouping with commas ("10,00,00,000": first
// group 1 or 2 digits, then groups of 2, the last group 3).
function isAmount(groups, seps, plus) {
  if (plus || groups.length < 2) return false;
  if (groups[0][0] === '0' || groups[0].length > 3) return false;
  const sep = seps[0];
  if (sep !== ' ' && sep !== '.' && sep !== ',') return false;
  for (const s of seps) if (s !== sep) return false;
  const last = groups.length - 1;
  if (groups.slice(1).every((g) => g.length === 3)) return true;
  if (sep !== ',' || groups.length < 3 || groups[0].length > 2 || groups[last].length !== 3) return false;
  for (let k = 1; k < last; k += 1) if (groups[k].length !== 2) return false;
  return true;
}

// Phone scanner over digit runs (spec 3.7). Linear in the text length.
function findPhone(t) {
  const n = t.length;
  for (let i = 0; i < n; i += 1) {
    if (!isDigit(t[i])) continue;
    const plus = i > 0 && t[i - 1] === '+';
    const before = plus ? (i > 1 ? t[i - 2] : '') : i > 0 ? t[i - 1] : '';
    if (before && LETTER_OR_DIGIT.test(before)) {
      // part of a word or token: skip the whole digit run
      while (i + 1 < n && isDigit(t[i + 1])) i += 1;
      continue;
    }
    const groups = [];
    const seps = [];
    let cur = '';
    let j = i;
    while (j < n) {
      if (isDigit(t[j])) {
        cur += t[j];
        j += 1;
        continue;
      }
      let k = j;
      let sep = '';
      while (k < n && k - j < 2 && SEPARATOR.test(t[k])) {
        sep += t[k];
        k += 1;
      }
      if (sep && k < n && isDigit(t[k])) {
        groups.push(cur);
        seps.push(sep.trim() === '' ? ' ' : sep);
        cur = '';
        j = k;
        continue;
      }
      break;
    }
    groups.push(cur);
    const after = j < n ? t[j] : '';
    if (!(after && LETTER.test(after))) {
      let total = 0;
      for (const g of groups) total += g.length;
      if ((total >= 9 || (plus && total >= 8)) && !isAmount(groups, seps, plus)) {
        const start = plus ? i - 1 : i;
        return { i: start, len: j - start };
      }
    }
    i = j - 1;
  }
  return null;
}

// Replaces links to this site with spaces of the same length, so offsets stay
// valid and the own domain never counts as a link.
function maskOwnDomain(t) {
  if (!t.includes('twostrangers.social')) return t;
  OWN_DOMAIN.lastIndex = 0;
  return t.replace(OWN_DOMAIN, (m) => ' '.repeat(m.length));
}

// A link pattern matches only the start of a link; the hint names the whole
// token (up to the next space, without trailing punctuation, at most 80 chars).
const TOKEN_END = /[\s<>"']/;
const TRAILING = /[.,!?;:)\]}'"]/;

function wholeToken(t, hit) {
  let end = hit.i + hit.len;
  while (end < t.length && end - hit.i < 80 && !TOKEN_END.test(t[end])) end += 1;
  while (end > hit.i + hit.len && TRAILING.test(t[end - 1])) end -= 1;
  return { i: hit.i, len: end - hit.i };
}

// A domain with any real TLD, then a path ("beacons.ai/x"): `tld` is checked
// against ALL_TLDS in code, a regex alternation of 1400 names would be slow.
const PATH_LINK = new RegExp(
  `(?<![a-z0-9@._-])[a-z0-9][a-z0-9-]{0,62}(?:\\.[a-z0-9-]{1,63}){0,3}\\.([a-z]{2,24}|xn--[a-z0-9-]{1,59})${PATH}`,
  'gu'
);
const TIME = /^\d{1,2}\.[ap]m[\s/]/;

function findPathLink(t) {
  if (!t.includes('/')) return null;
  PATH_LINK.lastIndex = 0;
  let m;
  while ((m = PATH_LINK.exec(t))) {
    const [all, tld] = m;
    // "8.am/9.pm" is a time, not a domain
    if (ALL_TLDS.has(tld) && !TIME.test(all)) return { i: m.index, len: all.length };
    // "a.zz/b.com/x": the next domain may start inside this match
    PATH_LINK.lastIndex = m.index + 1;
  }
  return null;
}

// A bare domain (no path) with a TLD outside HARD_TLDS ("mysite.me",
// "mila.xxx", "mila.carrd.co"). The token must end there: "e.g.this" or
// "ok.me.too" are not domains.
const BARE = new RegExp(
  `(?<![\\p{Script=Latin}\\p{N}@._-])([a-z0-9][a-z0-9-]{0,62}(?:\\.[a-z0-9-]{1,63}){0,3})\\.([a-z]{2,24}|xn--[a-z0-9-]{1,59})` +
    `(?![\\p{Script=Latin}\\p{N}_-]|\\.[\\p{Script=Latin}\\p{N}])`,
  'gu'
);
const ALWAYS_HARD = new Set(HARD_TLDS.split('|'));
// Names of link-in-bio and contact hosts: as a label a link unless a sentence
// goes on after the token.
const KNOWN_LABELS = new Set(
  ('beacons linktr linktree onlyfans fansly allmylinks throne snapchat instagram telegram discord carrd ' +
    'patreon kofi paypal venmo cashapp tiktok youtube youtu reddit twitter facebook whatsapp kik bitly').split(' ')
);
// Endings that are file types, not sites ("photo.zip", "readme.md").
const FILE_EXT = new Set(['zip', 'mov', 'md', 'sh', 'py']);
// Endings that read as a link even when a sentence goes on after them.
const LINKY = new Set('ai xxx sexy sex porn adult webcam site website online link links onl'.split(' '));
// Endings that end a chat line more often than a link does ("i love.you",
// "bored.lol", "see you.now", Portuguese "sou de sp.vc?", a city as the
// answer to "where are you from": "nerelisin.istanbul"): prose unless a cue
// word says link.
const PROSE_TLDS = new Set(
  ('you vc lol af now here today how istanbul london paris tokyo berlin madrid barcelona moscow miami rio ' +
    'nyc dubai sydney amsterdam vegas boston').split(' ')
);
// The same once other text comes before the token ("i like.it", "fun.gg").
const PROSE_AFTER_TEXT = new Set('it no so si nu re gg ga us is am do be ne na day'.split(' '));
// A single-letter pair is an abbreviation ("e.g.pizza", "a.m.today").
const ABBREV = /(?:^|\.)[a-z0-9]\.[a-z0-9](?:\.|$)/;
// Words that announce a link, up to three words before the token.
const STRONG_CUE = new RegExp(
  '(?:^|[^\\p{L}\\p{N}])(?:visit|visita|visite|acesse|acessa|entra|check|cek|mira|search|google|type|open|' +
    'click|tap|link|links|linkim|enlace|lien|site|sitio|sito|siteme|website|web|url|pagina|page|profile|' +
    'perfil|bio|follow|segue|sigueme|join|add|agregame|adiciona|subscribe|server)' +
    "(?:[^\\p{L}\\p{N}]{1,3}[\\p{L}\\p{N}'’]{1,12}){0,3}[^\\p{L}\\p{N}]{1,3}$|" +
    // a platform name with ":" or "=" ("my discord: mila.gg")
    '(?:^|[^\\p{L}\\p{N}])(?:discord|insta|instagram|ig|snap|snapchat|telegram|tg|onlyfans|fansly|whatsapp|kik)' +
    '\\s{0,2}[:=]\\s{0,3}$',
  'u'
);
// Words right before the token that make a short ending a link.
const WEAK_CUE = /(?:^|[^\p{L}\p{N}])(?:my|at|on|mi|meu|minha|mon|mein|meine|mio|mia|moj|moja|benim|go to|goto)\s{1,3}$/u;
// A sentence goes on after the token ("tell.me more", "instagram.it's ok").
const CONTINUES = /^(?:['’][a-z]{1,2})?[,;:!?]{0,3}\s{1,3}[\p{L}\p{N}]/u;
const HAS_TEXT = /[\p{L}\p{N}]/u;

// true when `labels.tld` at t[start, end) is prose glued by a missing space,
// false when it is a link.
function proseDot(t, start, end, labels, tld) {
  if (tld === 'lol' || FILE_EXT.has(tld) || ABBREV.test(labels)) return true;
  // "8.am", "9.99.so", "i.me", "t.me" without a path
  if (labels.length === 1 || /^[\d.]+$/.test(labels)) return true;
  if (labels.includes('.') || /[\d-]/.test(labels)) return false;
  const known = KNOWN_LABELS.has(labels);
  if (!known && isChatWord(labels)) return true;
  const goesOn = !LINKY.has(tld) && CONTINUES.test(t.slice(end, end + 8));
  // a platform name ends a sentence ("add me on snapchat.my name is ana"),
  // "onlyfans.me" alone is a link
  if (known) return goesOn;
  const before = t.slice(Math.max(0, start - 48), start);
  if (STRONG_CUE.test(before)) return false;
  if (PROSE_TLDS.has(tld) || goesOn) return true;
  if (WEAK_CUE.test(before)) return false;
  return PROSE_AFTER_TEXT.has(tld) && (start > 48 || HAS_TEXT.test(before));
}

function findBareLink(t) {
  if (!t.includes('.')) return null;
  BARE.lastIndex = 0;
  let m;
  while ((m = BARE.exec(t))) {
    const [all, labels, tld] = m;
    if (ALWAYS_HARD.has(tld) || !ALL_TLDS.has(tld)) continue;
    if (!proseDot(t, m.index, m.index + all.length, labels, tld)) return { i: m.index, len: all.length };
  }
  return null;
}

function hardOn(t, off) {
  for (const r of HARD_ORDER) {
    if (off && off.has(r)) continue;
    let hit = null;
    if (r === 'phone') hit = findPhone(t);
    else if (r === 'email') hit = t.includes('@') ? firstMatch(HARD.email, t) : null;
    else hit = firstMatch(HARD[r], t);
    if (r === 'link') {
      const path = findPathLink(t);
      if (path && (!hit || path.i < hit.i)) hit = path;
      const bare = findBareLink(t);
      if (bare && (!hit || bare.i < hit.i)) hit = bare;
    }
    if (hit) {
      if (r === 'link') hit = wholeToken(t, hit);
      return { r, i: hit.i, len: hit.len };
    }
  }
  return null;
}

// Hard tier. `off`: rule names switched off, as an array, a Set or a comma
// list ('phone' or 'filter.phone').
export function findHard(text, off) {
  const t = maskOwnDomain(normalize(text));
  if (!t) return null;
  return hardOn(t, offSet(off));
}

// ---------------------------------------------------------------- soft tier

const AMBIGUOUS_TLDS =
  'to|me|in|es|it|live|chat|fun|online|site|page|link|club|app|ai|tv|co|id|sa|ar|tr|fr|de|uk|br|ng|kr|jp|ru';
const SECOND_LEVEL = 'co\\.uk|com\\.br|co\\.id|co\\.jp|or\\.kr|com\\.tr|com\\.ar|com\\.sa';
const LOCAL_WORDS =
  '카카오톡|카톡|카카오|라인|인스타|텔레|디코|ライン|インスタ|カカオ|テレグラム|سناب|انستا|واتس|تلي';
const KANJI_DIGIT = '[〇一二三四五六七八九]';

const SOFT = {
  link: [
    // ambiguous TLD before / or : (or ? and # that start a query or fragment), or at the end
    new RegExp(
      `(?<![a-z0-9@._-])[a-z0-9][a-z0-9-]{0,62}(?:\\.[a-z0-9-]{1,63}){0,3}\\.(?:${AMBIGUOUS_TLDS})(?=[/:]|[?#][^\\s?#!.]|[\\s.!]{0,3}$)`
    ),
    // second-level country domains anywhere
    new RegExp(
      `(?<![a-z0-9@._-])[a-z0-9][a-z0-9-]{0,62}(?:\\.[a-z0-9-]{1,63}){0,2}\\.(?:${SECOND_LEVEL})(?![a-z0-9-])`
    ),
  ],
  handle: [
    // keyword, space, token that starts with a letter and holds a digit, _ or .
    // ("snap john_99"; "wa 180cm" and "fb 2024" stay quiet)
    new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${KEYWORDS})\\s{1,3}(?=[a-z0-9_.]{2,30}(?![a-z0-9_.]))(?=[a-z][a-z0-9_.]{0,28}[0-9_.])[a-z0-9_.]{2,30}`,
      'u'
    ),
    // "my snap is X"
    /(?<![\p{L}\p{N}])my\s{1,3}(?:snapchat|snap|instagram|insta|ig|telegram|tg|discord|line|kik|wechat|kakao)\s{1,3}(?:id\s{1,3})?is\s{1,3}[\p{L}\p{N}_.]{2,30}/u,
    // localized platform words (no left boundary: Korean and Japanese attach
    // words without spaces), then an id-like ASCII token
    new RegExp(`(?:${LOCAL_WORDS})\\s{0,3}(?:id|아이디)?[\\s:=@]{0,3}[a-z0-9_.]{3,30}(?![a-z0-9_.])`, 'u'),
    // zap / zapzap (WhatsApp) and "line id", then a token with a digit, _ or .,
    // or any token after : = @
    /(?<![\p{L}\p{N}])(?:zapzap|zap|line\s{0,2}id)(?:\s{0,3}[:=@]\s{0,3}[a-z0-9_.]{2,30}|\s{1,3}(?=[a-z0-9_.]{0,29}[0-9_.])[a-z0-9_.]{3,30}(?![a-z0-9_.]))/u,
    // mid-message @word of 3 or more letters
    /(?<![\p{L}\p{N}._%+-])@(?=(?:[a-z0-9_.]{0,30}?[a-z]){3})[a-z0-9_.]{3,30}/u,
  ],
  email: [
    // "x at y dot tld" spelled out
    /(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}\s{1,3}at\s{1,3}[a-z0-9-]{1,63}\s{1,3}dot\s{1,3}[a-z]{2,24}(?![a-z0-9])/,
  ],
  phone: [
    // a run of 9 or more kanji numerals
    new RegExp(`${KANJI_DIGIT}(?:[\\s\\-ー]{0,2}${KANJI_DIGIT}){8,40}`),
  ],
};

const SOFT_ORDER = ['link', 'handle', 'email', 'phone'];

// Soft tier: every hard rule (none switched off) plus language heuristics.
// The client shows a hint with "Send anyway"; the hub never runs this.
export function findSoft(text) {
  const t = maskOwnDomain(normalize(text));
  if (!t) return null;
  const hard = hardOn(t, null);
  if (hard) return hard;
  for (const r of SOFT_ORDER) {
    let hit = firstMatch(SOFT[r], t);
    if (hit && r === 'link') hit = wholeToken(t, hit);
    if (hit) return { r, i: hit.i, len: hit.len };
  }
  return null;
}
