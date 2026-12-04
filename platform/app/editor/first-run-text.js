// Every word on the first-run screen (components/EditorFirstRun.vue), which
// the editor shows instead of an empty editor when this browser has no
// projects. Change the wording here; nothing else needs to change.

export default {
  title: 'Make a game',
  intro: 'Pick how to start. Your games are saved in this browser.',
  nameLabel: 'Name',
  choicesLabel: 'Start with',
  // The choices, in the order shown. `name` is the name field's default
  // for that choice.
  choices: {
    guide: {
      title: 'Follow the first guide',
      text: 'A blank game, with the guide that builds Coin Chase open in a new tab.',
      name: 'Coin Chase',
    },
    blank: {
      title: 'Blank game',
      text: 'An empty game to make whatever you like.',
      name: 'My Game',
    },
    example: {
      title: 'Coin Chase',
      text: 'The finished game from the guide, to play and change.',
      name: 'Coin Chase',
    },
  },
  start: 'Start',
  // In the console, after the guide opens (or if the browser blocked the new tab).
  guideOpened: (url) => `The first guide is open in another tab: ${url}`,
  guideBlocked: (url) => `Open the first guide here: ${url}`,
  failed: (message) => `Could not make the game: ${message}`,
};
