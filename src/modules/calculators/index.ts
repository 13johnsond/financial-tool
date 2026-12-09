import type { FeatureModule } from '../../lib/module';
import { forecastView } from './forecastView';
import { payoffView } from './payoffView';
import { interestView } from './interestView';
import { rentView } from './rentView';
import { currencyView } from './currencyView';

export const calculatorModules: FeatureModule[] = [forecastView, payoffView, interestView, rentView, currencyView];
