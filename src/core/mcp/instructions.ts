export const MCP_INSTRUCTIONS = [
  'MutumCash is a local personal finance app with one currency per installation.',
  '',
  '1. Always call settings_get first. If it returns null, the app has not been initialized yet: ask the user for their language, region, and currency, then call settings_initialize before any other operation.',
  '2. Monetary amounts are integers in minor units of the configured currency (check minorDigits from settings_get; e.g., 45.90 with minorDigits = 2 is 4590). Never pass floats or numeric strings. Transaction amounts are always positive; kind (income or expense) determines the sign.',
  '3. Dates use YYYY-MM-DD and months use YYYY-MM. Obtain valid accountId and categoryId values from accounts_list and categories_list.',
  '4. When importing a statement or batch of transactions: list accounts and categories first, prepare the items, call transactions_createMany with dryRun: true, show the preview and any potential duplicates to the user, and only call transactions_createMany with dryRun: false after the user confirms.',
  '5. Tools marked as destructive (such as accounts_delete, transactions_delete, and settings_update) require explicit confirmation from the user before calling.',
].join('\n');
