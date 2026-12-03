// Compiles messages/{locale}.json into src/lib/paraglide without starting Vite.
import { compile } from '@inlang/paraglide-js';
import { PARAGLIDE } from './paraglide-options.ts';

await compile({ ...PARAGLIDE, strategy: [...PARAGLIDE.strategy] });
