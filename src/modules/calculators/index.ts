import type { FeatureModule } from '../../lib/module';
import { forecastView } from './forecastView';
import { payoffView } from './payoffView';
import { interestView } from './interestView';
import { rentView } from './rentView';
import { currencyView } from './currencyView';
import { transferView } from './transferView';
import { splitView } from './splitView';

export const calculatorModules: FeatureModule[] = [forecastView, payoffView, transferView, interestView, rentView, splitView, currencyView];
