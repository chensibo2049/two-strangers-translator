# Contributing

Thanks for taking a look!

- **Bugs / ideas**: open an issue with the template. Screenshots and console errors help a lot.
- **Pull requests**: keep them small and focused. Run the offline tests before opening:

```sh
node --check background.js content.js tsx-core.js hud.js ws-hook.js popup.js
node --test tests/translation.test.cjs tests/tsx.test.cjs
```

- The extension is built against TwoStrangers' current DOM (v96); if the site changes selectors, update the tests accordingly.
- Please don't add analytics, telemetry, or third-party accounts.
