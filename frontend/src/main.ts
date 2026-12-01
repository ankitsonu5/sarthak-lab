// Angular bootstrap (aligned with application builder)
import { isDevMode } from '@angular/core';
import { platformBrowser } from '@angular/platform-browser';
import { AppModule } from './app/app-module';

// BUG-036: silence debug output in production builds (keep console.warn / console.error).
// isDevMode() is false in optimized (production-configuration) builds. environment.production is not
// used here because angular.json has no fileReplacements, so environment.ts is bundled in every build.
if (!isDevMode()) {
  const noop = () => {};
  console.log = noop;
  console.debug = noop;
  console.info = noop;
}

platformBrowser()
  .bootstrapModule(AppModule)
  .catch((err) => console.error(err));
