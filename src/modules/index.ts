/**
 * Feature modules from the other workstreams (statement import, budget, forecasting, calculators...).
 * Add one line per module. placement 'tab' modules appear in the tab bar (keep the bar at 5 or fewer),
 * 'more' modules are listed under More.
 */
import type { FeatureModule } from '../lib/module';
import { budgetModule, importModule, statementsModule, transactionsModule } from './import-budget';
import { calculatorModules } from './calculators';
import { trendsModule } from './trends';
import { billsModule } from './bills';

export const featureModules: FeatureModule[] = [budgetModule, transactionsModule, billsModule, importModule, statementsModule, trendsModule, ...calculatorModules];
