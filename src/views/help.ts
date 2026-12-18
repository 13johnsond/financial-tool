/**
 * Help: a short how-to guide, one collapsible section per task.
 * Keep each step short and name buttons exactly as they appear in the app.
 * When a feature changes (for example statement import), update its section here too.
 */
import type { FeatureModule } from '../lib/module';
import { fill, h } from '../lib/dom';
import { t } from '../lib/i18n';
import { APP_NAME } from '../lib/brand';
import { isIOS, isStandalone } from '../lib/install';

interface Topic {
  id: string;
  title: string;
  intro?: string;
  /** Numbered steps. */
  steps?: string[];
  /** Bullet points. */
  points?: string[];
  note?: string;
  /** A button that opens the screen being described. */
  link?: { label: string; view: string };
}

function topics(): Topic[] {
  return [
    {
      id: 'install-iphone',
      title: t('Install on iPhone'),
      steps: [
        t('Open the app’s link in Safari.'),
        t('Tap the Share button (square with an arrow).'),
        t('Choose “Add to Home Screen”, then Add.'),
        t('From now on, open the app from its icon on your Home Screen.'),
      ],
      note: t('Installing keeps your data safer: iPhone can clear data for websites you have not opened in a while, but not for apps on your Home Screen.'),
    },
    {
      id: 'install-other',
      title: t('Install on Android or a computer'),
      points: [
        t('Android: open the link in Chrome, tap the ⋮ menu and choose “Install app” or “Add to Home screen”.'),
        t('Windows, Mac or Linux: open the link in Chrome or Edge and click the install icon at the right of the address bar.'),
        t('Mac with Safari: choose File > Add to Dock.'),
      ],
      note: t('Each phone or computer keeps its own separate copy of your data. To bring statements and changes from one to another, use Sync devices (see below).'),
    },
    {
      id: 'lock',
      title: t('Lock the app with Face ID'),
      steps: [
        t('Go to More > Settings & backup > App lock.'),
        t('Tap “Turn on passcode lock” and choose 4 to 8 numbers.'),
        t('Switch on “Unlock with Face ID” (or Touch ID / fingerprint).'),
        t('Under “Lock again”, choose how soon the app locks after you leave it.'),
      ],
      note: t('If you forget the passcode, the only way back in is to erase the app and restore a backup.'),
      link: { label: t('Open Settings'), view: 'settings' },
    },
    {
      id: 'accounts',
      title: t('Add your accounts'),
      intro: t('Importing a statement adds its account for you, so you can skip this and go straight to Import. Add accounts by hand for anything without statements.'),
      steps: [
        t('Open the Accounts tab and tap “+ Add”.'),
        t('Pick the type (checking, savings, credit card, investment, loan…), give it a name and choose its currency.'),
        t('Enter today’s balance. For credit cards, add the APR, credit limit, minimum payment and due day from your statement.'),
        t('For each credit card, open “How this card figures its minimum payment” and match it to your card agreement. Payoff plans and forecasts use it.'),
      ],
      note: t('You can have as many bank, investment and card accounts as you like, in different currencies.'),
      link: { label: t('Open Accounts'), view: 'accounts' },
    },
    {
      id: 'income',
      title: t('Add your income'),
      steps: [
        t('Open the Income tab and add each paycheck or other income.'),
        t('Enter the amount you get each time and how often you are paid.'),
        t('Choose take-home (after tax) if you can: it makes budgets and forecasts more accurate.'),
        t('If you only know your pay before tax, choose “Before tax” and enter a rough tax percent. The app uses it to estimate take-home pay.'),
        t('Easier: import a pay stub (see “Import a pay stub” below). It fills in your pay, your real tax rate and how often you are paid.'),
      ],
      link: { label: t('Open Income'), view: 'income' },
    },
    {
      id: 'import',
      title: t('Import a bank or card statement'),
      intro: t('A PDF downloaded from your bank’s website or app works best. Scanned PDFs and photos of paper statements work too.'),
      steps: [
        t('Go to More > Import. You do not need to add the account first: the app finds it from the statement, or adds it.'),
        t('For a PDF, choose the file under “PDF statements”.'),
        t('For paper, go to “Photos or scans of a paper statement” and tap “Take a photo” (or “Choose photos”). Add one photo per page with “Add another page”, then tap “Read”.'),
        t('Check the review screen: a ✓ means every amount adds up to the statement’s balances, and highlighted rows were hard to read. Tap an amount to switch money in / out, untick anything you want to skip.'),
        t('At the top of the review screen, check the account: rename a new one, or pick a different account if it is wrong.'),
        t('Tap “Save transactions”. A new account starts with the statement’s closing balance, and an existing one can be updated to it.'),
      ],
      points: [
        t('US, Spanish and Mexican statements are recognized automatically.'),
        t('The app tells bank, credit card and investment statements and pay stubs apart, and reads each one its own way. If it picked the wrong kind, change it under “This is a” at the top of the review screen.'),
        t('For photos, lay the page flat in good light and fill the screen with it.'),
        t('The first scan takes a little longer while the app gets its scan reader ready (about 7 MB, once).'),
        t('Password-protected PDFs work: the app asks for the password.'),
        t('Transactions you already imported are marked, so nothing is counted twice.'),
        t('More > Statements lists every statement you imported, by account and month, with its dates and totals. The statement file itself is not kept.'),
        t('Every saved transaction is under More > Transactions (or “All transactions” on Budget): search, filter by account, month or category, and change categories.'),
      ],
      note: t('Statements and photos are read on your device and never uploaded.'),
      link: { label: t('Open Import'), view: 'import' },
    },
    {
      id: 'import-investments',
      title: t('Import an investment statement'),
      intro: t('Brokerage accounts, 401(k)s and IRAs, Spanish investment funds and pension plans, and Mexican AFOREs.'),
      steps: [
        t('Go to More > Import and choose the statement, just like a bank statement.'),
        t('The review screen shows the account value at the start and end of the period, money put in and taken out, dividends, fees and the market gain or loss.'),
        t('Check the holdings: a ✓ means they add up to the account value.'),
        t('Tap “Save statement”. The investment account’s value is updated (or a new account is added), and its holdings are kept under Accounts.'),
      ],
      points: [
        t('Nothing from an investment statement goes into your budget: money you put in already shows on your bank statement as a transfer.'),
        t('An older statement never replaces a newer value.'),
      ],
      link: { label: t('Open Import'), view: 'import' },
    },
    {
      id: 'import-payslip',
      title: t('Import a pay stub'),
      intro: t('US pay stubs, Spanish nóminas and Mexican recibos de nómina.'),
      steps: [
        t('Go to More > Import and choose the pay stub PDF, or take a photo of a paper one.'),
        t('The review screen shows gross pay, taxes, other deductions and net pay. A ✓ means they add up.'),
        t('Check how often you are paid and which income to update (or name a new one).'),
        t('Tap “Save pay stub”. The Income screen gets your before-tax pay with your real tax rate and other deductions, so take-home pay matches the stub.'),
      ],
      points: [
        t('Your real tax rate is the taxes on the stub divided by gross pay: income tax plus social security and similar (IRPF and Seguridad Social in Spain, ISR and IMSS in Mexico).'),
        t('Retirement plan, health insurance and loan payments taken from your pay are kept apart as “other deductions”.'),
        t('Import each new pay stub to keep your income up to date. An older stub does not replace a newer one.'),
        t('Undo it under Recent imports if something went wrong: the income goes back to how it was.'),
      ],
      link: { label: t('Open Import'), view: 'import' },
    },
    {
      id: 'budget',
      title: t('Set a budget'),
      steps: [
        t('Open the Budget tab and tap “Edit budgets”.'),
        t('Enter a monthly amount for each category. Fixed costs (rent, phone, insurance) stay the same each month; variable costs (groceries, eating out) change.'),
        t('Come back any time: “Over budget” and “Room to spend” show how this month is going. Use ‹ and › to see other months.'),
      ],
      note: t('Paid on a set day? In Settings, “Budget month starts on” lets each budget month run from one payday to the next. To change what Home shows, tap “Customize Home” at the bottom of Home.'),
      link: { label: t('Open Budget'), view: 'budget' },
    },
    {
      id: 'recategorize',
      title: t('Fix a wrong category'),
      steps: [
        t('On the Budget tab, tap a category to see its transactions.'),
        t('Use the menu next to a transaction to pick the right category.'),
        t('Choose “Just this one”, or move all similar transactions and remember it for future imports.'),
      ],
      note: t('Zelle, Venmo and Bizum payments start in Transfers, which do not count as spending. If one was really a purchase or a bill, move it to a spending category.'),
    },
    {
      id: 'trends',
      title: t('See your trends'),
      intro: t('More > Trends shows how your money is moving, worked out on your device:'),
      points: [
        t('Net worth over time: what you own minus what you owe at the end of each month. The app saves your balances each month; months before that are estimated from your transactions and statements.'),
        t('Cash flow: money in next to spending, month by month.'),
        t('Spending by day of the week: darker squares are days you spent more (fixed bills like rent are left out). Tap one to see the amount.'),
        t('Card utilization: how much of each credit limit is used. Under 30% usually helps credit scores.'),
        t('Category trends: a small line for each category over 12 months, and whether this month is above or below its usual month.'),
        t('Accounts in other currencies are converted with the rates saved in the Currency converter, or left out when there is no rate.'),
      ],
      note: t('Home can show your net worth trend and your savings goals too: tap “Customize Home” to turn the cards on or off. With “Hide balances” on, charts stay hidden until you tap them.'),
      link: { label: t('Open Trends'), view: 'trends' },
    },
    {
      id: 'tools',
      title: t('Planning tools'),
      intro: t('Find these under More:'),
      points: [
        t('Forecast: your balances month by month, based on your income, bills and spending.'),
        t('Card payoff plan: how fast your cards are paid off with a monthly amount, and how much interest you save.'),
        t('Balance transfer: whether moving a card balance to a 0% offer is worth the fee.'),
        t('Card interest: how much interest a card balance costs you.'),
        t('Rent calculator: how much rent fits your income.'),
        t('Currency converter: convert between currencies with downloaded or your own rates.'),
      ],
      link: { label: t('Open More'), view: 'more' },
    },
    {
      id: 'sync',
      title: t('Sync your phone and computer'),
      intro: t('Statements you import on your computer do not appear on your phone by themselves (and the other way round), because nothing is stored online. A sync file carries them across.'),
      steps: [
        t('On the device with the new data, go to More > Sync devices.'),
        t('Type a sync passphrase (use the same one on all your devices) and tap “Save sync file”.'),
        t('iPhone: choose AirDrop to your other device, or “Save to Files” > iCloud Drive. Computer: the file goes to Downloads; AirDrop it or put it in iCloud Drive.'),
        t('On the other device, go to More > Sync devices, tap “Open sync file” and pick the file.'),
        t('Check the list of changes and tap “Add these changes”.'),
      ],
      note: t('Nothing is replaced and nothing is counted twice: new items are added, and where the same thing was changed on both devices the newest change is kept. Deletions (such as undoing an import) carry over too. To make both devices match, sync in both directions.'),
      link: { label: t('Open Sync devices'), view: 'sync' },
    },
    {
      id: 'backup',
      title: t('Back up and move to a new phone'),
      steps: [
        t('Go to More > Settings & backup.'),
        t('Type a passphrase (recommended) and tap “Save backup file”. Keep the file somewhere safe, such as iCloud Drive or a computer.'),
        t('On the new phone or computer, install the app, then tap “Restore from file” and pick the backup.'),
        t('Under “Remind me to save a backup”, choose how often the Overview screen reminds you.'),
      ],
      note: t('Deleting the app from your Home Screen also deletes its data. Save a backup first.'),
      link: { label: t('Open Settings'), view: 'settings' },
    },
    {
      id: 'privacy',
      title: t('Your privacy'),
      points: [
        t('All your data is stored only in this app on this device.'),
        t('There is no account, no server, no ads and no analytics. The app is blocked from sending data anywhere.'),
        t('PDF statements are read on this device and never uploaded.'),
        t('From statements, the app keeps only the transactions, totals and dates, and the last 4 digits of account and card numbers. Names, addresses, ID numbers and the statement files themselves are not kept.'),
        t('The only thing the app can download is public currency exchange rates, and only if you turn that on in Settings. Those requests contain no personal information.'),
        t('Checking the app in public? Tap the eye on the Overview screen, or turn on “Hide balances until tapped” in Settings, and amounts show as •••• until you tap them.'),
      ],
      note: t('Not even the people who made the app can see your data.'),
    },
  ];
}

function topicCard(tp: Topic, open: boolean, go: (id: string) => void): HTMLElement {
  return h('details', { class: 'card help-topic', id: `help-${tp.id}`, open },
    h('summary', {}, tp.title),
    tp.intro ? h('p', { class: 'small' }, tp.intro) : null,
    tp.steps ? h('ol', { class: 'help-steps' }, tp.steps.map((s) => h('li', {}, s))) : null,
    tp.points ? h('ul', { class: 'help-points' }, tp.points.map((s) => h('li', {}, s))) : null,
    tp.note ? h('p', { class: 'small muted' }, tp.note) : null,
    tp.link ? h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => go(tp.link!.view) }, tp.link.label)) : null);
}

export const helpView: FeatureModule = {
  id: 'help',
  get title() { return t('Help'); },
  icon: '❓',
  placement: 'more',
  render(root, ctx) {
    // Not installed yet: open the install steps for this device.
    const openFirst = isStandalone() ? null : isIOS() ? 'install-iphone' : 'install-other';
    fill(root,
      h('header', { class: 'page-head' }, h('button', { class: 'icon-btn', 'aria-label': t('Back'), onclick: () => ctx.go('more') }, '‹'), h('h1', {}, t('Help'))),
      h('p', { class: 'small muted help-intro' }, t('A short guide to each part of {app}. Tap a topic to open it.', { app: APP_NAME })),
      ...topics().map((tp) => topicCard(tp, tp.id === openFirst, ctx.go)),
    );
  },
};
