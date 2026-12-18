/**
 * Automatic categorizing, plus "fix it once and remember" re-categorizing.
 * Pure functions, no network. User rules always beat built-in keywords.
 */
import type { Category, CategoryRule, ID, Transaction } from '../../lib/types';

/** Starter categories, in the order Dylan chose. Budgets start at 0 so the user sets their own. */
export const DEFAULT_CATEGORIES: Omit<Category, 'monthlyBudget'>[] = [
  // Fixed expenses
  { id: 'cat-loans', name: 'Loan Payments', kind: 'fixed' },
  { id: 'cat-insurance', name: 'Insurance', kind: 'fixed' },
  { id: 'cat-phone-internet', name: 'Phone & Internet', kind: 'fixed' },
  { id: 'cat-rent', name: 'Rent', kind: 'fixed' },
  { id: 'cat-subscriptions', name: 'Subscriptions', kind: 'fixed' },
  { id: 'cat-utilities', name: 'Utilities', kind: 'fixed' },
  // Transfers (not spending)
  { id: 'cat-card-payment', name: 'Credit Card Payments', kind: 'transfer' },
  { id: 'cat-transfer', name: 'Transfers', kind: 'transfer' },
  // Variable expenses
  { id: 'cat-interest', name: 'Interest Payments', kind: 'variable' },
  { id: 'cat-fees', name: 'Fees', kind: 'variable' },
  { id: 'cat-dining', name: 'Food & Drink', kind: 'variable' },
  { id: 'cat-groceries', name: 'Groceries', kind: 'variable' },
  { id: 'cat-shopping', name: 'Shopping', kind: 'variable' },
  { id: 'cat-travel', name: 'Travel', kind: 'variable' },
  { id: 'cat-transport', name: 'Gas & Transport', kind: 'variable' },
  { id: 'cat-gifts', name: 'Gifts & Donations', kind: 'variable' },
  { id: 'cat-health', name: 'Health/Fitness', kind: 'variable' },
  { id: 'cat-entertainment', name: 'Entertainment', kind: 'variable' },
  { id: 'cat-other', name: 'Other', kind: 'variable' },
  // Money in
  { id: 'cat-income', name: 'Income', kind: 'income' },
];

export const UNCATEGORIZED_ID: ID = 'cat-other';

/** Built-in keyword rules. Matched against the normalized description. Order matters: first hit wins. */
export const BUILTIN_KEYWORDS: [string, ID][] = [
  // Transfers first so "PAYMENT THANK YOU" is not read as income or a bill.
  ['payment thank you', 'cat-card-payment'], ['automatic payment', 'cat-card-payment'], ['autopay', 'cat-card-payment'],
  ['crd epay', 'cat-card-payment'], ['card payment', 'cat-card-payment'], ['card pmt', 'cat-card-payment'], ['payment received', 'cat-card-payment'],
  ['chase credit crd', 'cat-card-payment'], ['applecard', 'cat-card-payment'], ['amex epayment', 'cat-card-payment'], ['capital one mobile pmt', 'cat-card-payment'],
  ['online transfer', 'cat-transfer'],
  ['transfer to', 'cat-transfer'], ['transfer from', 'cat-transfer'], ['zelle', 'cat-transfer'],
  ['venmo', 'cat-transfer'], ['bizum', 'cat-transfer'], ['cash app', 'cat-transfer'],
  ['payroll', 'cat-income'], ['direct dep', 'cat-income'], ['salary', 'cat-income'], ['interest paid', 'cat-income'],
  ['interest charge', 'cat-interest'], ['finance charge', 'cat-interest'], ['purchase interest', 'cat-interest'], ['interest on', 'cat-interest'], ['late fee', 'cat-fees'], ['annual fee', 'cat-fees'],
  ['overdraft', 'cat-fees'], ['service fee', 'cat-fees'], ['atm fee', 'cat-fees'], ['foreign transaction', 'cat-fees'],
  ['rent', 'cat-rent'], ['mortgage', 'cat-rent'], ['property mgmt', 'cat-rent'], ['apartments', 'cat-rent'],
  ['electric', 'cat-utilities'], ['energy', 'cat-utilities'], ['water', 'cat-utilities'], ['gas co', 'cat-utilities'],
  ['pg&e', 'cat-utilities'], ['con ed', 'cat-utilities'], ['duke energy', 'cat-utilities'],
  ['verizon', 'cat-phone-internet'], ['at&t', 'cat-phone-internet'], ['t-mobile', 'cat-phone-internet'],
  ['comcast', 'cat-phone-internet'], ['xfinity', 'cat-phone-internet'], ['spectrum', 'cat-phone-internet'],
  ['geico', 'cat-insurance'], ['progressive', 'cat-insurance'], ['state farm', 'cat-insurance'], ['allstate', 'cat-insurance'],
  ['lemonade', 'cat-insurance'], ['insurance', 'cat-insurance'],
  ['netflix', 'cat-subscriptions'], ['spotify', 'cat-subscriptions'], ['hulu', 'cat-subscriptions'],
  ['disney plus', 'cat-subscriptions'], ['disney+', 'cat-subscriptions'], ['apple.com/bill', 'cat-subscriptions'],
  ['icloud', 'cat-subscriptions'], ['youtube premium', 'cat-subscriptions'], ['amazon prime', 'cat-subscriptions'],
  ['patreon', 'cat-subscriptions'],
  ['gym', 'cat-health'], ['planet fitness', 'cat-health'], ['equinox', 'cat-health'], ['crossfit', 'cat-health'], ['peloton', 'cat-health'], ['fitness', 'cat-health'],
  ['student loan', 'cat-loans'], ['navient', 'cat-loans'], ['nelnet', 'cat-loans'], ['sallie mae', 'cat-loans'], ['auto loan', 'cat-loans'],
  ['whole foods', 'cat-groceries'], ['trader joe', 'cat-groceries'], ['safeway', 'cat-groceries'], ['kroger', 'cat-groceries'],
  ['aldi', 'cat-groceries'], ['publix', 'cat-groceries'], ['wegmans', 'cat-groceries'], ['heb', 'cat-groceries'],
  ['costco', 'cat-groceries'], ['grocery', 'cat-groceries'], ['market', 'cat-groceries'],
  ['starbucks', 'cat-dining'], ['dunkin', 'cat-dining'], ['mcdonald', 'cat-dining'], ['chipotle', 'cat-dining'],
  ['doordash', 'cat-dining'], ['uber eats', 'cat-dining'], ['grubhub', 'cat-dining'], ['restaurant', 'cat-dining'],
  ['cafe', 'cat-dining'], ['coffee', 'cat-dining'], ['pizza', 'cat-dining'], ['bar ', 'cat-dining'], ['sq *', 'cat-dining'], ['tst*', 'cat-dining'],
  ['shell', 'cat-transport'], ['chevron', 'cat-transport'], ['exxon', 'cat-transport'], ['bp ', 'cat-transport'],
  ['uber', 'cat-transport'], ['lyft', 'cat-transport'], ['parking', 'cat-transport'], ['transit', 'cat-transport'],
  ['mta', 'cat-transport'], ['toll', 'cat-transport'], ['fuel', 'cat-transport'],
  ['amazon', 'cat-shopping'], ['amzn', 'cat-shopping'], ['target', 'cat-shopping'], ['walmart', 'cat-shopping'],
  ['best buy', 'cat-shopping'], ['etsy', 'cat-shopping'], ['ebay', 'cat-shopping'], ['home depot', 'cat-shopping'],
  ['steam', 'cat-entertainment'], ['ticketmaster', 'cat-entertainment'], ['amc', 'cat-entertainment'], ['cinema', 'cat-entertainment'],
  ['cvs', 'cat-health'], ['walgreens', 'cat-health'], ['pharmacy', 'cat-health'], ['dental', 'cat-health'], ['medical', 'cat-health'],
  ['airline', 'cat-travel'], ['delta air', 'cat-travel'], ['united', 'cat-travel'], ['southwest', 'cat-travel'],
  ['airbnb', 'cat-travel'], ['hotel', 'cat-travel'], ['marriott', 'cat-travel'], ['hilton', 'cat-travel'], ['expedia', 'cat-travel'],
  ['salon', 'cat-health'], ['barber', 'cat-health'], ['sephora', 'cat-health'], ['ulta', 'cat-health'],
  ['donation', 'cat-gifts'], ['gofundme', 'cat-gifts'], ['charity', 'cat-gifts'],
  // More US merchants (Dec 2026).
  ['panera', 'cat-dining'], ['subway', 'cat-dining'], ['wendy', 'cat-dining'], ['burger king', 'cat-dining'], ['taco bell', 'cat-dining'],
  ['kfc', 'cat-dining'], ['chick-fil-a', 'cat-dining'], ['chickfila', 'cat-dining'], ['popeyes', 'cat-dining'], ['five guys', 'cat-dining'],
  ['shake shack', 'cat-dining'], ['in-n-out', 'cat-dining'], ['jack in the box', 'cat-dining'], ['sonic drive', 'cat-dining'],
  ['dominos', 'cat-dining'], ["domino's", 'cat-dining'], ['papa john', 'cat-dining'], ['little caesars', 'cat-dining'],
  ['olive garden', 'cat-dining'], ['applebee', 'cat-dining'], ["chili's", 'cat-dining'], ['ihop', 'cat-dining'], ["denny's", 'cat-dining'],
  ['cheesecake factory', 'cat-dining'], ['buffalo wild', 'cat-dining'], ['panda express', 'cat-dining'], ['sweetgreen', 'cat-dining'],
  ['cava', 'cat-dining'], ['jersey mike', 'cat-dining'], ['jimmy john', 'cat-dining'], ['wingstop', 'cat-dining'],
  ['dutch bros', 'cat-dining'], ["peet's", 'cat-dining'], ['tim hortons', 'cat-dining'], ['caribou coffee', 'cat-dining'],
  ['blue bottle', 'cat-dining'], ['krispy kreme', 'cat-dining'], ['baskin', 'cat-dining'], ['dairy queen', 'cat-dining'],
  ['cold stone', 'cat-dining'], ['postmates', 'cat-dining'], ['seamless', 'cat-dining'], ['caviar', 'cat-dining'], ['toast', 'cat-dining'],
  ['brewery', 'cat-dining'], ['brewing', 'cat-dining'], ['tavern', 'cat-dining'], ['pub ', 'cat-dining'], ['grill', 'cat-dining'],
  ['bistro', 'cat-dining'], ['diner', 'cat-dining'], ['kitchen', 'cat-dining'], ['eatery', 'cat-dining'], ['bakery', 'cat-dining'],
  ['deli', 'cat-dining'], ['sushi', 'cat-dining'], ['ramen', 'cat-dining'], ['taqueria', 'cat-dining'], ['burrito', 'cat-dining'],
  ['bbq', 'cat-dining'], ['steakhouse', 'cat-dining'], ['wine bar', 'cat-dining'], ['cocktail', 'cat-dining'], ['lounge', 'cat-dining'],
  ['food truck', 'cat-dining'], ['mcdonalds', 'cat-dining'], ['starbucks', 'cat-dining'], ['deliveroo', 'cat-dining'], ['wolt', 'cat-dining'],
  ['foodpanda', 'cat-dining'], ['ubereats', 'cat-dining'], ['albertsons', 'cat-groceries'], ['vons', 'cat-groceries'],
  ['ralphs', 'cat-groceries'], ['food lion', 'cat-groceries'], ['giant eagle', 'cat-groceries'], ['stop & shop', 'cat-groceries'],
  ['hy-vee', 'cat-groceries'], ['meijer', 'cat-groceries'], ['winco', 'cat-groceries'], ['sprouts', 'cat-groceries'],
  ['whole fds', 'cat-groceries'], ['wholefds', 'cat-groceries'], ['fresh market', 'cat-groceries'], ['save mart', 'cat-groceries'],
  ['smart & final', 'cat-groceries'], ['food 4 less', 'cat-groceries'], ['grocery outlet', 'cat-groceries'], ['piggly', 'cat-groceries'],
  ['harris teeter', 'cat-groceries'], ['shoprite', 'cat-groceries'], ['instacart', 'cat-groceries'], ['amazon fresh', 'cat-groceries'],
  ["sam's club", 'cat-groceries'], ['sams club', 'cat-groceries'], ["bj's wholesale", 'cat-groceries'], ['99 ranch', 'cat-groceries'],
  ['h mart', 'cat-groceries'], ['hmart', 'cat-groceries'], ['trader joes', 'cat-groceries'], ['dollar general', 'cat-groceries'],
  ['family dollar', 'cat-groceries'], ['dollar tree', 'cat-groceries'], ['sunoco', 'cat-transport'], ['marathon petro', 'cat-transport'],
  ['speedway', 'cat-transport'], ['circle k', 'cat-transport'], ['wawa', 'cat-transport'], ['sheetz', 'cat-transport'],
  ['quiktrip', 'cat-transport'], ['racetrac', 'cat-transport'], ['valero', 'cat-transport'], ['citgo', 'cat-transport'],
  ['mobil', 'cat-transport'], ['arco', 'cat-transport'], ['phillips 66', 'cat-transport'],
  ['conoco', 'cat-transport'], ['gulf oil', 'cat-transport'], ['costco gas', 'cat-transport'], ['sams fuel', 'cat-transport'],
  ['kroger fuel', 'cat-transport'], ['ev charging', 'cat-transport'], ['chargepoint', 'cat-transport'],
  ['tesla supercharger', 'cat-transport'], ['electrify america', 'cat-transport'], ['amtrak', 'cat-transport'], ['greyhound', 'cat-transport'],
  ['metro card', 'cat-transport'], ['clipper', 'cat-transport'], ['bart', 'cat-transport'], ['septa', 'cat-transport'],
  ['wmata', 'cat-transport'], ['ventra', 'cat-transport'], ['citi bike', 'cat-transport'], ['lime*', 'cat-transport'],
  ['bird app', 'cat-transport'], ['parkmobile', 'cat-transport'], ['spothero', 'cat-transport'], ['ez pass', 'cat-transport'],
  ['e-zpass', 'cat-transport'], ['ezpass', 'cat-transport'], ['fastrak', 'cat-transport'], ['sunpass', 'cat-transport'],
  ['jiffy lube', 'cat-transport'], ['autozone', 'cat-transport'], ["o'reilly auto", 'cat-transport'], ['advance auto', 'cat-transport'],
  ['pep boys', 'cat-transport'], ['firestone', 'cat-transport'], ['midas', 'cat-transport'], ['car wash', 'cat-transport'],
  ['dmv', 'cat-transport'], ['uber trip', 'cat-transport'], ['lyft ride', 'cat-transport'], ["macy's", 'cat-shopping'],
  ['macys', 'cat-shopping'], ['nordstrom', 'cat-shopping'], ["kohl's", 'cat-shopping'], ['kohls', 'cat-shopping'],
  ['jcpenney', 'cat-shopping'], ['tj maxx', 'cat-shopping'], ['tjmaxx', 'cat-shopping'], ['marshalls', 'cat-shopping'],
  ['ross stores', 'cat-shopping'], ['old navy', 'cat-shopping'], ['gap ', 'cat-shopping'], ['banana republic', 'cat-shopping'],
  ['h&m', 'cat-shopping'], ['uniqlo', 'cat-shopping'], ['forever 21', 'cat-shopping'], ['nike', 'cat-shopping'], ['adidas', 'cat-shopping'],
  ['lululemon', 'cat-shopping'], ['foot locker', 'cat-shopping'], ['zappos', 'cat-shopping'], ['shein', 'cat-shopping'],
  ['temu', 'cat-shopping'], ['aliexpress', 'cat-shopping'], ['wayfair', 'cat-shopping'], ['overstock', 'cat-shopping'],
  ['ikea', 'cat-shopping'], ["lowe's", 'cat-shopping'], ['lowes', 'cat-shopping'], ['bed bath', 'cat-shopping'],
  ['crate & barrel', 'cat-shopping'], ['pottery barn', 'cat-shopping'], ['williams-sonoma', 'cat-shopping'], ['apple store', 'cat-shopping'],
  ['apple.com', 'cat-shopping'], ['microsoft', 'cat-shopping'], ['dell', 'cat-shopping'], ['newegg', 'cat-shopping'],
  ['b&h photo', 'cat-shopping'], ['gamestop', 'cat-shopping'], ['staples', 'cat-shopping'], ['office depot', 'cat-shopping'],
  ['michaels', 'cat-shopping'], ['hobby lobby', 'cat-shopping'], ['joann', 'cat-shopping'], ['petco', 'cat-shopping'],
  ['petsmart', 'cat-shopping'], ['chewy', 'cat-shopping'], ['barnes & noble', 'cat-shopping'], ['walgreens.com', 'cat-shopping'],
  ["dick's sporting", 'cat-shopping'], ['rei ', 'cat-shopping'], ['bass pro', 'cat-shopping'], ['cabela', 'cat-shopping'],
  ['tractor supply', 'cat-shopping'], ['costco whse', 'cat-shopping'], ["sam's", 'cat-shopping'], ['dollar store', 'cat-shopping'],
  ['paypal *', 'cat-shopping'], ['shopify', 'cat-shopping'], ['amazon mktpl', 'cat-shopping'], ['amazon.com', 'cat-shopping'],
  ['amzn mktp', 'cat-shopping'], ['netflix.com', 'cat-subscriptions'], ['hbo max', 'cat-subscriptions'], ['max.com', 'cat-subscriptions'],
  ['paramount+', 'cat-subscriptions'], ['peacock', 'cat-subscriptions'], ['apple tv', 'cat-subscriptions'],
  ['apple music', 'cat-subscriptions'], ['audible', 'cat-subscriptions'], ['kindle unlimited', 'cat-subscriptions'],
  ['nytimes', 'cat-subscriptions'], ['new york times', 'cat-subscriptions'], ['wsj', 'cat-subscriptions'],
  ['washington post', 'cat-subscriptions'], ['substack', 'cat-subscriptions'],
  ['dropbox', 'cat-subscriptions'], ['google storage', 'cat-subscriptions'], ['google one', 'cat-subscriptions'],
  ['microsoft 365', 'cat-subscriptions'], ['office 365', 'cat-subscriptions'], ['adobe', 'cat-subscriptions'], ['canva', 'cat-subscriptions'],
  ['notion', 'cat-subscriptions'], ['chatgpt', 'cat-subscriptions'], ['openai', 'cat-subscriptions'], ['anthropic', 'cat-subscriptions'],
  ['claude.ai', 'cat-subscriptions'], ['github', 'cat-subscriptions'], ['1password', 'cat-subscriptions'], ['lastpass', 'cat-subscriptions'],
  ['nordvpn', 'cat-subscriptions'], ['expressvpn', 'cat-subscriptions'], ['duolingo', 'cat-subscriptions'], ['headspace', 'cat-subscriptions'],
  ['calm.com', 'cat-subscriptions'], ['siriusxm', 'cat-subscriptions'], ['pandora', 'cat-subscriptions'], ['tidal', 'cat-subscriptions'],
  ['crunchyroll', 'cat-subscriptions'], ['playstation network', 'cat-subscriptions'], ['xbox live', 'cat-subscriptions'],
  ['nintendo', 'cat-subscriptions'], ['twitch', 'cat-subscriptions'], ['onlyfans', 'cat-subscriptions'],
  ['linkedin premium', 'cat-subscriptions'], ['match.com', 'cat-subscriptions'], ['tinder', 'cat-subscriptions'],
  ['bumble', 'cat-subscriptions'], ['hinge', 'cat-subscriptions'], ['sprint', 'cat-phone-internet'],
  ['cricket wireless', 'cat-phone-internet'], ['boost mobile', 'cat-phone-internet'], ['metro by t-mobile', 'cat-phone-internet'],
  ['mint mobile', 'cat-phone-internet'], ['visible', 'cat-phone-internet'], ['google fi', 'cat-phone-internet'],
  ['us cellular', 'cat-phone-internet'], ['cox comm', 'cat-phone-internet'], ['optimum', 'cat-phone-internet'],
  ['frontier comm', 'cat-phone-internet'], ['centurylink', 'cat-phone-internet'], ['earthlink', 'cat-phone-internet'],
  ['starlink', 'cat-phone-internet'], ['ting', 'cat-phone-internet'], ['pge', 'cat-utilities'], ['sce ', 'cat-utilities'],
  ['socalgas', 'cat-utilities'], ['sdge', 'cat-utilities'], ['national grid', 'cat-utilities'], ['eversource', 'cat-utilities'],
  ['dominion energy', 'cat-utilities'], ['xcel energy', 'cat-utilities'], ['georgia power', 'cat-utilities'], ['fpl ', 'cat-utilities'],
  ['florida power', 'cat-utilities'], ['entergy', 'cat-utilities'], ['ameren', 'cat-utilities'], ['dte energy', 'cat-utilities'],
  ['consumers energy', 'cat-utilities'], ['peco', 'cat-utilities'], ['pseg', 'cat-utilities'], ['comed', 'cat-utilities'],
  ['water dept', 'cat-utilities'], ['water district', 'cat-utilities'], ['sewer', 'cat-utilities'], ['waste management', 'cat-utilities'],
  ['republic services', 'cat-utilities'], ['trash', 'cat-utilities'], ['liberty mutual', 'cat-insurance'], ['farmers ins', 'cat-insurance'],
  ['nationwide', 'cat-insurance'], ['usaa ins', 'cat-insurance'], ['travelers', 'cat-insurance'], ['metlife', 'cat-insurance'],
  ['prudential', 'cat-insurance'], ['aetna', 'cat-insurance'], ['cigna', 'cat-insurance'], ['humana', 'cat-insurance'],
  ['blue cross', 'cat-insurance'], ['bcbs', 'cat-insurance'], ['kaiser', 'cat-insurance'], ['oscar health', 'cat-insurance'],
  ['root ins', 'cat-insurance'], ['rite aid', 'cat-health'], ['duane reade', 'cat-health'], ['one medical', 'cat-health'],
  ['labcorp', 'cat-health'], ['quest diagnostics', 'cat-health'], ['urgent care', 'cat-health'], ['hospital', 'cat-health'],
  ['clinic', 'cat-health'], ['physician', 'cat-health'], ['doctor', 'cat-health'], ['dds', 'cat-health'], ['orthodont', 'cat-health'],
  ['optometr', 'cat-health'], ['lenscrafters', 'cat-health'], ['warby parker', 'cat-health'], ['zocdoc', 'cat-health'],
  ['teladoc', 'cat-health'], ['goodrx', 'cat-health'], ['24 hour fitness', 'cat-health'], ['la fitness', 'cat-health'],
  ['orangetheory', 'cat-health'], ['soulcycle', 'cat-health'], ['classpass', 'cat-health'], ['ymca', 'cat-health'],
  ['lifetime fitness', 'cat-health'], ['anytime fitness', 'cat-health'], ["gold's gym", 'cat-health'], ['yoga', 'cat-health'],
  ['pilates', 'cat-health'], ['massage', 'cat-health'], ['spa ', 'cat-health'], ['nail', 'cat-health'], ['hair', 'cat-health'],
  ['great clips', 'cat-health'], ['supercuts', 'cat-health'], ['spotify', 'cat-entertainment'], ['disney', 'cat-entertainment'],
  ['regal', 'cat-entertainment'], ['cinemark', 'cat-entertainment'], ['fandango', 'cat-entertainment'], ['stubhub', 'cat-entertainment'],
  ['seatgeek', 'cat-entertainment'], ['eventbrite', 'cat-entertainment'], ['live nation', 'cat-entertainment'],
  ['axs.com', 'cat-entertainment'], ['bowling', 'cat-entertainment'], ['topgolf', 'cat-entertainment'], ['dave & buster', 'cat-entertainment'],
  ['museum', 'cat-entertainment'], ['zoo', 'cat-entertainment'], ['theater', 'cat-entertainment'], ['theatre', 'cat-entertainment'],
  ['concert', 'cat-entertainment'], ['playstation', 'cat-entertainment'], ['xbox', 'cat-entertainment'], ['steam games', 'cat-entertainment'],
  ['epic games', 'cat-entertainment'], ['app store', 'cat-entertainment'], ['google play', 'cat-entertainment'],
  ['itunes', 'cat-entertainment'], ['golf', 'cat-entertainment'], ['american air', 'cat-travel'], ['aa.com', 'cat-travel'],
  ['jetblue', 'cat-travel'], ['alaska air', 'cat-travel'], ['spirit air', 'cat-travel'], ['frontier air', 'cat-travel'],
  ['hawaiian air', 'cat-travel'], ['british airways', 'cat-travel'], ['lufthansa', 'cat-travel'], ['air france', 'cat-travel'],
  ['klm', 'cat-travel'], ['iberia', 'cat-travel'], ['vueling', 'cat-travel'], ['ryanair', 'cat-travel'], ['easyjet', 'cat-travel'],
  ['emirates', 'cat-travel'], ['qatar', 'cat-travel'], ['turkish airlines', 'cat-travel'], ['tap air', 'cat-travel'],
  ['norwegian', 'cat-travel'], ['booking.com', 'cat-travel'], ['hotels.com', 'cat-travel'], ['vrbo', 'cat-travel'],
  ['priceline', 'cat-travel'], ['kayak', 'cat-travel'], ['trip.com', 'cat-travel'], ['agoda', 'cat-travel'], ['hostel', 'cat-travel'],
  ['hyatt', 'cat-travel'], ['ihg', 'cat-travel'], ['holiday inn', 'cat-travel'], ['sheraton', 'cat-travel'], ['westin', 'cat-travel'],
  ['best western', 'cat-travel'], ['motel', 'cat-travel'], ['hertz', 'cat-travel'], ['avis', 'cat-travel'], ['enterprise rent', 'cat-travel'],
  ['budget rent', 'cat-travel'], ['national car', 'cat-travel'], ['alamo', 'cat-travel'], ['sixt', 'cat-travel'], ['europcar', 'cat-travel'],
  ['turo', 'cat-travel'], ['tsa precheck', 'cat-travel'], ['global entry', 'cat-travel'], ['airport', 'cat-travel'],
  ['duty free', 'cat-travel'], ['red cross', 'cat-gifts'], ['unicef', 'cat-gifts'], ['salvation army', 'cat-gifts'], ['goodwill', 'cat-gifts'],
  ['st jude', 'cat-gifts'], ['wikimedia', 'cat-gifts'], ['doctors without', 'cat-gifts'], ['charity', 'cat-gifts'], ['church', 'cat-gifts'],
  ['tithe', 'cat-gifts'], ['1-800-flowers', 'cat-gifts'], ['edible arrangements', 'cat-gifts'], ['sofi loan', 'cat-loans'],
  ['lending club', 'cat-loans'], ['upstart', 'cat-loans'], ['affirm', 'cat-loans'], ['klarna', 'cat-loans'], ['afterpay', 'cat-loans'],
  ['car payment', 'cat-loans'], ['toyota financial', 'cat-loans'], ['honda financial', 'cat-loans'], ['ford credit', 'cat-loans'],
  ['ally auto', 'cat-loans'], ['capital one auto', 'cat-loans'], ['mohela', 'cat-loans'], ['aidvantage', 'cat-loans'],
  ['great lakes', 'cat-loans'], ['fedloan', 'cat-loans'], ['mortgage pmt', 'cat-loans'], ['monthly service fee', 'cat-fees'],
  ['maintenance fee', 'cat-fees'], ['wire fee', 'cat-fees'], ['returned item', 'cat-fees'], ['nsf fee', 'cat-fees'],
  ['cash advance fee', 'cat-fees'], ['balance transfer fee', 'cat-fees'], ['foreign exchange fee', 'cat-fees'],
];

/**
 * Spanish (Spain) and Mexican merchants and statement wording. Written without accents:
 * descriptions are folded (accents removed) before matching. Transfers first, as above.
 */
export const BUILTIN_KEYWORDS_ES_MX: [string, ID][] = [
  ['traspaso a tarjeta', 'cat-card-payment'], ['pago tarjeta', 'cat-card-payment'], ['pago a tarjeta', 'cat-card-payment'], ['pago recibido', 'cat-card-payment'],
  ['pago de tarjeta', 'cat-card-payment'], ['su pago', 'cat-card-payment'], ['liquidacion tarjeta', 'cat-card-payment'],
  ['traspaso', 'cat-transfer'], ['transferencia', 'cat-transfer'], ['spei enviado', 'cat-transfer'], ['retiro cajero', 'cat-transfer'], ['reintegro cajero', 'cat-transfer'],
  ['nomina', 'cat-income'], ['spei recibido', 'cat-income'], ['abono de sueldo', 'cat-income'], ['sueldo', 'cat-income'],
  ['intereses', 'cat-interest'], ['interes ordinario', 'cat-interest'],
  ['comision', 'cat-fees'], ['iva comision', 'cat-fees'], ['anualidad', 'cat-fees'],
  ['alquiler', 'cat-rent'], ['arrendamiento', 'cat-rent'], ['hipoteca', 'cat-rent'], ['renta depto', 'cat-rent'], ['pago de renta', 'cat-rent'],
  ['iberdrola', 'cat-utilities'], ['endesa', 'cat-utilities'], ['naturgy', 'cat-utilities'], ['repsol luz', 'cat-utilities'],
  ['cfe', 'cat-utilities'], ['canal de isabel', 'cat-utilities'], ['aguas de', 'cat-utilities'], ['sacmex', 'cat-utilities'], ['gas natural', 'cat-utilities'],
  ['telcel', 'cat-phone-internet'], ['telmex', 'cat-phone-internet'], ['izzi', 'cat-phone-internet'], ['totalplay', 'cat-phone-internet'],
  ['megacable', 'cat-phone-internet'], ['movistar', 'cat-phone-internet'], ['vodafone', 'cat-phone-internet'], ['orange', 'cat-phone-internet'],
  ['masmovil', 'cat-phone-internet'], ['yoigo', 'cat-phone-internet'], ['digi spain', 'cat-phone-internet'], ['bait', 'cat-phone-internet'],
  ['seguro', 'cat-insurance'], ['mapfre', 'cat-insurance'], ['mutua', 'cat-insurance'], ['gnp', 'cat-insurance'], ['qualitas', 'cat-insurance'], ['axa', 'cat-insurance'],
  ['mercadona', 'cat-groceries'], ['carrefour', 'cat-groceries'], ['lidl', 'cat-groceries'], ['eroski', 'cat-groceries'], ['alcampo', 'cat-groceries'],
  ['supermercado', 'cat-groceries'], ['hipercor', 'cat-groceries'], ['ahorramas', 'cat-groceries'],
  ['soriana', 'cat-groceries'], ['chedraui', 'cat-groceries'], ['bodega aurrera', 'cat-groceries'], ['la comer', 'cat-groceries'],
  ['superama', 'cat-groceries'], ['heb', 'cat-groceries'], ['city market', 'cat-groceries'], ['sams club', 'cat-groceries'], ["sam's", 'cat-groceries'],
  ['oxxo gas', 'cat-transport'], ['pemex', 'cat-transport'], ['gasolinera', 'cat-transport'], ['gasolina', 'cat-transport'], ['cepsa', 'cat-transport'],
  ['repsol', 'cat-transport'], ['galp', 'cat-transport'], ['renfe', 'cat-transport'], ['cabify', 'cat-transport'], ['didi', 'cat-transport'],
  ['metro de', 'cat-transport'], ['peaje', 'cat-transport'], ['caseta', 'cat-transport'], ['iave', 'cat-transport'], ['estacionamiento', 'cat-transport'], ['aparcamiento', 'cat-transport'],
  ['oxxo', 'cat-groceries'], ['7-eleven', 'cat-groceries'],
  ['restaurante', 'cat-dining'], ['cafeteria', 'cat-dining'], ['rappi', 'cat-dining'], ['glovo', 'cat-dining'], ['just eat', 'cat-dining'],
  ['telepizza', 'cat-dining'], ['vips', 'cat-dining'], ['taqueria', 'cat-dining'], ['tacos', 'cat-dining'], ['bar ', 'cat-dining'],
  ['el corte ingles', 'cat-shopping'], ['zara', 'cat-shopping'], ['primark', 'cat-shopping'], ['mercado libre', 'cat-shopping'], ['mercadolibre', 'cat-shopping'],
  ['mercadopago', 'cat-shopping'], ['liverpool', 'cat-shopping'], ['coppel', 'cat-shopping'], ['sears', 'cat-shopping'], ['wal mart', 'cat-shopping'],
  ['walmart', 'cat-shopping'], ['elektra', 'cat-shopping'], ['ikea', 'cat-shopping'], ['decathlon', 'cat-shopping'], ['fnac', 'cat-shopping'], ['mediamarkt', 'cat-shopping'],
  ['cinepolis', 'cat-entertainment'], ['cinemex', 'cat-entertainment'], ['cines', 'cat-entertainment'], ['ticketmaster', 'cat-entertainment'],
  ['farmacia', 'cat-health'], ['farmacias', 'cat-health'], ['similares', 'cat-health'], ['clinica', 'cat-health'], ['hospital', 'cat-health'], ['dentista', 'cat-health'],
  ['vuelo', 'cat-travel'], ['iberia', 'cat-travel'], ['vueling', 'cat-travel'], ['ryanair', 'cat-travel'], ['aeromexico', 'cat-travel'],
  ['volaris', 'cat-travel'], ['viva aerobus', 'cat-travel'], ['ado ', 'cat-travel'], ['hotel', 'cat-travel'], ['booking', 'cat-travel'],
  ['gimnasio', 'cat-health'], ['smart fit', 'cat-health'], ['basic-fit', 'cat-health'], ['sports world', 'cat-health'],
  ['peluqueria', 'cat-health'], ['barberia', 'cat-health'], ['estetica', 'cat-health'],
  ['donativo', 'cat-gifts'], ['donacion', 'cat-gifts'], ['cruz roja', 'cat-gifts'],
  // More Spanish and Mexican merchants (Dec 2026).
  ['100 montaditos', 'cat-dining'], ['telepizza', 'cat-dining'], ['dominos', 'cat-dining'], ['burger king', 'cat-dining'],
  ['mcdonalds', 'cat-dining'], ['kfc', 'cat-dining'], ['taco bell', 'cat-dining'], ['goiko', 'cat-dining'], ['vips', 'cat-dining'],
  ['ginos', 'cat-dining'], ["foster's", 'cat-dining'], ['lizarran', 'cat-dining'], ['cerveceria', 'cat-dining'], ['taberna', 'cat-dining'],
  ['meson', 'cat-dining'], ['asador', 'cat-dining'], ['pizzeria', 'cat-dining'], ['heladeria', 'cat-dining'], ['pasteleria', 'cat-dining'],
  ['panaderia', 'cat-dining'], ['churreria', 'cat-dining'], ['cafe', 'cat-dining'], ['bocateria', 'cat-dining'], ['horno', 'cat-dining'],
  ['tasca', 'cat-dining'], ['uber eats', 'cat-dining'], ['deliveroo', 'cat-dining'], ['glovo', 'cat-dining'], ['just eat', 'cat-dining'],
  ['starbucks', 'cat-dining'], ['tim hortons', 'cat-dining'], ['costa coffee', 'cat-dining'], ['cien montaditos', 'cat-dining'],
  ['rodilla', 'cat-dining'], ['pans & company', 'cat-dining'], ['sushi', 'cat-dining'], ['wok', 'cat-dining'], ['kebab', 'cat-dining'],
  ['tapas', 'cat-dining'], ['dia ', 'cat-groceries'], ['dia%', 'cat-groceries'], ['supermercados dia', 'cat-groceries'],
  ['consum coop', 'cat-groceries'], ['supermercados consum', 'cat-groceries'], ['bonpreu', 'cat-groceries'], ['condis', 'cat-groceries'], ['gadis', 'cat-groceries'],
  ['froiz', 'cat-groceries'], ['mas y mas', 'cat-groceries'], ['hiper usera', 'cat-groceries'], ['el corte ingles super', 'cat-groceries'],
  ['supercor', 'cat-groceries'], ['aldi', 'cat-groceries'], ['lidl', 'cat-groceries'], ['spar', 'cat-groceries'], ['caprabo', 'cat-groceries'],
  ['simply', 'cat-groceries'], ['coviran', 'cat-groceries'], ['bm supermercados', 'cat-groceries'], ['family cash', 'cat-groceries'],
  ['ametller', 'cat-groceries'], ['fruteria', 'cat-groceries'], ['carniceria', 'cat-groceries'], ['pescaderia', 'cat-groceries'],
  ['mercado de', 'cat-groceries'], ['casa ametller', 'cat-groceries'], ['walmart super', 'cat-groceries'], ['bodega aurrera', 'cat-groceries'],
  ['soriana', 'cat-groceries'], ['chedraui', 'cat-groceries'], ['la comer', 'cat-groceries'], ['fresko', 'cat-groceries'],
  ['smart & final', 'cat-groceries'], ['costco', 'cat-groceries'], ['bp ', 'cat-transport'], ['shell', 'cat-transport'],
  ['cepsa', 'cat-transport'], ['repsol', 'cat-transport'], ['galp', 'cat-transport'], ['petronor', 'cat-transport'],
  ['ballenoil', 'cat-transport'], ['plenoil', 'cat-transport'], ['petroprix', 'cat-transport'], ['moeve', 'cat-transport'],
  ['taxi', 'cat-transport'], ['free now', 'cat-transport'], ['freenow', 'cat-transport'], ['bolt', 'cat-transport'], ['uber', 'cat-transport'],
  ['cabify', 'cat-transport'], ['blablacar', 'cat-transport'], ['alsa', 'cat-transport'], ['avanza', 'cat-transport'],
  ['emt ', 'cat-transport'], ['tmb ', 'cat-transport'], ['metro madrid', 'cat-transport'], ['metro bilbao', 'cat-transport'],
  ['rodalies', 'cat-transport'], ['cercanias', 'cat-transport'], ['ouigo', 'cat-transport'], ['iryo', 'cat-transport'],
  ['renfe', 'cat-transport'], ['bicing', 'cat-transport'], ['bicimad', 'cat-transport'], ['parking', 'cat-transport'],
  ['telpark', 'cat-transport'], ['empark', 'cat-transport'], ['autopista', 'cat-transport'], ['abertis', 'cat-transport'],
  ['itv ', 'cat-transport'], ['via-t', 'cat-transport'], ['dgt', 'cat-transport'], ['taller', 'cat-transport'], ['zara', 'cat-shopping'],
  ['pull&bear', 'cat-shopping'], ['bershka', 'cat-shopping'], ['stradivarius', 'cat-shopping'], ['massimo dutti', 'cat-shopping'],
  ['oysho', 'cat-shopping'], ['mango', 'cat-shopping'], ['primark', 'cat-shopping'], ['h&m', 'cat-shopping'], ['uniqlo', 'cat-shopping'],
  ['decathlon', 'cat-shopping'], ['el corte ingles', 'cat-shopping'], ['fnac', 'cat-shopping'], ['mediamarkt', 'cat-shopping'],
  ['media markt', 'cat-shopping'], ['pccomponentes', 'cat-shopping'], ['worten', 'cat-shopping'], ['leroy merlin', 'cat-shopping'],
  ['bricomart', 'cat-shopping'], ['ikea', 'cat-shopping'], ['tiger', 'cat-shopping'], ['flying tiger', 'cat-shopping'],
  ['muji', 'cat-shopping'], ['druni', 'cat-shopping'], ['primor', 'cat-shopping'], ['sephora', 'cat-shopping'], ['douglas', 'cat-shopping'],
  ['kiko', 'cat-shopping'], ['amazon', 'cat-shopping'], ['aliexpress', 'cat-shopping'], ['shein', 'cat-shopping'], ['temu', 'cat-shopping'],
  ['vinted', 'cat-shopping'], ['wallapop', 'cat-shopping'], ['miravia', 'cat-shopping'], 
  ['normal ', 'cat-shopping'], ['casa del libro', 'cat-shopping'], ['carrefour online', 'cat-shopping'], ['liverpool', 'cat-shopping'],
  ['sanborns', 'cat-shopping'], ['coppel', 'cat-shopping'], ['suburbia', 'cat-shopping'], ['palacio de hierro', 'cat-shopping'],
  ['netflix', 'cat-subscriptions'], ['spotify', 'cat-subscriptions'], ['hbo', 'cat-subscriptions'], 
  ['disney', 'cat-subscriptions'], ['movistar plus', 'cat-subscriptions'], ['dazn', 'cat-subscriptions'], ['filmin', 'cat-subscriptions'],
  ['atresplayer', 'cat-subscriptions'], ['prime video', 'cat-subscriptions'], ['apple.com', 'cat-subscriptions'],
  ['icloud', 'cat-subscriptions'], ['google one', 'cat-subscriptions'], ['youtube', 'cat-subscriptions'],
  ['amazon prime', 'cat-subscriptions'], ['audible', 'cat-subscriptions'], ['storytel', 'cat-subscriptions'],
  ['crunchyroll', 'cat-subscriptions'], ['canva', 'cat-subscriptions'], ['chatgpt', 'cat-subscriptions'], ['jazztel', 'cat-phone-internet'],
  ['pepephone', 'cat-phone-internet'], ['lowi', 'cat-phone-internet'], ['simyo', 'cat-phone-internet'], 
  ['finetwork', 'cat-phone-internet'], ['euskaltel', 'cat-phone-internet'], ['telecable', 'cat-phone-internet'],
  ['r cable', 'cat-phone-internet'], ['adamo', 'cat-phone-internet'], ['avatel', 'cat-phone-internet'], ['lycamobile', 'cat-phone-internet'],
  ['lebara', 'cat-phone-internet'], ['at&t mexico', 'cat-phone-internet'], ['movistar mx', 'cat-phone-internet'],
  ['telcel', 'cat-phone-internet'], ['iberdrola', 'cat-utilities'], ['endesa', 'cat-utilities'], ['naturgy', 'cat-utilities'],
  ['holaluz', 'cat-utilities'], ['totalenergies', 'cat-utilities'], ['octopus energy', 'cat-utilities'],
  ['repsol electricidad', 'cat-utilities'], ['edp ', 'cat-utilities'], ['canal de isabel', 'cat-utilities'],
  ['aigues de barcelona', 'cat-utilities'], ['emasesa', 'cat-utilities'], ['aguas de valencia', 'cat-utilities'], ['emaya', 'cat-utilities'],
  ['ayuntamiento', 'cat-utilities'], ['ibi ', 'cat-utilities'], ['tasa basura', 'cat-utilities'],
  ['comunidad de propietarios', 'cat-utilities'], ['cfe ', 'cat-utilities'], ['naturgy mx', 'cat-utilities'], ['mapfre', 'cat-insurance'],
  ['mutua madrilena', 'cat-insurance'], ['linea directa', 'cat-insurance'], ['allianz', 'cat-insurance'], ['generali', 'cat-insurance'],
  ['axa', 'cat-insurance'], ['sanitas', 'cat-insurance'], ['adeslas', 'cat-insurance'], ['asisa', 'cat-insurance'], ['dkv', 'cat-insurance'],
  ['cigna', 'cat-insurance'], ['ocaso', 'cat-insurance'], ['santalucia', 'cat-insurance'], ['zurich', 'cat-insurance'],
  ['reale', 'cat-insurance'], ['verti', 'cat-insurance'], ['qualitas', 'cat-insurance'], ['gnp', 'cat-insurance'],
  ['metlife', 'cat-insurance'], ['farmacia', 'cat-health'], ['parafarmacia', 'cat-health'], ['clinica', 'cat-health'],
  ['hospital', 'cat-health'], ['quiron', 'cat-health'], ['vithas', 'cat-health'], ['hm hospitales', 'cat-health'], ['dentista', 'cat-health'],
  ['dental', 'cat-health'], ['optica', 'cat-health'], ['opticalia', 'cat-health'], ['general optica', 'cat-health'],
  ['multiopticas', 'cat-health'], ['fisioterapia', 'cat-health'], ['podologo', 'cat-health'], ['psicologo', 'cat-health'],
  ['gimnasio', 'cat-health'], ['gym', 'cat-health'], ['basic-fit', 'cat-health'], ['basic fit', 'cat-health'], ['mcfit', 'cat-health'],
  ['anytime fitness', 'cat-health'], ['altafit', 'cat-health'], ['vivagym', 'cat-health'], ['go fit', 'cat-health'],
  ['dreamfit', 'cat-health'], ['holmes place', 'cat-health'], ['crossfit', 'cat-health'], ['yoga', 'cat-health'], ['pilates', 'cat-health'],
  ['peluqueria', 'cat-health'], ['barberia', 'cat-health'], ['estetica', 'cat-health'], ['manicura', 'cat-health'], ['spa ', 'cat-health'],
  ['masaje', 'cat-health'], ['cines', 'cat-entertainment'], ['yelmo', 'cat-entertainment'], ['kinepolis', 'cat-entertainment'],
  ['cinesa', 'cat-entertainment'], ['ocine', 'cat-entertainment'], ['entradas', 'cat-entertainment'], ['ticketmaster', 'cat-entertainment'],
  ['eventbrite', 'cat-entertainment'], ['atrapalo', 'cat-entertainment'], ['fever', 'cat-entertainment'], ['teatro', 'cat-entertainment'],
  ['museo', 'cat-entertainment'], ['concierto', 'cat-entertainment'], ['discoteca', 'cat-entertainment'], ['sala ', 'cat-entertainment'],
  ['bolera', 'cat-entertainment'], ['parque de atracciones', 'cat-entertainment'], ['portaventura', 'cat-entertainment'],
  ['parque warner', 'cat-entertainment'], ['steam', 'cat-entertainment'], ['playstation', 'cat-entertainment'],
  ['nintendo', 'cat-entertainment'], ['xbox', 'cat-entertainment'], ['loterias', 'cat-entertainment'], ['apuestas', 'cat-entertainment'],
  ['iberia', 'cat-travel'], ['vueling', 'cat-travel'], ['ryanair', 'cat-travel'], ['air europa', 'cat-travel'], ['volotea', 'cat-travel'],
  ['binter', 'cat-travel'], ['easyjet', 'cat-travel'], ['booking', 'cat-travel'], ['airbnb', 'cat-travel'], ['expedia', 'cat-travel'],
  ['edreams', 'cat-travel'], ['rumbo', 'cat-travel'], ['logitravel', 'cat-travel'], ['hotel', 'cat-travel'], ['hostal', 'cat-travel'],
  ['parador', 'cat-travel'], ['melia', 'cat-travel'], ['nh hotel', 'cat-travel'], ['barcelo', 'cat-travel'], ['riu', 'cat-travel'],
  ['iberostar', 'cat-travel'], ['eurostars', 'cat-travel'], ['hertz', 'cat-travel'], ['avis', 'cat-travel'], ['europcar', 'cat-travel'],
  ['sixt', 'cat-travel'], ['goldcar', 'cat-travel'], ['enterprise', 'cat-travel'], ['aeropuerto', 'cat-travel'], ['aena', 'cat-travel'],
  ['duty free', 'cat-travel'], ['trainline', 'cat-travel'], ['omio', 'cat-travel'], ['cruz roja', 'cat-gifts'], ['caritas', 'cat-gifts'],
  ['unicef', 'cat-gifts'], ['medicos sin fronteras', 'cat-gifts'], ['acnur', 'cat-gifts'], ['save the children', 'cat-gifts'],
  ['greenpeace', 'cat-gifts'], ['oxfam', 'cat-gifts'], ['ong ', 'cat-gifts'], ['parroquia', 'cat-gifts'], ['donativo', 'cat-gifts'],
  ['regalo', 'cat-gifts'], ['interflora', 'cat-gifts'], ['floristeria', 'cat-gifts'], ['comision mantenimiento', 'cat-fees'],
  ['comision por', 'cat-fees'], ['cuota tarjeta', 'cat-fees'], ['cuota anual', 'cat-fees'], ['descubierto', 'cat-fees'],
  ['reclamacion posiciones', 'cat-fees'],
];

/**
 * Normalize a bank description so the same merchant matches across statements:
 * "POS DEBIT 12/03 STARBUCKS STORE #1234 SEATTLE WA" -> "starbucks store seattle wa".
 */
export function normalizeMerchant(description: string): string {
  return ` ${description.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()} `
    .replace(/\b(pos|debit|credit|card|purchase|recurring|preauthorized|checkcard|visa|mc|ach|withdrawal|web id|ppd id|ccd id|compra|compras|tarj\.?|en comercio|recibo)\b/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ') // embedded dates
    .replace(/#\s?\d+/g, ' ') // store numbers
    .replace(/\b[x*]{2,}\d+\b/g, ' ') // masked card numbers
    .replace(/\b\d{4,}\b/g, ' ') // long reference numbers
    .replace(/\s+/g, ' ')
    .trim();
}

function matches(normDesc: string, needle: string): boolean {
  const n = needle.toLowerCase().trim();
  if (!n) return false;
  // Whole-word-ish match for short keywords so "rent" does not hit "parent" or "current".
  if (n.length <= 4 && /^[a-z]+$/.test(n)) return new RegExp(`(^|[^a-z])${n}([^a-z]|$)`).test(normDesc);
  return normDesc.includes(n);
}

export interface CategoryGuess {
  categoryId: ID;
  /** 'file' = a category name given in an imported CSV file. */
  basis: 'user-rule' | 'keyword' | 'sign' | 'default' | 'file';
  ruleId?: ID;
}

/**
 * Pick a category. Order: the user's own rules (most specific/longest first), built-in keywords,
 * then a fallback by sign (money in -> Income, money out -> Other).
 */
export function categorize(
  description: string,
  amount: number,
  userRules: CategoryRule[],
  validCategoryIds?: Set<ID>,
): CategoryGuess {
  const norm = normalizeMerchant(description);
  const ok = (id: ID) => !validCategoryIds || validCategoryIds.has(id);
  const sortedRules = [...userRules].sort((a, b) => b.match.length - a.match.length);
  for (const r of sortedRules) {
    if (ok(r.categoryId) && matches(norm, normalizeMerchant(r.match) || r.match.toLowerCase())) {
      return { categoryId: r.categoryId, basis: 'user-rule', ruleId: r.id };
    }
  }
  for (const [kw, cat] of [...BUILTIN_KEYWORDS, ...BUILTIN_KEYWORDS_ES_MX]) {
    if (!ok(cat)) continue;
    // Income keywords only make sense for money in; skip them for money out.
    if (cat === 'cat-income' && amount < 0) continue;
    if (matches(norm, kw)) return { categoryId: cat, basis: 'keyword' };
  }
  if (amount > 0 && ok('cat-income')) return { categoryId: 'cat-income', basis: 'sign' };
  return { categoryId: UNCATEGORIZED_ID, basis: 'default' };
}

/**
 * Suggest the text a "remember this" rule should match, from a transaction description.
 * Takes the first two meaningful words of the normalized merchant, e.g. "trader joe".
 */
export function suggestRuleText(description: string): string {
  const words = normalizeMerchant(description).split(' ').filter((w) => w.length > 1 && !/^\d+$/.test(w));
  return words.slice(0, 2).join(' ');
}

export interface RecategorizeResult {
  /** Transactions whose category changed, with new values. Save these. */
  changed: Transaction[];
  /** New or updated rule to save, when remember was requested. */
  rule?: CategoryRule;
}

/**
 * The user moved one transaction to a different category.
 * - Always changes that transaction.
 * - With applyToSimilar, also moves other transactions with the same merchant text,
 *   except ones the user already moved by hand (tracked by `manuallySet`).
 * - With remember, returns a rule so future imports land in the right place.
 */
export function recategorize(
  all: Transaction[],
  txId: ID,
  newCategoryId: ID,
  opts: {
    applyToSimilar?: boolean;
    remember?: boolean;
    /** Text to match for "similar". Defaults to suggestRuleText(description). */
    matchText?: string;
    existingRules?: CategoryRule[];
    manuallySet?: Set<ID>;
    newId: () => ID;
    now?: string;
  },
): RecategorizeResult {
  const now = opts.now ?? new Date().toISOString();
  const target = all.find((t) => t.id === txId);
  if (!target) throw new Error(`Transaction ${txId} not found`);
  const matchText = (opts.matchText ?? suggestRuleText(target.description)).toLowerCase().trim();
  const changed: Transaction[] = [];
  for (const t of all) {
    const isTarget = t.id === txId;
    const similar = !isTarget && opts.applyToSimilar && matchText !== '' &&
      !opts.manuallySet?.has(t.id) && matches(normalizeMerchant(t.description), matchText);
    if ((isTarget || similar) && t.categoryId !== newCategoryId) {
      changed.push({ ...t, categoryId: newCategoryId, updatedAt: now });
    }
  }
  let rule: CategoryRule | undefined;
  if (opts.remember && matchText) {
    const existing = opts.existingRules?.find((r) => r.match.toLowerCase().trim() === matchText);
    rule = existing ? { ...existing, categoryId: newCategoryId } : { id: opts.newId(), match: matchText, categoryId: newCategoryId };
  }
  return { changed, rule };
}
