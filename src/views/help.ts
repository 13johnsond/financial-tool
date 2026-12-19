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
import { feedbackButton } from '../lib/feedbackButton';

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
      id: 'install-android',
      title: t('Install on Android'),
      steps: [
        t('Open the app’s link in Chrome.'),
        t('Tap the ⋮ menu at the top right and choose “Add to Home screen” (or “Install app”).'),
        t('If asked, choose Install, then confirm.'),
        t('From now on, open the app from its icon on your Home screen or in your app list.'),
      ],
      points: [
        t('If an “Install” banner appears at the bottom of the screen, you can just tap it.'),
        t('Samsung Internet: tap the ≡ menu, choose “Add page to”, then “Home screen”.'),
      ],
      note: t('Once installed, the app works offline. Uninstalling it deletes its data, so save a backup first.'),
    },
    {
      id: 'install-desktop',
      title: t('Install on a computer'),
      steps: [
        t('Open the app’s link in Chrome or Edge.'),
        t('Click the install icon at the right of the address bar (a screen with a down arrow), then Install.'),
        t('The app opens in its own window. Find it later in the Start menu, the Dock or Launchpad, like any other app.'),
      ],
      points: [
        t('No install icon? Chrome: ⋮ menu > “Cast, save and share” > “Install page as app”. Edge: … menu > Apps > “Install this site as an app”.'),
        t('Mac with Safari: choose File > Add to Dock.'),
        t('Firefox cannot install apps this way. Use Chrome, Edge or Safari.'),
      ],
      note: t('Each phone or computer keeps its own separate copy of your data. To bring statements and changes from one to another, use Sync devices (see below).'),
    },
    {
      id: 'new-name',
      title: t('See the new name on your Home Screen'),
      intro: t('The app is now called {app}. If you added it to your iPhone before, its icon keeps the old name until you add it again. The app works the same either way, so this is optional.', { app: APP_NAME }),
      steps: [
        t('In the app, go to More > Settings & backup, type a passphrase and tap “Save backup file”. Save it to Files or iCloud Drive.'),
        t('Touch and hold the old icon and remove it from your Home Screen. This deletes the app’s data on this phone, which is why you saved a backup first.'),
        t('Open the app’s link in Safari, tap Share and choose “Add to Home Screen”. The new name is filled in for you.'),
        t('Open the new icon, go to More > Settings & backup, tap “Restore from file” and pick your backup.'),
        t('Turn App lock back on, and check Appearance, language and number format: those are saved on each device, not in backups.'),
      ],
      note: t('On Android phones and computers the name usually updates by itself. If it does not, save a backup before you reinstall.'),
      link: { label: t('Open Settings'), view: 'settings' },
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
        t('For a PDF or a CSV file from your bank, choose it under “PDF statements and CSV files”.'),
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
        t('Every saved transaction is under More > Transactions. See “Find, split and add notes to transactions” below.'),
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
        t('Not sure what to enter? Tap “Suggest from last 3 months” to fill empty budgets from what you usually spend.'),
        t('Come back any time: “Over budget” and “Room to spend” show how this month is going. Use ‹ and › to see other months.'),
      ],
      points: [
        t('Month shows where your money went in a chart, and how each category compares with your average month.'),
        t('Year shows spending month by month over the last 12 months or a whole year, with your monthly average for each category.'),
        t('A variable category’s bar turns to the warning color once 90% of its budget is spent. Change that under Settings > Privacy & alerts > “Budget warning”.'),
        t('Paid on a set day? “Budget month starts on” lets each budget month run from one payday to the next (see “Numbers, dates and your budget month” below).'),
      ],
      note: t('Transfers and credit card payments are not counted as spending, so a purchase is never counted twice.'),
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
      id: 'transactions',
      title: t('Find, split and add notes to transactions'),
      steps: [
        t('Go to More > Transactions (or tap “All transactions” on Budget).'),
        t('Type in Search to find a description, note, category or an exact amount. Start with # to search tags, like #vacation.'),
        t('Tap “More filters” to narrow it down by account, month or dates, category, tag, money in or out, or amount. Sort changes the order.'),
        t('Tap ✎ next to a transaction to add notes and tags, or to split it.'),
      ],
      points: [
        t('Split one purchase across categories, for example a Costco trip that is part groceries, part household: tap “Split across categories”, add a part for each category with its amount (or tap “Split evenly”), then Save. A ✓ shows when the parts add up.'),
        t('Each part counts in its own budget. “Don’t split” puts it back in one category.'),
        t('Tags are short labels separated by commas, such as vacation or work trip. Use them to find everything for one trip or project.'),
        t('“Clear all filters” shows everything again.'),
      ],
      link: { label: t('Open Transactions'), view: 'transactions' },
    },
    {
      id: 'csv',
      title: t('Import or export a CSV file'),
      intro: t('No PDF statements from your bank? Most banks let you download transactions as a CSV file (sometimes called “Export” or “Download to Excel”).'),
      steps: [
        t('Download the CSV file from your bank’s website or app.'),
        t('Go to More > Import and choose it under “PDF statements and CSV files”.'),
        t('On the review screen, check the account and the amounts. If money in and out are the wrong way round, tap an amount to switch it.'),
        t('Tap “Save transactions”.'),
      ],
      points: [
        t('US, Spanish and Mexican bank files work, with commas, semicolons or tabs between columns. Columns are found by their headings in English or Spanish.'),
        t('Import one account per file. A file that mixes currencies cannot be imported.'),
        t('To export, go to More > Transactions, filter to what you want and tap “Export CSV”. Split transactions get one row per part. Open the file in Excel, Numbers or Google Sheets.'),
      ],
      note: t('An exported file holds your transactions and goes only where you save it. Keep it somewhere private.'),
      link: { label: t('Open Import'), view: 'import' },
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
      id: 'bills',
      title: t('Track bills and subscriptions'),
      steps: [
        t('Go to More > Bills & subscriptions.'),
        t('In the list of repeating charges found in your statements, tap Add for each one that is a bill or subscription, or “Not a bill” to hide it. Tap a charge to check its amount and date first.'),
        t('Tap “+ Add a bill” for bills that are not in your statements yet, like rent paid in cash.'),
        t('The calendar shows what is due each day, card payments included. Tap a day to see its payments, and ‹ › to change month.'),
      ],
      note: t('Card payments appear when a card has a balance and a due day (set it in Accounts). Bills and card payments are marked Paid when a matching payment shows up in an imported statement.'),
      link: { label: t('Open Bills'), view: 'bills' },
    },
    {
      id: 'categories',
      title: t('Change category icons, colors and names'),
      steps: [
        t('On the Budget tab, tap “Edit budgets”, then “Icons, colors & hidden categories”. Or go to More > Settings & backup > Appearance > “Category icons, colors & names”.'),
        t('Tap a category. Pick an icon (or type any emoji), a color for charts, and change its name if you like.'),
        t('Tap Save. “Reset icon and color” goes back to the app’s own choice.'),
      ],
      points: [
        t('Don’t use a category? Tick “Hide this category” to take it out of category lists and budgets. Spending already in it still counts.'),
        t('Hidden categories are listed at the bottom of the same screen. Tap one and untick “Hide this category” to bring it back.'),
        t('To add a category of your own, tap “+ Add category” under “Edit budgets”.'),
      ],
      note: t('Category changes carry over to your other devices with Sync devices.'),
      link: { label: t('Open Categories'), view: 'categories' },
    },
    {
      id: 'home',
      title: t('Choose what Home shows'),
      steps: [
        t('Scroll to the bottom of the Home tab and tap “Customize Home” (or go to More > Settings & backup > Home screen).'),
        t('Tick the cards you want: net worth and totals, net worth over time, savings goals, budget left this month, spending this week, upcoming bills, upcoming card payments and tips.'),
        t('Use the arrows to change their order. “Reset to default” puts everything back.'),
      ],
      note: t('Backup reminders and the welcome card always show. Each device keeps its own Home layout.'),
      link: { label: t('Open Home'), view: 'home' },
    },
    {
      id: 'appearance',
      title: t('Change how the app looks'),
      intro: t('Go to More > Settings & backup > Appearance.'),
      points: [
        t('Theme: dark, light, or “Match phone” to follow your phone’s setting.'),
        t('Accent color: the color of buttons, links and highlights.'),
        t('Text size: from Small to Larger. Everything on screen grows with it.'),
        t('Compact view: less space around cards and rows, so more fits on the screen.'),
      ],
      note: t('These are saved on this device only, so your phone and computer can look different.'),
      link: { label: t('Open Settings'), view: 'settings' },
    },
    {
      id: 'formats',
      title: t('Numbers, dates and your budget month'),
      intro: t('Go to More > Settings & backup > Numbers and dates.'),
      points: [
        t('Number format: how amounts are written, such as 1,234.56 or 1.234,56. “Match language” follows the app’s language.'),
        t('Show cents: turn it off to round amounts to whole units on screen. Math still uses exact amounts.'),
        t('Week starts on: the day “Spending this week” on Home starts counting from.'),
        t('Budget month starts on: pick your payday so each budget month runs from one paycheck to the next. If it starts after the 15th, the period is named after the next month: 25 Dec – 24 Jan is January.'),
      ],
      note: t('Paid every week or two? Leave the budget month on the 1st and set how often you are paid on the Income tab.'),
      link: { label: t('Open Settings'), view: 'settings' },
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
      id: 'split',
      title: t('Split a bill or a trip'),
      steps: [
        t('Go to More > Split expenses.'),
        t('Split a bill: enter the bill before tax and tip, the tax and tip, and the people. Choose Even, Shares, %, Exact or Items.'),
        t('With Items, add each dish and tap who shared it. Tax and tip are shared in proportion to what each person had.'),
        t('Groups & trips: tap “+ New group”, add the people, then “+ Add expense” each time someone pays.'),
        t('“Settle up” shows the fewest payments that square everyone up. Tap “Mark paid” when someone pays.'),
      ],
      note: t('Names and amounts stay on this device. “Share summary” sends only the totals you see, and only when you tap it.'),
      link: { label: t('Open Split expenses'), view: 'split' },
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
    const openFirst = isStandalone() ? null : isIOS() ? 'install-iphone' : /Android/i.test(navigator.userAgent) ? 'install-android' : 'install-desktop';
    fill(root,
      h('header', { class: 'page-head' }, h('button', { class: 'icon-btn', 'aria-label': t('Back'), onclick: () => ctx.go('more') }, '‹'), h('h1', {}, t('Help'))),
      h('p', { class: 'small muted help-intro' }, t('A short guide to each part of {app}. Tap a topic to open it.', { app: APP_NAME })),
      ...topics().map((tp) => topicCard(tp, tp.id === openFirst, ctx.go)),
      h('section', { class: 'card' }, h('h2', {}, t('Questions or ideas?')),
        h('p', { class: 'small' }, t('Send a note to whoever shared the app with you. No financial data is included.')),
        h('div', { class: 'actions' }, feedbackButton(ctx))),
    );
  },
};
