// Lets node read the page's own .ts files as they are: `import './grid'` finds grid.ts.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
registerHooks({
  resolve(name, context, next) {
    if (/^\.\.?\//.test(name) && !/\.\w+$/.test(name) && context.parentURL) {
      const url = new URL(`${name}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return next(name, context);
  },
});
