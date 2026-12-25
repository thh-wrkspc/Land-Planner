# Contributing

Thank you for helping. Reports, corrections of rules and code are all welcome.

## Reporting a problem

Open an issue with the form. A picture of the layout and the shape of the land help most. **Do not attach a real client's drawing.** Draw a similar shape instead, or change the sizes: everything in an issue is public.

Report a security weakness privately, as described in [SECURITY.md](SECURITY.md).

## Correcting a rule

Give the state, the name and number of the rule, the date of the text you read, and a link to an official copy. Say plainly if you only have a second-hand source. The numbers are in `src/engine/norms.js` and `src/engine/rules.js`; change `docs/rules.md` as well.

## Changing the code

```sh
npm install
npm run dev
```

The page is rebuilt when a file changes; reload the browser to see it.

```sh
npm run test:quick
npm test
```

`test:quick` takes under a minute. `npm test` runs the layout engine as well and takes several minutes; run it when you change `src/engine`. The test with stored projects needs MongoDB and is skipped without it.

Please keep to these points:

- Repair the cause in the engine, not one layout. A change must hold for land of any shape and size.
- Look at the result in 3D and as a flat plan. Correct numbers can still look wrong.
- The same input must give the same output: no random numbers.
- A number from a rule carries its source. What is not known stays `unknown`.
- Tests and samples use invented land only.
- Keep a pull request to one subject and say how you checked it.

## Licence of your contribution

By sending a change you agree that it is published under the licence of this project, [GPL-3.0](LICENSE), and that you have the right to give it. You keep the copyright of your work.

Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
